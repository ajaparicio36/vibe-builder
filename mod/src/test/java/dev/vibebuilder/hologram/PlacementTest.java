package dev.vibebuilder.hologram;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Optional;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class PlacementTest {
	private static final int W = 3;
	private static final int H = 2;
	private static final int L = 5;
	private static final BlockPos ORIGIN = new BlockPos(10, 64, -20);

	@BeforeAll
	static void boot() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	private static Placement at(Rotation r, Mirror m) {
		return new Placement(ORIGIN, r, m, W, H, L);
	}

	@Test
	void pinnedPositionPerRotation() {
		// schematic (x=2, z=0): its east-most, north-most column
		assertEquals(ORIGIN.offset(2, 1, 0), at(Rotation.NONE, Mirror.NONE).toWorld(2, 1, 0));
		assertEquals(ORIGIN.offset(L - 1, 1, 2), at(Rotation.CLOCKWISE_90, Mirror.NONE).toWorld(2, 1, 0));
		assertEquals(ORIGIN.offset(0, 1, L - 1), at(Rotation.CLOCKWISE_180, Mirror.NONE).toWorld(2, 1, 0));
		assertEquals(ORIGIN.offset(0, 1, 0), at(Rotation.COUNTERCLOCKWISE_90, Mirror.NONE).toWorld(2, 1, 0));
	}

	@Test
	void theHeldBlockGoesWhereYouAimAndStaysThereWhenTurning() {
		BlockPos aim = new BlockPos(100, 70, 100);
		for (Rotation r : Rotation.values()) {
			for (Mirror m : Mirror.values()) {
				for (Placement.Align align : Placement.Align.values()) {
					Placement p = at(r, m).heldAt(aim, align);
					assertEquals(aim, p.held(align));
					assertTrue(p.worldBox().isInside(aim));
					assertEquals(aim, p.rotatedClockwise().heldAt(aim, align).held(align));
				}
			}
		}
		assertEquals(aim, at(Rotation.NONE, Mirror.NONE).heldAt(aim, Placement.Align.CORNER).origin());
		assertEquals(aim.offset(-1, 0, -2), at(Rotation.NONE, Mirror.NONE).heldAt(aim, Placement.Align.MIDDLE).origin());
	}

	@Test
	void theFrontIsTheSideTheArrowLeaves() {
		assertEquals(Direction.SOUTH, at(Rotation.NONE, Mirror.NONE).front());
		assertEquals(Direction.WEST, at(Rotation.CLOCKWISE_90, Mirror.NONE).front());
		assertEquals(Direction.NORTH, at(Rotation.NONE, Mirror.LEFT_RIGHT).front());
		for (Rotation r : Rotation.values()) {
			for (Mirror m : Mirror.values()) {
				Placement p = at(r, m);
				BlockPos outside = p.held(Placement.Align.FRONT).relative(p.front());
				assertTrue(p.toLocal(outside).isEmpty(), r + " " + m); // one step out of the front leaves the box
			}
		}
	}

	@Test
	void pinnedPositionPerMirror() {
		assertEquals(ORIGIN.offset(2, 0, L - 1), at(Rotation.NONE, Mirror.LEFT_RIGHT).toWorld(2, 0, 0));
		assertEquals(ORIGIN.offset(0, 0, 0), at(Rotation.NONE, Mirror.FRONT_BACK).toWorld(2, 0, 0));
	}

	@Test
	void worldBoxStaysAtOriginWithRotatedFootprint() {
		for (Rotation r : Rotation.values()) {
			BoundingBox box = at(r, Mirror.NONE).worldBox();
			boolean swapped = r == Rotation.CLOCKWISE_90 || r == Rotation.COUNTERCLOCKWISE_90;
			assertEquals(ORIGIN.getX(), box.minX());
			assertEquals(ORIGIN.getZ(), box.minZ());
			assertEquals(swapped ? L : W, box.getXSpan());
			assertEquals(swapped ? W : L, box.getZSpan());
			assertEquals(H, box.getYSpan());
		}
	}

	@Test
	void toLocalInvertsToWorldAndRejectsOutside() {
		for (Rotation r : Rotation.values()) {
			for (Mirror m : Mirror.values()) {
				Placement p = at(r, m);
				BoundingBox box = p.worldBox();
				int inside = 0;
				for (int x = box.minX() - 1; x <= box.maxX() + 1; x++) {
					for (int y = box.minY() - 1; y <= box.maxY() + 1; y++) {
						for (int z = box.minZ() - 1; z <= box.maxZ() + 1; z++) {
							BlockPos pos = new BlockPos(x, y, z);
							Optional<int[]> local = p.toLocal(pos);
							assertEquals(box.isInside(pos), local.isPresent(), r + " " + m);
							if (local.isPresent()) {
								int[] l = local.get();
								assertEquals(pos, p.toWorld(l[0], l[1], l[2]));
								inside++;
							}
						}
					}
				}
				assertEquals(W * H * L, inside);
			}
		}
	}

	/** A stair facing d, transformed like the placement transforms states, must move the way toWorld moves cells. */
	@Test
	void cellStepsFollowTransformedStairFacing() {
		for (Rotation r : Rotation.values()) {
			for (Mirror m : Mirror.values()) {
				Placement p = at(r, m);
				for (Direction d : Direction.Plane.HORIZONTAL) {
					BlockState stair = Blocks.OAK_STAIRS.defaultBlockState().setValue(BlockStateProperties.HORIZONTAL_FACING, d);
					Direction expected = p.transform(stair).getValue(BlockStateProperties.HORIZONTAL_FACING);
					BlockPos a = p.toWorld(1, 0, 2);
					BlockPos b = p.toWorld(1 + d.getStepX(), 0, 2 + d.getStepZ());
					assertEquals(new BlockPos(expected.getStepX(), 0, expected.getStepZ()), b.subtract(a), r + " " + m + " " + d);
				}
			}
		}
	}

	@Test
	void withers() {
		Placement p = at(Rotation.NONE, Mirror.NONE);
		assertEquals(Rotation.CLOCKWISE_90, p.rotatedClockwise().rotation());
		assertEquals(Rotation.NONE, p.rotatedClockwise().rotatedClockwise().rotatedClockwise().rotatedClockwise().rotation());
		assertEquals(Mirror.LEFT_RIGHT, p.cycledMirror().mirror());
		assertEquals(Mirror.FRONT_BACK, p.cycledMirror().cycledMirror().mirror());
		assertEquals(Mirror.NONE, p.cycledMirror().cycledMirror().cycledMirror().mirror());
		assertEquals(ORIGIN.offset(1, 2, 3), p.nudged(1, 2, 3).origin());
		assertEquals(new BlockPos(1, 1, 1), p.withOrigin(new BlockPos(1, 1, 1)).origin());
		assertTrue(p.nudged(0, 0, 0).equals(p));
	}
}
