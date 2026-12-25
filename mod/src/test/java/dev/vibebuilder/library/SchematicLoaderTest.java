package dev.vibebuilder.library;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.library.SchematicLoader.Failed;
import dev.vibebuilder.library.SchematicLoader.LoadResult;
import dev.vibebuilder.library.SchematicLoader.Loaded;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Stream;
import net.minecraft.SharedConstants;
import net.minecraft.nbt.ByteArrayTag;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtIo;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SchematicLoaderTest {
	@TempDir
	Path dir;

	static int current;

	@BeforeAll
	static void bootstrap() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
		current = SharedConstants.getCurrentVersion().dataVersion().version();
	}

	// ---- helpers ----

	private static byte[] varints(int... values) {
		ByteArrayOutputStream out = new ByteArrayOutputStream();
		for (int v : values) {
			int x = v;
			while ((x & ~0x7F) != 0) {
				out.write((x & 0x7F) | 0x80);
				x >>>= 7;
			}
			out.write(x);
		}
		return out.toByteArray();
	}

	private static CompoundTag palette(String... states) {
		CompoundTag p = new CompoundTag();
		for (int i = 0; i < states.length; i++) {
			p.putInt(states[i], i);
		}
		return p;
	}

	private static CompoundTag body(int dataVersion, int w, int h, int l, int version) {
		CompoundTag s = new CompoundTag();
		s.putInt("Version", version);
		s.putInt("DataVersion", dataVersion);
		s.putShort("Width", (short) w);
		s.putShort("Height", (short) h);
		s.putShort("Length", (short) l);
		return s;
	}

	private Path writeV3(String name, int dataVersion, int w, int h, int l, CompoundTag palette, byte[] data) throws IOException {
		CompoundTag s = body(dataVersion, w, h, l, 3);
		CompoundTag blocks = new CompoundTag();
		blocks.put("Palette", palette);
		blocks.put("Data", new ByteArrayTag(data));
		s.put("Blocks", blocks);
		CompoundTag root = new CompoundTag();
		root.put("Schematic", s);
		Path f = dir.resolve(name);
		NbtIo.writeCompressed(root, f);
		return f;
	}

	private Path writeV2(String name, int dataVersion, int w, int h, int l, CompoundTag palette, byte[] data) throws IOException {
		CompoundTag s = body(dataVersion, w, h, l, 2);
		s.put("Palette", palette);
		s.put("BlockData", new ByteArrayTag(data));
		Path f = dir.resolve(name);
		NbtIo.writeCompressed(s, f);
		return f;
	}

	private static Loaded loaded(LoadResult r) {
		return assertInstanceOf(Loaded.class, r, () -> r.toString());
	}

	private static String failed(LoadResult r) {
		return assertInstanceOf(Failed.class, r, () -> r.toString()).reason();
	}

	// ---- tests ----

	@Test
	void v3LoadsWithCellOrderAndAirCounting() throws IOException {
		// 2x2x2, index = x + z*2 + y*4
		Path f = writeV3("a.schem", current, 2, 2, 2,
			palette("minecraft:air", "minecraft:stone", "minecraft:cave_air", "minecraft:oak_stairs[facing=east,half=top]"),
			varints(1, 0, 2, 3, 0, 0, 0, 1));
		Loaded l = loaded(SchematicLoader.load(f));
		Schematic s = l.schematic();
		assertEquals("a", s.name());
		assertEquals(Blocks.STONE.defaultBlockState(), s.get(0, 0, 0));
		assertTrue(s.get(1, 0, 0).isAir());
		assertTrue(s.get(0, 0, 1).isAir()); // cave_air
		BlockState stairs = s.get(1, 0, 1);
		assertEquals(Blocks.OAK_STAIRS, stairs.getBlock());
		assertEquals(net.minecraft.core.Direction.EAST, stairs.getValue(BlockStateProperties.HORIZONTAL_FACING));
		assertEquals(net.minecraft.world.level.block.state.properties.Half.TOP, stairs.getValue(BlockStateProperties.HALF));
		assertEquals(Blocks.STONE.defaultBlockState(), s.get(1, 1, 1));
		assertEquals(3, s.nonAirCount()); // cave_air not counted
		assertEquals(current, s.dataVersion());
		assertTrue(l.warnings().isEmpty());
	}

	@Test
	void v2Loads() throws IOException {
		Path f = writeV2("b.schem", current, 2, 1, 1, palette("minecraft:stone", "minecraft:dirt"), varints(0, 1));
		Schematic s = loaded(SchematicLoader.load(f)).schematic();
		assertEquals(Blocks.STONE.defaultBlockState(), s.get(0, 0, 0));
		assertEquals(Blocks.DIRT.defaultBlockState(), s.get(1, 0, 0));
	}

	@Test
	void multiByteVarintsDecode() throws IOException {
		CompoundTag p = new CompoundTag();
		for (int i = 0; i < 300; i++) {
			p.putInt(i == 1 ? "minecraft:oak_sign[rotation=3]" : "minecraft:unknown_" + i, i);
		}
		// index 299 needs a two-byte varint; it is an unknown block, so it becomes air
		Path f = writeV3("c.schem", current, 1, 1, 2, p, varints(299, 1));
		Loaded l = loaded(SchematicLoader.load(f));
		assertTrue(l.schematic().get(0, 0, 0).isAir());
		assertEquals(Blocks.OAK_SIGN, l.schematic().get(0, 0, 1).getBlock());
	}

	@Test
	void unknownBlockBecomesAirAndIsCounted() throws IOException {
		Path f = writeV3("d.schem", current, 2, 1, 1,
			palette("minecraft:stone", "modded:thing", "minecraft:oak_stairs[facing=sideways,bogus=1]"),
			varints(1, 2));
		Loaded l = loaded(SchematicLoader.load(f));
		assertTrue(l.schematic().get(0, 0, 0).isAir());
		assertEquals(Blocks.OAK_STAIRS, l.schematic().get(1, 0, 0).getBlock());
		assertEquals(Map.of("modded:thing", 1), l.schematic().skipped());
		assertEquals(2, l.warnings().size());
		assertTrue(l.warnings().get(0).contains("modded:thing"));
		assertTrue(l.warnings().get(1).contains("oak_stairs"));
	}

	@Test
	void unparseableStatesBecomeAir() throws IOException {
		Path f = writeV3("e.schem", current, 3, 1, 1,
			palette("minecraft:stone[facing", "minecraft:stone[=x]", "Not A Block"), varints(0, 1, 2));
		Loaded l = loaded(SchematicLoader.load(f));
		assertEquals(0, l.schematic().nonAirCount());
		assertEquals(3, l.schematic().skipped().size());
	}

	@Test
	void newerDataVersionRefused() throws IOException {
		Path f = writeV3("f.schem", current + 1, 1, 1, 1, palette("minecraft:stone"), varints(0));
		assertEquals("made with a newer Minecraft (data version " + (current + 1) + " > " + current + "): update Minecraft",
			failed(SchematicLoader.load(f)));
	}

	@Test
	void oldDataVersionUpgradesGrassToShortGrass() throws IOException {
		Path f = writeV3("g.schem", 3465, 2, 1, 1,
			palette("minecraft:grass", "minecraft:oak_stairs[facing=east,half=top,shape=straight,waterlogged=false]"),
			varints(0, 1));
		Schematic s = loaded(SchematicLoader.load(f)).schematic();
		assertEquals(Blocks.SHORT_GRASS, s.get(0, 0, 0).getBlock());
		BlockState stairs = s.get(1, 0, 0);
		assertEquals(net.minecraft.core.Direction.EAST, stairs.getValue(BlockStateProperties.HORIZONTAL_FACING));
		assertTrue(s.skipped().isEmpty());
	}

	@Test
	void oldDataVersionGrassIsUnknownWithoutUpgrade() throws IOException {
		// same palette at the current version: "minecraft:grass" no longer exists
		Path f = writeV3("g2.schem", current, 1, 1, 1, palette("minecraft:grass"), varints(0));
		assertEquals(Map.of("minecraft:grass", 1), loaded(SchematicLoader.load(f)).schematic().skipped());
	}

	@Test
	void oversizeDimensionRefused() throws IOException {
		Path f = writeV3("h.schem", current, 513, 1, 1, palette("minecraft:stone"), varints(0));
		assertTrue(failed(SchematicLoader.load(f)).contains("width 513"));
	}

	@Test
	void maxSideLoads() throws IOException {
		Path f = writeV3("max.schem", current, 512, 1, 512, palette("minecraft:stone"), new byte[512 * 512]);
		assertEquals(512 * 512, loaded(SchematicLoader.load(f)).schematic().nonAirCount());
	}

	@Test
	void shortDataRefusedBeforeAllocating() throws IOException {
		Path f = writeV3("short.schem", current, 512, 512, 512, palette("minecraft:stone"), varints(0));
		assertEquals("block data has at most 1 cells, expected 134217728", failed(SchematicLoader.load(f)));
	}

	@Test
	void unpackedSizeOverQuotaRefused() throws IOException {
		Path f = writeV3("huge.schem", current, 1, 1, 1, palette("minecraft:stone"), new byte[101 << 20]);
		assertTrue(failed(SchematicLoader.load(f)).contains("100 MiB"));
	}

	@Test
	void tooDeepNestingKeepsTheGenericReason() throws IOException {
		CompoundTag root = new CompoundTag();
		for (int i = 0; i < 600; i++) {
			CompoundTag outer = new CompoundTag();
			outer.put("a", root);
			root = outer;
		}
		Path f = dir.resolve("deep.schem");
		NbtIo.writeCompressed(root, f);
		assertTrue(failed(SchematicLoader.load(f)).startsWith("could not read file: "));
	}

	@Test
	void hugeUnsignedWidthRefused() throws IOException {
		Path f = writeV3("h2.schem", current, 65535, 1, 1, palette("minecraft:stone"), varints(0));
		assertTrue(failed(SchematicLoader.load(f)).contains("65535"));
	}

	@Test
	void truncatedFileFails() throws IOException {
		Path ok = writeV3("i.schem", current, 2, 1, 1, palette("minecraft:stone"), varints(0, 0));
		byte[] bytes = Files.readAllBytes(ok);
		Path cut = dir.resolve("cut.schem");
		Files.write(cut, java.util.Arrays.copyOf(bytes, bytes.length / 2));
		failed(SchematicLoader.load(cut));
	}

	@Test
	void garbageAndMissingFilesFail() throws IOException {
		Path junk = dir.resolve("junk.schem");
		Files.writeString(junk, "not nbt at all");
		failed(SchematicLoader.load(junk));
		failed(SchematicLoader.load(dir.resolve("missing.schem")));
	}

	@Test
	void fileOverSizeCapRefused() throws IOException {
		Path big = dir.resolve("big.schem");
		try (RandomAccessFile raf = new RandomAccessFile(big.toFile(), "rw")) {
			raf.setLength(SchematicLoader.MAX_FILE_BYTES + 1);
		}
		assertTrue(failed(SchematicLoader.load(big)).contains("larger"));
	}

	@Test
	void hostilePaletteIdRefused() throws IOException {
		CompoundTag p = new CompoundTag();
		p.putInt("minecraft:stone", Integer.MAX_VALUE);
		assertTrue(failed(SchematicLoader.load(writeV3("j.schem", current, 1, 1, 1, p, varints(0)))).contains("palette index"));
		CompoundTag neg = new CompoundTag();
		neg.putInt("minecraft:stone", -1);
		failed(SchematicLoader.load(writeV3("j2.schem", current, 1, 1, 1, neg, varints(0))));
	}

	@Test
	void duplicatePaletteIdRefused() throws IOException {
		CompoundTag p = new CompoundTag();
		p.putInt("minecraft:stone", 0);
		p.putInt("minecraft:dirt", 0);
		failed(SchematicLoader.load(writeV3("k.schem", current, 1, 1, 1, p, varints(0))));
	}

	@Test
	void outOfRangeCellIndexRefused() throws IOException {
		Path f = writeV3("l.schem", current, 2, 1, 1, palette("minecraft:stone"), varints(0, 1));
		assertTrue(failed(SchematicLoader.load(f)).contains("out of range"));
	}

	@Test
	void wrongCellCountRefused() throws IOException {
		failed(SchematicLoader.load(writeV3("m.schem", current, 2, 1, 1, palette("minecraft:stone"), varints(0))));
		failed(SchematicLoader.load(writeV3("m2.schem", current, 2, 1, 1, palette("minecraft:stone"), varints(0, 0, 0))));
		failed(SchematicLoader.load(writeV3("m3.schem", current, 1, 1, 1, palette("minecraft:stone"), new byte[] {(byte) 0x80})));
		failed(SchematicLoader.load(writeV3("m4.schem", current, 1, 1, 1, palette("minecraft:stone"),
			new byte[] {(byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, (byte) 0xFF, 0x7F})));
	}

	@Test
	void missingOrAncientDataVersionRefused() throws IOException {
		failed(SchematicLoader.load(writeV3("n.schem", 0, 1, 1, 1, palette("minecraft:stone"), varints(0))));
		failed(SchematicLoader.load(writeV3("n2.schem", 1450, 1, 1, 1, palette("minecraft:stone"), varints(0))));
	}

	@Test
	void fixturesLoadWhenPresent() throws IOException {
		Path fixtures = Path.of("..", "spec", "fixtures");
		Assumptions.assumeTrue(Files.isDirectory(fixtures));
		try (Stream<Path> files = Files.list(fixtures)) {
			for (Path f : files.filter(p -> p.toString().endsWith(".schem")).toList()) {
				Loaded l = loaded(SchematicLoader.load(f));
				assertTrue(l.schematic().nonAirCount() > 0, f.toString());
			}
		}
	}
}
