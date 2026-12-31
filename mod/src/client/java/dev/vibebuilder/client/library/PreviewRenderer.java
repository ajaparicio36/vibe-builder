package dev.vibebuilder.client.library;

import com.mojang.blaze3d.platform.Lighting;
import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import com.mojang.math.Axis;
import dev.vibebuilder.client.hologram.BlockModels;
import dev.vibebuilder.client.hologram.GroundGrid;
import dev.vibebuilder.library.SchematicShape.Cells;
import java.util.List;
import net.fabricmc.fabric.api.client.rendering.v1.PictureInPictureRendererRegistry;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.navigation.ScreenRectangle;
import net.minecraft.client.gui.render.pip.PictureInPictureRenderer;
import net.minecraft.client.renderer.Sheets;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.renderer.chunk.ChunkSectionLayer;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.client.renderer.state.gui.pip.PictureInPictureRenderState;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.world.level.EmptyBlockGetter;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.material.MapColor;
import net.minecraft.world.phys.AABB;
import net.minecraft.world.phys.shapes.VoxelShape;
import org.joml.Quaternionf;
import org.joml.Vector3f;
import org.jspecify.annotations.Nullable;

/** Draws a schematic into a rectangle of the GUI. The picture is kept until the view changes. */
public final class PreviewRenderer extends PictureInPictureRenderer<PreviewRenderer.View> {
	/** Half the depth the GUI's picture-in-picture projection covers, with some room to spare. */
	private static final float MAX_DEPTH = 900;
	private static final Direction[] FACES = Direction.values();
	private static final int WHITE = 0xFFFFFFFF;
	private static final int GRID = 0x80AAB4C8;
	static final int ARROW = 0xFFFAC775;
	/** Just under the build, so the two do not flicker through each other. */
	private static final float GRID_DROP = 0.05f;

	/**
	 * @param scale GUI pixels per block of {@code cells}; {@code panX}, {@code panY} are GUI pixels too
	 * @param gridStep blocks of {@code cells} per grid square
	 */
	record View(int x0, int y0, int x1, int y1, @Nullable ScreenRectangle scissorArea, float scale, Cells cells, float gridStep, float yaw, float pitch,
		float panX, float panY) implements PictureInPictureRenderState {
		@Override
		public @Nullable ScreenRectangle bounds() {
			return PictureInPictureRenderState.getBounds(x0, y0, x1, y1, scissorArea);
		}
	}

	/** How one palette state is drawn; {@code box} is null for a normal model, else the size of a plain coloured box. */
	private record Look(BlockModels.Model model, int color, @Nullable AABB box) {}

	private @Nullable View drawn;

	private PreviewRenderer() {}

	public static void register() {
		PictureInPictureRendererRegistry.register(context -> new PreviewRenderer());
	}

	@Override
	public Class<View> getRenderStateClass() {
		return View.class;
	}

	@Override
	protected String getTextureLabel() {
		return "vibebuilder schematic preview";
	}

	@Override
	protected float getTranslateY(int height, int guiScale) {
		return height / 2f;
	}

	@Override
	protected boolean textureIsReadyToBlit(View view) {
		return view.equals(drawn);
	}

