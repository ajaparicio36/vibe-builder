package dev.vibebuilder.hologram;

import static dev.vibebuilder.hologram.Matcher.Status.CORRECT;
import static dev.vibebuilder.hologram.Matcher.Status.IGNORED;
import static dev.vibebuilder.hologram.Matcher.Status.MISSING;
import static dev.vibebuilder.hologram.Matcher.Status.WRONG;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Set;
import java.util.TreeSet;
import net.minecraft.SharedConstants;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.block.state.properties.SlabType;
import net.minecraft.world.level.block.state.properties.StairsShape;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class MatcherTest {
	@BeforeAll
	static void boot() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	@Test
	void fenceConnectionsAreIgnored() {
		BlockState a = Blocks.OAK_FENCE.defaultBlockState();
		BlockState b = a.setValue(BlockStateProperties.NORTH, true).setValue(BlockStateProperties.EAST, true);
		assertEquals(CORRECT, Matcher.match(a, b));
	}

	@Test
	void stairShapeIgnoredFacingCompared() {
		BlockState t = Blocks.OAK_STAIRS.defaultBlockState();
		assertEquals(CORRECT, Matcher.match(t, t.setValue(BlockStateProperties.STAIRS_SHAPE, StairsShape.OUTER_LEFT)));
		assertEquals(WRONG, Matcher.match(t, t.setValue(BlockStateProperties.HORIZONTAL_FACING, Direction.SOUTH)));
	}

	@Test
	void slabTypes() {
		BlockState bottom = Blocks.STONE_SLAB.defaultBlockState();
		BlockState top = bottom.setValue(BlockStateProperties.SLAB_TYPE, SlabType.TOP);
		BlockState dbl = bottom.setValue(BlockStateProperties.SLAB_TYPE, SlabType.DOUBLE);
		assertEquals(WRONG, Matcher.match(bottom, top));
		assertEquals(MISSING, Matcher.match(dbl, bottom));
		assertEquals(MISSING, Matcher.match(dbl, top));
		assertEquals(WRONG, Matcher.match(bottom, dbl));
	}

	@Test
	void doorsAndGatesOpenIgnoredTrapdoorOpenCompared() {
		BlockState door = Blocks.OAK_DOOR.defaultBlockState();
		assertEquals(CORRECT, Matcher.match(door, door.setValue(BlockStateProperties.OPEN, true)));
		BlockState gate = Blocks.OAK_FENCE_GATE.defaultBlockState();
		assertEquals(CORRECT, Matcher.match(gate, gate.setValue(BlockStateProperties.OPEN, true)));
		BlockState trap = Blocks.OAK_TRAPDOOR.defaultBlockState();
		assertEquals(WRONG, Matcher.match(trap, trap.setValue(BlockStateProperties.OPEN, true)));
	}

	@Test
	void vineFacesCompared() {
		BlockState vine = Blocks.VINE.defaultBlockState().setValue(BlockStateProperties.NORTH, true);
		assertEquals(WRONG, Matcher.match(vine, Blocks.VINE.defaultBlockState().setValue(BlockStateProperties.EAST, true)));
		assertEquals(CORRECT, Matcher.match(vine, vine));
	}

	@Test
	void airAndReplaceables() {
		BlockState air = Blocks.AIR.defaultBlockState();
		BlockState stone = Blocks.STONE.defaultBlockState();
		assertEquals(IGNORED, Matcher.match(air, stone));
		assertEquals(IGNORED, Matcher.match(Blocks.CAVE_AIR.defaultBlockState(), stone));
		assertEquals(IGNORED, Matcher.match(Blocks.VOID_AIR.defaultBlockState(), stone));
		assertEquals(MISSING, Matcher.match(stone, air));
		assertEquals(MISSING, Matcher.match(stone, Blocks.CAVE_AIR.defaultBlockState()));
		assertEquals(MISSING, Matcher.match(stone, Blocks.SHORT_GRASS.defaultBlockState()));
		assertEquals(MISSING, Matcher.match(stone, Blocks.WATER.defaultBlockState()));
		assertEquals(MISSING, Matcher.match(stone, Blocks.SNOW.defaultBlockState()));
		assertEquals(WRONG, Matcher.match(stone, Blocks.DIRT.defaultBlockState()));
	}

	@Test
	void lowerCountIsMissingHigherIsWrong() {
		BlockState snow3 = Blocks.SNOW.defaultBlockState().setValue(BlockStateProperties.LAYERS, 3);
		BlockState snow1 = snow3.setValue(BlockStateProperties.LAYERS, 1);
		assertEquals(MISSING, Matcher.match(snow3, snow1));
		assertEquals(WRONG, Matcher.match(snow1, snow3));
		BlockState c = Blocks.CANDLE.defaultBlockState().setValue(BlockStateProperties.CANDLES, 4);
		assertEquals(MISSING, Matcher.match(c, c.setValue(BlockStateProperties.CANDLES, 2)));
		assertEquals(CORRECT, Matcher.match(c, c.setValue(BlockStateProperties.LIT, true)));
		BlockState pickles = Blocks.SEA_PICKLE.defaultBlockState().setValue(BlockStateProperties.PICKLES, 3);
		assertEquals(MISSING, Matcher.match(pickles, pickles.setValue(BlockStateProperties.PICKLES, 1)));
		assertEquals(WRONG, Matcher.match(pickles, pickles.setValue(BlockStateProperties.PICKLES, 4)));
	}

	@Test
	void dirtGrassEquivalences() {
		BlockState dirt = Blocks.DIRT.defaultBlockState();
		BlockState grass = Blocks.GRASS_BLOCK.defaultBlockState();
		assertEquals(CORRECT, Matcher.match(grass, dirt));
		assertEquals(CORRECT, Matcher.match(dirt, grass));
		for (Block b : new Block[] {Blocks.MYCELIUM, Blocks.DIRT_PATH, Blocks.FARMLAND, Blocks.PODZOL}) {
			assertEquals(CORRECT, Matcher.match(b.defaultBlockState(), dirt), b.toString());
			assertEquals(WRONG, Matcher.match(dirt, b.defaultBlockState()), b.toString());
		}
		assertEquals(WRONG, Matcher.match(Blocks.MYCELIUM.defaultBlockState(), grass));
	}

	@Test
	void everyRegistryPropertyIsClassifiedExactlyOnce() {
		Set<String> unclassified = new TreeSet<>();
		Set<String> both = new TreeSet<>();
		for (Block block : BuiltInRegistries.BLOCK) {
			for (Property<?> p : block.getStateDefinition().getProperties()) {
				String n = p.getName();
				int hits = (Matcher.COMPARED.contains(n) ? 1 : 0) + (Matcher.IGNORED_PROPS.contains(n) ? 1 : 0)
					+ (Matcher.CONTEXTUAL.contains(n) ? 1 : 0);
				if (hits == 0) {
					unclassified.add(n);
				} else if (hits > 1) {
					both.add(n);
				}
			}
		}
		assertTrue(unclassified.isEmpty(), "unclassified: " + unclassified);
		assertTrue(both.isEmpty(), "in several sets: " + both);
	}
}
