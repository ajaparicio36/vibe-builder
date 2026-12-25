package dev.vibebuilder.library;

import java.util.Map;
import net.minecraft.world.level.block.state.BlockState;

/**
 * A loaded schematic. {@code cells} holds a palette index per cell at {@code x + z * width + y * width * length}.
 * The arrays are shared, not copied (up to about 104M cells): callers must treat them as read-only.
 * Block entities are not kept yet; VB-10 adds what paste needs.
 *
 * @param skipped palette state string -> number of cells that became air because the state could not be resolved
 */
public record Schematic(
	String name,
	int width,
	int height,
	int length,
	BlockState[] palette,
	int[] cells,
	int dataVersion,
	Map<String, Integer> skipped
) {
	public Schematic {
		if (width < 1 || height < 1 || length < 1 || (long) width * height * length != cells.length) {
			throw new IllegalArgumentException("cells do not match dimensions");
		}
		skipped = Map.copyOf(skipped);
	}

	public BlockState get(int x, int y, int z) {
		if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= length) {
			throw new IndexOutOfBoundsException("(" + x + ", " + y + ", " + z + ") outside " + width + "x" + height + "x" + length);
		}
		return palette[cells[x + z * width + y * width * length]];
	}

	public int nonAirCount() {
		int[] perIndex = new int[palette.length];
		for (int c : cells) {
			perIndex[c]++;
		}
		int count = 0;
		for (int i = 0; i < palette.length; i++) {
			if (!palette[i].isAir()) {
				count += perIndex[i];
			}
		}
		return count;
	}
}