	@Override
	protected void renderToTexture(View view, PoseStack stack, SubmitNodeCollector collector) {
		Minecraft mc = Minecraft.getInstance();
		mc.gameRenderer.lighting().setupFor(Lighting.Entry.ENTITY_IN_UI);
		Cells c = view.cells();
		stack.translate(view.panX() / view.scale(), view.panY() / view.scale(), 0);
		float radius = (float) Math.sqrt(c.width() * c.width() + c.height() * c.height() + c.length() * c.length()) / 2 + 3 * view.gridStep();
		float depth = radius * view.scale() * mc.getWindow().getGuiScale();
		// flattens only positions, not normals: a big build zoomed in would poke through the ends of the projection
		stack.last().pose().scale(1, 1, Math.min(1, MAX_DEPTH / depth));
		stack.rotate(Axis.XP.rotationDegrees(180)); // GUI y points down
		Quaternionf turn = Axis.XP.rotationDegrees(view.pitch()).mul(Axis.YP.rotationDegrees(view.yaw()));
		stack.rotate(turn);
		stack.translate(-c.width() / 2f, -c.height() / 2f, -c.length() / 2f);
		int toward = 0;
		for (Direction face : FACES) {
			if (turn.transform(new Vector3f(face.getStepX(), face.getStepY(), face.getStepZ())).z > 0) {
				toward |= 1 << face.ordinal();
			}
		}
		int facing = toward;
		Look[] looks = new Look[c.palette().length];
		for (int s : c.states()) {
			if (looks[s] == null) {
				looks[s] = look(c.palette()[s]);
			}
		}
		collector.submitCustomGeometry(stack, Sheets.cutoutBlockItemSheet(), (pose, buf) -> draw(buf, pose, c, looks, facing, false));
		collector.submitCustomGeometry(stack, Sheets.translucentBlockItemSheet(), (pose, buf) -> draw(buf, pose, c, looks, facing, true));
		stack.translate(0, -GRID_DROP * view.gridStep(), 0);
		float lineWidth = mc.gameRenderer.gameRenderState().windowRenderState.appropriateLineWidth;
		collector.submitCustomGeometry(stack, RenderTypes.linesTranslucent(),
			(pose, buf) -> GroundGrid.lines(buf, pose, c.width(), c.length(), view.gridStep(), GRID, lineWidth));
		collector.submitCustomGeometry(stack, RenderTypes.debugQuads(),
			(pose, buf) -> GroundGrid.arrow(buf, pose, c.width(), c.length(), view.gridStep(), ARROW));
		drawn = view;
	}

	private static Look look(BlockState state) {
		BlockModels.Model model = BlockModels.get(state);
		if (!model.parts().isEmpty()) {
			return new Look(model, WHITE, null);
		}
		MapColor map = state.getMapColor(EmptyBlockGetter.INSTANCE, BlockPos.ZERO);
		if (map == MapColor.NONE) {
			return new Look(model, WHITE, null); // barriers, light: nothing to see
		}
		// the map's own water and lava colours are far brighter than the real thing
		int color = 0xFF000000 | (map == MapColor.WATER ? 0x3F76E4 : map == MapColor.FIRE ? 0xE0701A : map.col);
		// fluids, and blocks drawn by code: a box of their size in their map colour
		VoxelShape shape = state.getShape(EmptyBlockGetter.INSTANCE, BlockPos.ZERO);
		return new Look(BlockModels.get(Blocks.CONCRETE.white().defaultBlockState()), color,
			shape.isEmpty() ? new AABB(0, 0, 0, 1, 1, 1) : shape.bounds());
	}

	private static void draw(VertexConsumer buf, PoseStack.Pose pose, Cells c, Look[] looks, int facing, boolean translucent) {
		PoseStack.Pose p = new PoseStack.Pose();
		int layer = c.width() * c.length();
		for (int i = 0; i < c.at().length; i++) {
			Look look = looks[c.states()[i]];
			int at = c.at()[i];
			p.set(pose);
			p.translate(at % c.width(), at / layer, at % layer / c.width());
			AABB box = look.box();
			if (box != null) {
				p.translate((float) box.minX, (float) box.minY, (float) box.minZ);
				p.scale((float) box.getXsize(), (float) box.getYsize(), (float) box.getZsize());
			}
			for (BlockStateModelPart part : look.model().parts()) {
				for (Direction face : FACES) {
					if ((c.faces()[i] & facing & 1 << face.ordinal()) != 0) {
						draw(buf, p, part.getQuads(face), look, translucent);
					}
				}
				draw(buf, p, part.getQuads(null), look, translucent);
			}
		}
	}

	private static void draw(VertexConsumer buf, PoseStack.Pose pose, List<BakedQuad> quads, Look look, boolean translucent) {
		for (BakedQuad quad : quads) {
			if (quad.materialInfo().layer() == ChunkSectionLayer.TRANSLUCENT == translucent) {
				BlockModels.quad(buf, pose, quad, look.color(), look.model().tints());
			}
		}
	}
}
