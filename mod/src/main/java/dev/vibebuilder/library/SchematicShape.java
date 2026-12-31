package dev.vibebuilder.library;

import it.unimi.dsi.fastutil.bytes.ByteArrayList;
import it.unimi.dsi.fastutil.ints.IntArrayList;
import java.util.Arrays;
import java.util.Map;
import net.minecraft.core.Direction;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import org.jspecify.annotations.Nullable;

/** What a schematic looks like from outside, for the library's 3D view: only cells with a face you can see. */
public final class SchematicShape {
	private static final Direction[] FACES = Direction.values();

	/**
	 * @param at cell index per visible cell, {@code x + z * width + y * width * length}
	 * @param states palette index per visible cell
	 * @param faces per visible cell, bit {@code 1 << direction.ordinal()} for each uncovered face
	 */
	public record Cells(BlockState[] palette, int width, int height, int length, int[] at, int[] states, byte[] faces) {}

	/** @param scale how many of the real blocks one block of {@code schematic} stands for, along each axis */
	public record Fitted(Schematic schematic, int scale) {}

	private SchematicShape() {}

	/** Halves the schematic until at most {@code cap} cells are visible. */
	public static Fitted fit(Schematic s, int cap) {
		int scale = 1;
		while (s.cells().length > 1 && visible(s, s.height(), cap) == null) {
			s = half(s);
			scale *= 2;
		}
		return new Fitted(s, scale);
	}

	/** The visible cells when only the lowest {@code layers} exist; null when there are more than {@code cap}. */
	public static @Nullable Cells visible(Schematic s, int layers, int cap) {
		BlockState[] palette = s.palette();
		boolean[] air = new boolean[palette.length];
		boolean[] solid = new boolean[palette.length];
		for (int i = 0; i < palette.length; i++) {
			air[i] = palette[i].isAir();
			solid[i] = palette[i].isSolidRender();
		}
		int w = s.width();
		int l = s.length();
		int h = Math.min(layers, s.height());
		int[] cells = s.cells();
		IntArrayList at = new IntArrayList();
		IntArrayList states = new IntArrayList();
		ByteArrayList faces = new ByteArrayList();
		int i = 0;
		for (int y = 0; y < h; y++) {
			for (int z = 0; z < l; z++) {
				for (int x = 0; x < w; x++, i++) {
					int c = cells[i];
					if (air[c]) {
						continue;
					}
					int open = 0;
					for (Direction face : FACES) {
						int nx = x + face.getStepX();
						int ny = y + face.getStepY();
						int nz = z + face.getStepZ();
						if (nx >= 0 && nx < w && ny >= 0 && ny < h && nz >= 0 && nz < l) {
							int n = cells[nx + nz * w + ny * w * l];
							if (solid[n] || !air[n] && palette[c].skipRendering(palette[n], face)) {
								continue;
							}
						}
						open |= 1 << face.ordinal();
					}
					if (open != 0) {
						if (at.size() == cap) {
							return null;
						}
						at.add(i);
						states.add(c);
						faces.add((byte) open);
					}
				}
			}
		}
		return new Cells(palette, w, s.height(), l, at.toIntArray(), states.toIntArray(), faces.toByteArray());
	}

	/**
	 * Each block of the result stands for 2 x 2 x 2: the highest full block among them, else the highest block. A lone
	 * block, such as a flower, is dropped; walls one block thick stay.
	 */
	static Schematic half(Schematic s) {
		BlockState[] old = s.palette();
		BlockState[] palette = Arrays.copyOf(old, old.length + 1);
		palette[old.length] = Blocks.AIR.defaultBlockState();
		boolean[] air = new boolean[old.length];
		boolean[] solid = new boolean[old.length];
		for (int i = 0; i < old.length; i++) {
			air[i] = old[i].isAir();
			solid[i] = old[i].isSolidRender();
		}
		int w = (s.width() + 1) / 2;
		int h = (s.height() + 1) / 2;
		int l = (s.length() + 1) / 2;
		int[] cells = s.cells();
		int[] out = new int[w * h * l];
		int i = 0;
		for (int y = 0; y < h; y++) {
			for (int z = 0; z < l; z++) {
				for (int x = 0; x < w; x++, i++) {
					int count = 0;
					int any = -1;
					int full = -1;
					for (int yy = Math.min(2 * y + 1, s.height() - 1); yy >= 2 * y; yy--) {
						for (int zz = 2 * z; zz < Math.min(2 * z + 2, s.length()); zz++) {
							for (int xx = 2 * x; xx < Math.min(2 * x + 2, s.width()); xx++) {
								int c = cells[xx + zz * s.width() + yy * s.width() * s.length()];
								if (!air[c]) {
									count++;
									any = any < 0 ? c : any;
									full = full < 0 && solid[c] ? c : full;
								}
							}
						}
					}
					out[i] = count < 2 ? old.length : full >= 0 ? full : any;
				}
			}
		}
		return new Schematic(s.name(), w, h, l, palette, out, s.dataVersion(), Map.of());
	}
}
