package dev.vibebuilder.client.hologram;

import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.Matcher;
import dev.vibebuilder.hologram.Placement;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientChunkEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.level.LevelRenderEvents;
import net.fabricmc.fabric.api.client.rendering.v1.level.LevelSubmitContext;
import com.mojang.blaze3d.vertex.QuadInstance;
import net.minecraft.client.Minecraft;
import net.minecraft.client.color.block.BlockTintSource;
import net.minecraft.client.renderer.Sheets;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.Direction;
import net.minecraft.util.ARGB;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.material.MapColor;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.phys.Vec3;
import org.jspecify.annotations.Nullable;

/** Draws the placed schematic's box (PLACING) and its missing/wrong cells (LOCKED, or the PLACING preview) and drives the diff build. */
public final class HologramRenderer {
	private static final int BUILD_BUDGET = 32768;
	private static final int CELL_CAP = 20000;
	private static final int RADIUS = 96;
	private static final float EPS = 0.002f;
	private static final int PLACING_COLOR = 0xFFFFFFFF;
	private static final int MISSING_OUTLINE = 0xFF00E5FF;
	private static final int WRONG_OUTLINE = 0xFFFF3030;
	private static final int WRONG_FILL = 0x40FF3030;
	private static final int NO_MAP_COLOR_FILL = 0x60C0C0C0;
	private static final double REVEAL_REACH = 6.0;
	private static final double REVEAL_STEP = 0.25;
	// shortcut: only the nearest GHOST_CAP missing cells get a ghost model, the rest stay outlines; raise it if big builds look patchy
	private static final int GHOST_CAP = 4096;
	private static final int GHOST_ALPHA = 0x73;
	private static final float GHOST_SCALE = 0.98f;
	private static final Direction[] FACES = Direction.values();

	/** One drawable cell; {@code fill} 0 means no fill, {@code ghost} non-null draws the target model see-through instead of an outline. */
	private record Cell(BlockPos pos, int outline, int fill, @Nullable BlockState ghost) {}

	/** Model parts and per-tint-index colours of one block state, as the ghost pass draws it. */
	private record Ghost(List<BlockStateModelPart> parts, int[] tints) {}

	/** Everything the cached cell list depends on. */
	private record Key(DiffIndex index, int version, BlockPos camera, boolean reveal, OptionalInt layer, boolean upTo) {}

	/** The missing or wrong cell closest to the camera, and the block that belongs there. */
	public record Nearest(BlockPos pos, BlockState target) {}

	private static @Nullable Key cachedKey;
	private static @Nullable Nearest nearest;
	private static List<Cell> cachedCells = List.of();
	private static final Map<BlockState, Ghost> GHOSTS = new HashMap<>();
	private static final QuadInstance QUAD = new QuadInstance();

	private HologramRenderer() {}

	public static void register() {
		LevelRenderEvents.COLLECT_SUBMITS.register(HologramRenderer::submit);
		ClientTickEvents.END_CLIENT_TICK.register(HologramRenderer::tick);
		ClientChunkEvents.CHUNK_LOAD.register((level, chunk) -> {
			DiffIndex index = HologramState.index();
			Placement placement = HologramState.placement();
			if (index == null || placement == null) {
				return;
			}
			BoundingBox box = placement.worldBox();
			ChunkPos cp = chunk.getPos();
			if (cp.x() < SectionPos.blockToSectionCoord(box.minX()) || cp.x() > SectionPos.blockToSectionCoord(box.maxX())
				|| cp.z() < SectionPos.blockToSectionCoord(box.minZ()) || cp.z() > SectionPos.blockToSectionCoord(box.maxZ())) {
				return;
			}
			int last = SectionPos.blockToSectionCoord(box.maxY());
			for (int sy = SectionPos.blockToSectionCoord(box.minY()); sy <= last; sy++) {
				index.invalidateSection(SectionPos.of(cp, sy), level::getBlockState);
			}
		});
	}

	/** Among the visible layers, within the draw radius; null when there is none or nothing was drawn yet. */
	public static @Nullable Nearest nearest() {
		return nearest;
	}

