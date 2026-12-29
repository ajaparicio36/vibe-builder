package dev.vibebuilder.hologram;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Map;
import java.util.OptionalInt;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class HologramStateTest {
	@BeforeAll
	static void boot() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	@AfterEach
	void reset() {
		HologramState.clear();
	}

	@Test
	void onlyALockedHologramHasAnIndex() {
		BlockState[] palette = {Blocks.AIR.defaultBlockState(), Blocks.STONE.defaultBlockState()};
		Schematic s = new Schematic("t", 2, 1, 1, palette, new int[] {1, 0}, 0, Map.of());
		Placement p = new Placement(BlockPos.ZERO, Rotation.NONE, Mirror.NONE, 2, 1, 1);
		HologramState.activate(Path.of("t.schem"), s, p, HologramState.Mode.PLACING);
		HologramState.setPlacement(p.withOrigin(new BlockPos(5, 0, 0)));
		assertNull(HologramState.index());

		HologramState.setMode(HologramState.Mode.LOCKED);
		DiffIndex index = HologramState.index();
		assertNotNull(index);
		assertTrue(index.version() > 0); // the build was started

		HologramState.setMode(HologramState.Mode.PLACING);
		assertNull(HologramState.index());
	}

	private static Placement place(int height, HologramState.Mode mode) {
		BlockState[] palette = {Blocks.AIR.defaultBlockState(), Blocks.STONE.defaultBlockState()};
		int[] cells = new int[height];
		Arrays.fill(cells, 1);
		Placement p = new Placement(BlockPos.ZERO, Rotation.NONE, Mirror.NONE, 1, height, 1);
		HologramState.activate(Path.of("t.schem"), new Schematic("t", 1, height, 1, palette, cells, 0, Map.of()), p, mode);
		return p;
	}

	private static void stand(Vec3 pos, int ticks) {
		for (int i = 0; i < ticks; i++) {
			HologramState.tickPreview(pos);
		}
	}

	@Test
	void placingShowsBlocksOnlyAfterASecondWithoutMoving() {
		Placement p = place(1, HologramState.Mode.PLACING);
		Vec3 here = new Vec3(1, 2, 3);
		stand(here, HologramState.PREVIEW_TICKS); // the first tick only records the position
		assertNull(HologramState.index());
		stand(here, 1);
		DiffIndex shown = HologramState.index();
		assertNotNull(shown);
		stand(here, 100);
		assertSame(shown, HologramState.index()); // not rebuilt while it shows

		stand(new Vec3(1, 2, 3.1), 1); // the player moves
		assertNull(HologramState.index());
		stand(new Vec3(1, 2, 3.1), HologramState.PREVIEW_TICKS);
		assertNotNull(HologramState.index());

		HologramState.setPlacement(p.nudged(1, 0, 0)); // the hologram moves
		assertNull(HologramState.index());
		stand(new Vec3(1, 2, 3.1), HologramState.PREVIEW_TICKS - 1);
		assertNull(HologramState.index());
		stand(new Vec3(1, 2, 3.1), 1);
		assertNotNull(HologramState.index());
	}

	@Test
	void walkingNeverDropsALockedHologram() {
		place(1, HologramState.Mode.LOCKED);
		DiffIndex index = HologramState.index();
		stand(new Vec3(1, 2, 3), 1);
		stand(new Vec3(9, 2, 3), 50);
		assertSame(index, HologramState.index());
	}

	@Test
	void shavingLowersTheTopLayerByOneAndStopsAtBothEnds() {
		place(3, HologramState.Mode.LOCKED);
		HologramState.shaveLayers(1); // already whole
		assertEquals(OptionalInt.empty(), HologramState.layer());
		HologramState.shaveLayers(-1);
		assertEquals(OptionalInt.of(1), HologramState.layer());
		assertTrue(HologramState.upTo());
		HologramState.shaveLayers(-1);
		HologramState.shaveLayers(-1); // the bottom layer always stays
		assertEquals(OptionalInt.of(0), HologramState.layer());
		HologramState.shaveLayers(1);
		HologramState.shaveLayers(1);
		assertEquals(OptionalInt.empty(), HologramState.layer()); // whole again

		HologramState.setLayer(OptionalInt.of(1), false); // Page Up / Page Down still show a single layer
		assertFalse(HologramState.upTo());
	}
}
