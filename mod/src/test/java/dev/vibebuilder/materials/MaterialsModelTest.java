package dev.vibebuilder.materials;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.materials.MaterialsModel.Model;
import dev.vibebuilder.materials.MaterialsModel.Row;
import java.util.List;
import java.util.Map;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.DoubleBlockHalf;
import net.minecraft.world.level.block.state.properties.SlabType;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class MaterialsModelTest {
	private static BlockState AIR;
	private static BlockState STONE;
	private static BlockState DIRT;
	private static BlockState COBBLE;

	@BeforeAll
	static void boot() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
		AIR = Blocks.AIR.defaultBlockState();
		STONE = Blocks.STONE.defaultBlockState();
		DIRT = Blocks.DIRT.defaultBlockState();
		COBBLE = Blocks.COBBLESTONE.defaultBlockState();
	}

	/** A row of cells along x: {@code cells[i]} is a palette index. */
	private static DiffIndex index(BlockState[] palette, int[] cells, DiffIndex.WorldView w) {
		Schematic s = new Schematic("t", cells.length, 1, 1, palette, cells, 0, Map.of());
		DiffIndex d = new DiffIndex(s, new Placement(BlockPos.ZERO, Rotation.NONE, Mirror.NONE, cells.length, 1, 1));
		d.startBuild();
		assertTrue(d.buildStep(w, Integer.MAX_VALUE));
		return d;
	}

	private static Model model(BlockState[] palette, int[] cells) {
		return MaterialsModel.compute(index(palette, cells, p -> AIR), item -> 0);
	}

	@Test
	void statesOfTheSameItemAggregate() {
		BlockState north = Blocks.OAK_STAIRS.defaultBlockState().setValue(BlockStateProperties.HORIZONTAL_FACING, Direction.NORTH);
		BlockState east = north.setValue(BlockStateProperties.HORIZONTAL_FACING, Direction.EAST);
		Model m = model(new BlockState[] {AIR, north, east}, new int[] {1, 1, 1, 2, 2, 0});
		assertEquals(List.of(new Row(Items.OAK_STAIRS, 5, 5, 0)), m.rows());
		assertEquals(5, m.neededTotal());
		assertEquals(0, m.placedTotal());
	}

	@Test
	void doubleSlabCountsTwoAndDoorOnce() {
		BlockState doubleSlab = Blocks.OAK_SLAB.defaultBlockState().setValue(BlockStateProperties.SLAB_TYPE, SlabType.DOUBLE);
		BlockState bottomSlab = Blocks.OAK_SLAB.defaultBlockState();
		BlockState lower = Blocks.OAK_DOOR.defaultBlockState().setValue(BlockStateProperties.DOUBLE_BLOCK_HALF, DoubleBlockHalf.LOWER);
		BlockState upper = lower.setValue(BlockStateProperties.DOUBLE_BLOCK_HALF, DoubleBlockHalf.UPPER);
		Model m = model(new BlockState[] {doubleSlab, bottomSlab, lower, upper}, new int[] {0, 0, 0, 1, 2, 3});
		assertEquals(
			List.of(new Row(Items.OAK_SLAB, 7, 7, 0), new Row(Items.OAK_DOOR, 1, 1, 0)),
			m.rows());
		assertEquals(8, m.neededTotal());
	}

	@Test
	void carriedComesFromTheFunction() {
		Model m = MaterialsModel.compute(
			index(new BlockState[] {AIR, STONE, DIRT}, new int[] {1, 1, 2}, p -> AIR),
			item -> item == Items.STONE ? 5 : 0);
		assertEquals(List.of(new Row(Items.STONE, 2, 2, 5), new Row(Items.DIRT, 1, 1, 0)), m.rows());
	}

	@Test
	void sortedByRemainingThenItemId() {
		// cobblestone 7, dirt 5, stone 5: dirt sorts before stone by id
		Model m = model(new BlockState[] {STONE, DIRT, COBBLE},
			new int[] {0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2});
		assertEquals(List.of(Items.COBBLESTONE, Items.DIRT, Items.STONE), m.rows().stream().map(Row::item).toList());
	}

	@Test
	void rowsWithNothingRemainingAreDroppedButStillCountAsPlaced() {
		DiffIndex.WorldView w = p -> p.getX() < 2 ? DIRT : AIR; // both dirt cells built, stone not
		Model m = MaterialsModel.compute(index(new BlockState[] {STONE, DIRT}, new int[] {1, 1, 0, 0, 0}, w), item -> 0);
		assertEquals(List.of(new Row(Items.STONE, 3, 3, 0)), m.rows());
		assertEquals(5, m.neededTotal());
		assertEquals(2, m.placedTotal());
		assertEquals(2, new Row(Items.DIRT, 2, 0, 0).placed());
	}

	@Test
	void unobtainableBlocksAreReportedSeparately() {
		BlockState portal = Blocks.END_PORTAL.defaultBlockState();
		Model m = model(new BlockState[] {STONE, portal}, new int[] {0, 1, 1});
		assertEquals(List.of(new Row(Items.STONE, 1, 1, 0)), m.rows());
		assertEquals(Map.of(Blocks.END_PORTAL, 2), m.unobtainableRemaining());
		assertEquals(3, m.neededTotal());
	}

	@Test
	void scanningUntilTheIndexIsBuilt() {
		Schematic s = new Schematic("t", 2, 1, 1, new BlockState[] {STONE}, new int[] {0, 0}, 0, Map.of());
		DiffIndex d = new DiffIndex(s, new Placement(BlockPos.ZERO, Rotation.NONE, Mirror.NONE, 2, 1, 1));
		Item[] asked = new Item[1];
		Model before = MaterialsModel.compute(d, item -> {
			asked[0] = item;
			return 0;
		});
		assertTrue(before.scanning());
		assertTrue(before.rows().isEmpty());
		d.startBuild();
		d.buildStep(p -> AIR, 1);
		assertTrue(MaterialsModel.compute(d, item -> 0).scanning());
		d.buildStep(p -> AIR, 1);
		Model after = MaterialsModel.compute(d, item -> 0);
		assertFalse(after.scanning());
		assertEquals(List.of(new Row(Items.STONE, 2, 2, 0)), after.rows());
	}
}
