package dev.vibebuilder.materials;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.library.SchematicLoader;
import dev.vibebuilder.materials.MaterialCounter.Cost;
import dev.vibebuilder.materials.MaterialCounter.Totals;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import net.minecraft.SharedConstants;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BedPart;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.DoubleBlockHalf;
import net.minecraft.world.level.block.state.properties.Half;
import net.minecraft.world.level.block.state.properties.SlabType;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class MaterialCounterTest {
	private static final Path SPEC = Path.of("..", "spec");

	@BeforeAll
	static void bootstrap() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	private static void assertItems(Item item, int count, BlockState s) {
		assertEquals(new Cost.Items(item, count), MaterialCounter.cost(s));
	}

	private static void assertNone(BlockState s) {
		assertInstanceOf(Cost.None.class, MaterialCounter.cost(s));
	}

	@Test
	void doorCountsOnceAndSkipsUpperHalf() {
		BlockState door = Blocks.OAK_DOOR.defaultBlockState();
		assertItems(Items.OAK_DOOR, 1, door.setValue(BlockStateProperties.DOUBLE_BLOCK_HALF, DoubleBlockHalf.LOWER));
		assertNone(door.setValue(BlockStateProperties.DOUBLE_BLOCK_HALF, DoubleBlockHalf.UPPER));
	}

	@Test
	void bedCountsOnceAndSkipsHead() {
		BlockState bed = Blocks.STRAW_BED.defaultBlockState();
		assertItems(Items.STRAW_BED, 1, bed.setValue(BlockStateProperties.BED_PART, BedPart.FOOT));
		assertNone(bed.setValue(BlockStateProperties.BED_PART, BedPart.HEAD));
	}

	@Test
	void doubleSlabCountsTwice() {
		BlockState slab = Blocks.SPRUCE_SLAB.defaultBlockState();
		assertItems(Items.SPRUCE_SLAB, 2, slab.setValue(BlockStateProperties.SLAB_TYPE, SlabType.DOUBLE));
		assertItems(Items.SPRUCE_SLAB, 1, slab.setValue(BlockStateProperties.SLAB_TYPE, SlabType.BOTTOM));
		assertItems(Items.SPRUCE_SLAB, 1, slab.setValue(BlockStateProperties.SLAB_TYPE, SlabType.TOP));
	}

	@Test
	void topHalfStairsCountOnce() {
		assertItems(Items.OAK_STAIRS, 1, Blocks.OAK_STAIRS.defaultBlockState().setValue(BlockStateProperties.HALF, Half.TOP));
	}

	@Test
	void countLikeProperties() {
		assertItems(Items.CANDLE, 3, Blocks.CANDLE.defaultBlockState().setValue(BlockStateProperties.CANDLES, 3));
		assertItems(Items.SEA_PICKLE, 4, Blocks.SEA_PICKLE.defaultBlockState().setValue(BlockStateProperties.PICKLES, 4));
		assertItems(Items.SNOW, 5, Blocks.SNOW.defaultBlockState().setValue(BlockStateProperties.LAYERS, 5));
		assertItems(Items.PINK_PETALS, 3, Blocks.PINK_PETALS.defaultBlockState().setValue(BlockStateProperties.FLOWER_AMOUNT, 3));
		assertItems(Items.LEAF_LITTER, 2, Blocks.LEAF_LITTER.defaultBlockState().setValue(BlockStateProperties.SEGMENT_AMOUNT, 2));
		assertItems(Items.TURTLE_EGG, 2, Blocks.TURTLE_EGG.defaultBlockState().setValue(BlockStateProperties.EGGS, 2));
	}

	@Test
	void fluids() {
		BlockState water = Blocks.WATER.defaultBlockState();
		assertItems(Items.WATER_BUCKET, 1, water.setValue(BlockStateProperties.LEVEL, 0));
		assertNone(water.setValue(BlockStateProperties.LEVEL, 5));
		assertItems(Items.LAVA_BUCKET, 1, Blocks.LAVA.defaultBlockState());
		assertNone(Blocks.LAVA.defaultBlockState().setValue(BlockStateProperties.LEVEL, 3));
	}

	@Test
	void waterloggedStairsCostOnlyTheStairs() {
		assertItems(Items.OAK_STAIRS, 1, Blocks.OAK_STAIRS.defaultBlockState().setValue(BlockStateProperties.WATERLOGGED, true));
	}

	@Test
	void freeBlocks() {
		assertNone(Blocks.AIR.defaultBlockState());
		assertNone(Blocks.CAVE_AIR.defaultBlockState());
		assertNone(Blocks.VOID_AIR.defaultBlockState());
		assertNone(Blocks.PISTON_HEAD.defaultBlockState());
		assertNone(Blocks.MOVING_PISTON.defaultBlockState());
	}

	@Test
	void tableDecidesTheItem() {
		assertItems(Items.FLOWER_POT, 1, Blocks.POTTED_POPPY.defaultBlockState());
	}

	@Test
	void blockWithoutItemIsUnobtainable() {
		assertEquals(new Cost.Unobtainable(Blocks.FIRE, 1), MaterialCounter.cost(Blocks.FIRE.defaultBlockState()));
		assertEquals(new Cost.Unobtainable(Blocks.NETHER_PORTAL, 1), MaterialCounter.cost(Blocks.NETHER_PORTAL.defaultBlockState()));
	}

	@Test
	void registryWideAgreementWithTable() throws IOException {
		JsonObject table;
		try (var reader = Files.newBufferedReader(SPEC.resolve("block-items.json"))) {
			table = JsonParser.parseReader(reader).getAsJsonObject();
		}
		for (Block block : BuiltInRegistries.BLOCK) {
			String id = BuiltInRegistries.BLOCK.getKey(block).toString();
			assertTrue(table.has(id), "spec/block-items.json has no entry for " + id);
			JsonElement entry = table.get(id);
			Cost cost = MaterialCounter.cost(block.defaultBlockState());
			if (block.defaultBlockState().isAir() || id.equals("minecraft:piston_head") || id.equals("minecraft:moving_piston")) {
				assertInstanceOf(Cost.None.class, cost, id);
			} else if (entry.isJsonNull()) {
				assertInstanceOf(Cost.Unobtainable.class, cost, id);
			} else {
				Item item = BuiltInRegistries.ITEM.getValue(Identifier.parse(entry.getAsString()));
				assertNotEquals(Items.AIR, item, id + " -> " + entry.getAsString() + " is not an item");
				assertEquals(new Cost.Items(item, 1), cost, id);
			}
		}
	}

	@Test
	void fixturesMatchSharedOracle() throws IOException {
		Path fixtures = SPEC.resolve("fixtures");
		assertTrue(Files.isDirectory(fixtures), "missing " + fixtures.toAbsolutePath());
		JsonObject oracle;
		try (var reader = Files.newBufferedReader(fixtures.resolve("materials.json"))) {
			oracle = JsonParser.parseReader(reader).getAsJsonObject();
		}
		assertEquals(2, oracle.size());
		for (Map.Entry<String, JsonElement> fixture : oracle.entrySet()) {
			SchematicLoader.LoadResult result = SchematicLoader.load(fixtures.resolve(fixture.getKey() + ".schem"));
			Schematic schematic = assertInstanceOf(SchematicLoader.Loaded.class, result, fixture.getKey()).schematic();
			Totals totals = MaterialCounter.countAll(schematic);
			Map<String, Integer> actual = new HashMap<>();
			totals.items().forEach((item, n) -> actual.put(BuiltInRegistries.ITEM.getKey(item).toString(), n));
			Map<String, Integer> expected = new HashMap<>();
			fixture.getValue().getAsJsonObject().entrySet().forEach(e -> expected.put(e.getKey(), e.getValue().getAsInt()));
			assertEquals(expected, actual, fixture.getKey());
			assertTrue(totals.unobtainable().isEmpty(), fixture.getKey());
		}
	}
}