	private static void tick(Minecraft mc) {
		DiffIndex index = HologramState.index();
		if (index == null) {
			// the key holds the index, and so the whole schematic: let go, or a cleared build stays in memory
			cachedKey = null;
			cachedCells = List.of();
			nearest = null;
			return;
		}
		if (mc.level == null) {
			return;
		}
		if (!index.built()) {
			index.buildStep(mc.level::getBlockState, BUILD_BUDGET);
		}
		if (HologramState.reveal()) {
			tickReveal(mc);
		}
	}

	/** Shows the target block name of the first missing/wrong cell along the view ray (up to 6 blocks). */
	static void tickReveal(Minecraft mc) {
		DiffIndex index = HologramState.index();
		Placement placement = HologramState.placement();
		if (index == null || placement == null || mc.player == null) {
			return;
		}
		BoundingBox box = placement.worldBox();
		Vec3 eye = mc.player.getEyePosition();
		Vec3 look = mc.player.getLookAngle();
		double reach = REVEAL_REACH;
		BlockPos adjacent = null;
		if (mc.hitResult instanceof BlockHitResult hit && hit.getType() == HitResult.Type.BLOCK) {
			reach = Math.min(reach, eye.distanceTo(hit.getLocation()) + 0.01);
			adjacent = hit.getBlockPos().relative(hit.getDirection());
		}
		BlockState target = null;
		BlockPos prev = null;
		for (double d = 0; d <= reach && target == null; d += REVEAL_STEP) {
			BlockPos pos = BlockPos.containing(eye.add(look.scale(d)));
			if (!pos.equals(prev)) {
				prev = pos;
				target = targetAt(index, box, pos);
			}
		}
		if (target == null && adjacent != null) {
			target = targetAt(index, box, adjacent);
		}
		if (target != null) {
			mc.gui.hud.setOverlayMessage(target.getBlock().getName(), false);
		}
	}

	/** The schematic's block at {@code pos} when the index says that cell is MISSING or WRONG, else null. */
	private static @Nullable BlockState targetAt(DiffIndex index, BoundingBox box, BlockPos pos) {
		if (!box.isInside(pos)) {
			return null;
		}
		BlockState[] found = new BlockState[1];
		// radius 0 around the cell itself: forEachVisible is the index's only per-cell read
		index.forEachVisible(pos, 0, HologramState.layer(), HologramState.upTo(), 1, (world, target, status) -> found[0] = target);
		return found[0];
	}

	private static void submit(LevelSubmitContext ctx) {
		Placement placement = HologramState.placement();
		HologramState.Mode mode = HologramState.mode();
		if (placement == null || mode == HologramState.Mode.NONE || HologramState.hidden()) {
			return;
		}
		Vec3 cam = ctx.levelState().cameraRenderState.pos;
		float width = ctx.gameRenderer().gameRenderState().windowRenderState.appropriateLineWidth;
		PoseStack stack = ctx.poseStack();
		if (mode == HologramState.Mode.PLACING) {
			BoundingBox b = placement.worldBox();
			ctx.submitNodeCollector().submitCustomGeometry(stack, RenderTypes.linesTranslucent(), (pose, buf) ->
				box(buf, pose, (float) (b.minX() - cam.x), (float) (b.minY() - cam.y), (float) (b.minZ() - cam.z),
					(float) (b.maxX() + 1 - cam.x), (float) (b.maxY() + 1 - cam.y), (float) (b.maxZ() + 1 - cam.z),
					PLACING_COLOR, width));
		}
		DiffIndex index = HologramState.index();
		if (index == null) {
			return;
		}
		// cameraRenderState.blockPos is the camera's live MutableBlockPos: copy it, or the cache key never changes as you move
		List<Cell> cells = cells(index, BlockPos.containing(cam));
		if (cells.isEmpty()) {
			return;
		}
		ctx.submitNodeCollector().submitCustomGeometry(stack, RenderTypes.linesTranslucent(), (pose, buf) -> {
			for (Cell c : cells) {
				if (c.ghost() == null) {
					cellBox(buf, pose, c, cam, width, false);
				}
			}
		});
		if (cells.stream().anyMatch(c -> c.ghost() != null)) {
			ctx.submitNodeCollector().submitCustomGeometry(stack, Sheets.translucentBlockItemSheet(), (pose, buf) -> {
				PoseStack.Pose p = new PoseStack.Pose();
				for (Cell c : cells) {
					BlockState state = c.ghost();
					if (state == null) {
						continue;
					}
					p.set(pose);
					p.translate((float) (c.pos().getX() - cam.x) + 0.5f, (float) (c.pos().getY() - cam.y) + 0.5f,
						(float) (c.pos().getZ() - cam.z) + 0.5f);
					p.scale(GHOST_SCALE, GHOST_SCALE, GHOST_SCALE);
					p.translate(-0.5f, -0.5f, -0.5f);
					ghostQuads(buf, p, ghost(state));
				}
			});
		}
		if (cells.stream().anyMatch(c -> c.fill() != 0)) {
			ctx.submitNodeCollector().submitCustomGeometry(stack, RenderTypes.debugFilledBox(), (pose, buf) -> {
				for (Cell c : cells) {
					if (c.fill() != 0) {
						cellBox(buf, pose, c, cam, width, true);
					}
				}
			});
		}
	}

