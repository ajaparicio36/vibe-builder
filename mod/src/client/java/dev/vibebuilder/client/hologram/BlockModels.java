package dev.vibebuilder.client.hologram;

import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.QuadInstance;
import com.mojang.blaze3d.vertex.VertexConsumer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.minecraft.client.Minecraft;
import net.minecraft.client.color.block.BlockTintSource;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.resources.model.geometry.BakedQuad;
import net.minecraft.core.Direction;
import net.minecraft.util.ARGB;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.state.BlockState;

/** Block models outside a world, as the hologram and the library's 3D view draw them. RENDER THREAD ONLY. */
public final class BlockModels {
	/** Model parts and per-tint-index colours of one block state; no parts means the block has no normal model. */
	public record Model(List<BlockStateModelPart> parts, int[] tints) {}

	private static final Map<BlockState, Model> CACHE = new HashMap<>();
	private static final QuadInstance QUAD = new QuadInstance();

	private BlockModels() {}

	/** Models can change with resource packs: call when starting to show another schematic. */
	public static void clearCache() {
		CACHE.clear();
	}

	public static Model get(BlockState state) {
		return CACHE.computeIfAbsent(state, s -> {
			Minecraft mc = Minecraft.getInstance();
			List<BlockStateModelPart> parts = new ArrayList<>();
			// fixed seed: random model variants (e.g. rotated stone) are not worth a per-position lookup in a preview
			mc.getModelManager().getBlockStateModelSet().get(s).collectParts(RandomSource.create(42L), parts);
			List<BlockTintSource> sources = mc.getBlockColors().getTintSources(s);
			int[] tints = new int[sources.size()];
			for (int i = 0; i < tints.length; i++) {
				tints[i] = 0xFF000000 | sources.get(i).color(s);
			}
			// water, chests and the like do have model parts, only with nothing in them
			parts.removeIf(BlockModels::empty);
			return new Model(List.copyOf(parts), tints);
		});
	}

	private static boolean empty(BlockStateModelPart part) {
		return part.getQuads(null).isEmpty() && Arrays.stream(Direction.values()).allMatch(face -> part.getQuads(face).isEmpty());
	}

	/** One quad, full bright, in {@code color} times the block's own tint. */
	public static void quad(VertexConsumer buf, PoseStack.Pose pose, BakedQuad quad, int color, int[] tints) {
		int tint = quad.materialInfo().tintIndex();
		QUAD.setColor(tint >= 0 && tint < tints.length ? ARGB.multiply(color, tints[tint]) : color);
		buf.putBakedQuad(pose, quad, QUAD);
	}
}
