package dev.vibebuilder.gametest;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtIo;

/** Writes small Sponge v3 files into the test client's schematics folder. */
final class TestSchematics {
	private TestSchematics() {}

	/** A 7 x 7 x 7 cabin: cobblestone floor, plank walls with log corners, glass windows and a stepped brick roof. */
	static Path cabin(String name) throws IOException {
		String[][][] cells = new String[7][7][7]; // y, z, x
		for (int y = 0; y < 7; y++) {
			for (int z = 0; z < 7; z++) {
				for (int x = 0; x < 7; x++) {
					cells[y][z][x] = cabinBlock(x, y, z);
				}
			}
		}
		return write(name, cells);
	}

	private static String cabinBlock(int x, int y, int z) {
		boolean edgeX = x == 0 || x == 6;
		boolean edgeZ = z == 0 || z == 6;
		if (y == 0) {
			return "minecraft:cobblestone";
		}
		if (y < 4) {
			if (edgeX && edgeZ) {
				return "minecraft:oak_log[axis=y]";
			}
			if (z == 6 && x == 3 && y < 3 || !edgeX && !edgeZ) {
				return "minecraft:air";
			}
			return y == 2 && (x == 2 || x == 4 || z == 2 || z == 4) ? "minecraft:glass" : "minecraft:oak_planks";
		}
		int inset = y - 4;
		return x >= inset && x <= 6 - inset && (x == inset || x == 6 - inset || y == 6 || edgeZ) ? "minecraft:bricks" : "minecraft:air";
	}

	/** A 160 x 40 x 160 hilly island in water, with far more visible blocks than the library draws one by one. */
	static Path island(String name) throws IOException {
		String[][][] cells = new String[40][160][160];
		for (int z = 0; z < 160; z++) {
			for (int x = 0; x < 160; x++) {
				double top = 14 + 12 * Math.sin(x / 13.0) * Math.cos(z / 17.0) - Math.hypot(x - 80, z - 80) / 9;
				for (int y = 0; y < 40; y++) {
					cells[y][z][x] = y < top - 1 ? "minecraft:stone" : y < top ? "minecraft:grass_block[snowy=false]"
						: y < 8 ? "minecraft:water[level=0]" : "minecraft:air";
				}
			}
		}
		return write(name, cells);
	}

	/** One of each kind of block that is hard to draw: tinted, see-through, fluid, or without a normal model. */
	static Path odd(String name) throws IOException {
		String[] row = {"minecraft:oak_leaves", "minecraft:water[level=0]", "minecraft:glass", "minecraft:red_stained_glass",
			"minecraft:chest[facing=south]", "minecraft:oak_stairs[facing=north]", "minecraft:lava[level=0]", "minecraft:barrier",
			"minecraft:poppy", "minecraft:oak_sign[rotation=0]", "minecraft:not_a_block"};
		String[] floor = new String[row.length];
		Arrays.fill(floor, "minecraft:stone");
		return write(name, new String[][][] {{floor, floor}, {floor, row}});
	}

	private static int id(Map<String, Integer> ids, String state) {
		Integer known = ids.putIfAbsent(state, ids.size());
		return known == null ? ids.size() - 1 : known;
	}

	static Path write(String name, String[][][] cells) throws IOException {
		Map<String, Integer> ids = new LinkedHashMap<>();
		ByteArrayOutputStream data = new ByteArrayOutputStream();
		for (String[][] layer : cells) {
			for (String[] row : layer) {
				for (String state : row) {
					data.write(id(ids, state)); // under 128 states: one varint byte each
				}
			}
		}
		CompoundTag palette = new CompoundTag();
		ids.forEach(palette::putInt);
		CompoundTag blocks = new CompoundTag();
		blocks.put("Palette", palette);
		blocks.putByteArray("Data", data.toByteArray());
		CompoundTag s = new CompoundTag();
		s.putInt("Version", 3);
		s.putInt("DataVersion", SharedConstants.getCurrentVersion().dataVersion().version());
		s.putShort("Width", (short) cells[0][0].length);
		s.putShort("Height", (short) cells.length);
		s.putShort("Length", (short) cells[0].length);
		s.put("Blocks", blocks);
		CompoundTag root = new CompoundTag();
		root.put("Schematic", s);
		Path file = FabricLoader.getInstance().getGameDir().toAbsolutePath().normalize().resolve("schematics").resolve(name);
		Files.createDirectories(file.getParent());
		NbtIo.writeCompressed(root, file);
		return file;
	}
}
