package dev.vibebuilder.library;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.library.SchematicShape.Cells;
import dev.vibebuilder.library.SchematicShape.Fitted;
import java.util.Arrays;
import java.util.Map;
import java.util.stream.IntStream;
import net.minecraft.SharedConstants;
import net.minecraft.core.Direction;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class SchematicShapeTest {
	@BeforeAll
	static void bootstrap() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	private static Schematic of(int w, int h, int l, int[] cells, Block... palette) {
		BlockState[] states = Arrays.stream(palette).map(Block::defaultBlockState).toArray(BlockState[]::new);
		return new Schematic("test", w, h, l, states, cells, 0, Map.of());
	}

	private static Schematic solid(int size) {
		return of(size, size, size, new int[size * size * size], Blocks.STONE);
	}

	@Test
	void onlyTheOutsideOfASolidCubeIsVisible() {
		Cells c = SchematicShape.visible(solid(5), 5, Integer.MAX_VALUE);
		assertNotNull(c);
		assertEquals(125 - 27, c.at().length);
		int faces = IntStream.range(0, c.faces().length).map(i -> Integer.bitCount(c.faces()[i])).sum();
		assertEquals(6 * 25, faces);
	}

	@Test
	void cuttingLayersOpensTheTop() {
		Cells c = SchematicShape.visible(solid(5), 3, Integer.MAX_VALUE);
		assertNotNull(c);
		int middle = 2 + 2 * 5 + 2 * 25; // inside the whole cube, on top once cut
		int i = IntStream.range(0, c.at().length).filter(k -> c.at()[k] == middle).findFirst().orElseThrow();
		assertEquals(1 << Direction.UP.ordinal(), c.faces()[i]);
		assertTrue(Arrays.stream(c.at()).allMatch(at -> at < 3 * 25));
	}

	@Test
	void glassHidesFacesOnlyAgainstGlass() {
		Cells c = SchematicShape.visible(of(3, 1, 1, new int[] {0, 0, 1}, Blocks.GLASS, Blocks.STONE), 1, 10);
		assertNotNull(c);
		int west = 1 << Direction.WEST.ordinal();
		int east = 1 << Direction.EAST.ordinal();
		assertEquals(0, c.faces()[0] & east);
		assertEquals(0, c.faces()[1] & (west | east)); // glass on one side, stone on the other
		assertEquals(west, c.faces()[2] & west); // stone seen through the glass
	}

	@Test
	void bigBuildsShrinkUntilTheyFit() {
		Schematic s = solid(17);
		assertNull(SchematicShape.visible(s, 17, 100));
		Fitted f = SchematicShape.fit(s, 100);
		assertEquals(4, f.scale());
		assertEquals(5, f.schematic().width()); // 17 -> 9 -> 5
		assertEquals(1, SchematicShape.fit(solid(4), 100).scale());
	}

	@Test
	void halvingKeepsWallsAndDropsLoneBlocks() {
		int[] cells = new int[4 * 2 * 2]; // air, except:
		cells[0] = cells[4] = cells[8] = cells[12] = 1; // a wall one thick at x = 0
		cells[3] = 2; // one flower at x = 3
		Schematic h = SchematicShape.half(of(4, 2, 2, cells, Blocks.AIR, Blocks.STONE, Blocks.POPPY));
		assertEquals(2, h.width());
		assertTrue(h.get(0, 0, 0).is(Blocks.STONE));
		assertTrue(h.get(1, 0, 0).isAir());
	}

	@Test
	void namesCannotLeaveTheFolder() {
		assertTrue(SchematicNames.valid("My castle (v2)"));
		for (String bad : new String[] {"", "  ", "..", ".hidden", "a/b", "a\\b", "C:x", "a?", "tab\t", "x".repeat(101)}) {
			assertFalse(SchematicNames.valid(bad), bad);
		}
	}
}
