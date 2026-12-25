package dev.vibebuilder.hologram;

import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.Map;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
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
}