	/** Cell list for the camera's block, rebuilt only when the camera block, index version, reveal or layer change. */
	private static List<Cell> cells(DiffIndex index, BlockPos camera) {
		boolean reveal = HologramState.reveal();
		OptionalInt layer = HologramState.layer();
		boolean upTo = HologramState.upTo();
		Key key = new Key(index, index.version(), camera, reveal, layer, upTo);
		if (!key.equals(cachedKey)) {
			if (cachedKey == null || cachedKey.index() != index) {
				GHOSTS.clear();
			}
			List<Cell> out = new ArrayList<>();
			List<Cell> ghostable = new ArrayList<>();
			nearest = null;
			index.forEachVisible(camera, RADIUS, layer, upTo, CELL_CAP, (world, target, status) -> {
				if (nearest == null || world.distSqr(camera) < nearest.pos().distSqr(camera)) {
					nearest = new Nearest(world, target);
				}
				if (status == Matcher.Status.WRONG) {
					out.add(new Cell(world, WRONG_OUTLINE, WRONG_FILL, null));
				} else if (target.getRenderShape() == RenderShape.MODEL && !ghost(target).parts().isEmpty()) {
					ghostable.add(new Cell(world, MISSING_OUTLINE, 0, target));
				} else {
					out.add(new Cell(world, MISSING_OUTLINE, reveal ? mapFill(target) : 0, null));
				}
			});
			ghostable.sort(Comparator.comparingDouble(c -> c.pos().distSqr(camera)));
			for (int i = 0; i < ghostable.size(); i++) {
				Cell c = ghostable.get(i);
				out.add(i < GHOST_CAP ? c : new Cell(c.pos(), MISSING_OUTLINE, reveal ? mapFill(c.ghost()) : 0, null));
			}
			cachedCells = out;
			cachedKey = key;
		}
		return cachedCells;
	}

	/** Model parts and default tint colours of {@code state}, cached; empty parts mean "no model, draw an outline". */
	private static Ghost ghost(BlockState state) {
		return GHOSTS.computeIfAbsent(state, s -> {
			Minecraft mc = Minecraft.getInstance();
			List<BlockStateModelPart> parts = new ArrayList<>();
			// fixed seed: random model variants (e.g. rotated stone) are not worth a per-position lookup in a preview
			mc.getModelManager().getBlockStateModelSet().get(s).collectParts(RandomSource.create(42L), parts);
			List<BlockTintSource> sources = mc.getBlockColors().getTintSources(s);
			int[] tints = new int[sources.size()];
			for (int i = 0; i < tints.length; i++) {
				tints[i] = 0xFF000000 | sources.get(i).color(s);
			}
			return new Ghost(List.copyOf(parts), tints);
		});
	}

	/** Every quad of the ghost's model at {@code GHOST_ALPHA}, full bright, tinted like an item of that block. */
	private static void ghostQuads(VertexConsumer buf, PoseStack.Pose pose, Ghost g) {
		int base = ARGB.color(GHOST_ALPHA, 0xFFFFFF);
		for (BlockStateModelPart part : g.parts()) {
			for (Direction face : FACES) {
				for (BakedQuad quad : part.getQuads(face)) {
					ghostQuad(buf, pose, quad, base, g.tints());
				}
			}
			for (BakedQuad quad : part.getQuads(null)) {
				ghostQuad(buf, pose, quad, base, g.tints());
			}
		}
	}

	private static void ghostQuad(VertexConsumer buf, PoseStack.Pose pose, BakedQuad quad, int base, int[] tints) {
		int tint = quad.materialInfo().tintIndex();
		QUAD.setColor(tint >= 0 && tint < tints.length ? ARGB.multiply(base, tints[tint]) : base);
		buf.putBakedQuad(pose, quad, QUAD);
	}

	private static int mapFill(BlockState target) {
		MapColor map = target.getMapColor(EmptyBlockGetter.INSTANCE, BlockPos.ZERO);
		return map == MapColor.NONE ? NO_MAP_COLOR_FILL : 0x60000000 | map.col & 0xFFFFFF;
	}

	private static void cellBox(VertexConsumer buf, PoseStack.Pose pose, Cell c, Vec3 cam, float width, boolean fill) {
		float x = (float) (c.pos().getX() - cam.x);
		float y = (float) (c.pos().getY() - cam.y);
		float z = (float) (c.pos().getZ() - cam.z);
		if (fill) {
			quads(buf, pose, x - EPS, y - EPS, z - EPS, x + 1 + EPS, y + 1 + EPS, z + 1 + EPS, c.fill());
		} else {
			box(buf, pose, x - EPS, y - EPS, z - EPS, x + 1 + EPS, y + 1 + EPS, z + 1 + EPS, c.outline(), width);
		}
	}

	private static void box(VertexConsumer b, PoseStack.Pose p, float x0, float y0, float z0, float x1, float y1,
		float z1, int color, float w) {
		edge(b, p, x0, y0, z0, x1, y0, z0, color, w);
		edge(b, p, x0, y1, z0, x1, y1, z0, color, w);
		edge(b, p, x0, y0, z1, x1, y0, z1, color, w);
		edge(b, p, x0, y1, z1, x1, y1, z1, color, w);
		edge(b, p, x0, y0, z0, x0, y1, z0, color, w);
		edge(b, p, x1, y0, z0, x1, y1, z0, color, w);
		edge(b, p, x0, y0, z1, x0, y1, z1, color, w);
		edge(b, p, x1, y0, z1, x1, y1, z1, color, w);
		edge(b, p, x0, y0, z0, x0, y0, z1, color, w);
		edge(b, p, x1, y0, z0, x1, y0, z1, color, w);
		edge(b, p, x0, y1, z0, x0, y1, z1, color, w);
		edge(b, p, x1, y1, z0, x1, y1, z1, color, w);
	}

	/** Axis-aligned edge; the line normal is its (positive) direction. */
	private static void edge(VertexConsumer b, PoseStack.Pose p, float ax, float ay, float az, float bx, float by,
		float bz, int color, float w) {
		float nx = Math.signum(bx - ax);
		float ny = Math.signum(by - ay);
		float nz = Math.signum(bz - az);
		b.addVertex(p, ax, ay, az).setColor(color).setNormal(p, nx, ny, nz).setLineWidth(w);
		b.addVertex(p, bx, by, bz).setColor(color).setNormal(p, nx, ny, nz).setLineWidth(w);
	}

	private static void quads(VertexConsumer b, PoseStack.Pose p, float x0, float y0, float z0, float x1, float y1,
		float z1, int c) {
		quad(b, p, c, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1);
		quad(b, p, c, x0, y1, z0, x0, y1, z1, x1, y1, z1, x1, y1, z0);
		quad(b, p, c, x0, y0, z0, x0, y1, z0, x1, y1, z0, x1, y0, z0);
		quad(b, p, c, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
		quad(b, p, c, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0);
		quad(b, p, c, x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1);
	}

	private static void quad(VertexConsumer b, PoseStack.Pose p, int c, float ax, float ay, float az, float bx,
		float by, float bz, float cx, float cy, float cz, float dx, float dy, float dz) {
		b.addVertex(p, ax, ay, az).setColor(c);
		b.addVertex(p, bx, by, bz).setColor(c);
		b.addVertex(p, cx, cy, cz).setColor(c);
		b.addVertex(p, dx, dy, dz).setColor(c);
	}
}
