package dev.vibebuilder.hologram;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.library.Schematic;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Set;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class DiffIndexTest {
	private static BlockState AIR;
	private static BlockState STONE;

	@BeforeAll
	static void boot() {
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
		AIR = Blocks.AIR.defaultBlockState();
		STONE = Blocks.STONE.defaultBlockState();
	}

	private static final class FakeWorld implements DiffIndex.WorldView {
		final Map<BlockPos, BlockState> blocks = new HashMap<>();

		@Override
		public BlockState get(BlockPos p) {
			return blocks.getOrDefault(p, AIR);
		}
	}

	/** Every cell is stone. */
	private static Schematic stone(int w, int h, int l) {
		int[] cells = new int[w * h * l];
		Arrays.fill(cells, 1);
		return new Schematic("t", w, h, l, new BlockState[] {AIR, STONE}, cells, 0, Map.of());
	}

	private static Placement at(Schematic s, BlockPos origin, Rotation r, Mirror m) {
		return new Placement(origin, r, m, s.width(), s.height(), s.length());
	}

	private static DiffIndex built(Schematic s, Placement p, DiffIndex.WorldView w) {
		DiffIndex d = new DiffIndex(s, p);
		d.startBuild();
		assertTrue(d.buildStep(w, Integer.MAX_VALUE));
		return d;
	}

	@Test
	void totalsAfterFullBuild() {
		int[] cells = new int[4 * 3 * 5];
		Arrays.fill(cells, 1);
		cells[0] = 0; // one air cell
		Schematic s = new Schematic("t", 4, 3, 5, new BlockState[] {AIR, STONE}, cells, 0, Map.of());
		Placement p = at(s, new BlockPos(10, 64, 10), Rotation.NONE, Mirror.NONE);
		FakeWorld w = new FakeWorld();
		w.blocks.put(new BlockPos(11, 64, 10), STONE); // local (1,0,0): correct
		w.blocks.put(new BlockPos(12, 64, 10), Blocks.DIRT.defaultBlockState()); // wrong
		DiffIndex d = built(s, p, w);
		assertTrue(d.built());
		assertEquals(59, d.total());
		assertEquals(1, d.correct());
		assertEquals(1, d.wrong());
		assertEquals(57, d.missing());
	}

	@Test
	void invalidateFlipsMissingToCorrectAndBumpsVersion() {
		Schematic s = stone(2, 2, 2);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), w);
		int v = d.version();
		w.blocks.put(new BlockPos(1, 1, 0), STONE);
		d.invalidate(new BlockPos(1, 1, 0), w);
		assertEquals(1, d.correct());
		assertEquals(7, d.missing());
		assertTrue(d.version() > v);
		v = d.version();
		d.invalidate(new BlockPos(1, 1, 0), w); // unchanged: no bump
		assertEquals(v, d.version());
	}

	@Test
	void outsidePositionIsIgnored() {
		Schematic s = stone(2, 2, 2);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), w);
		int v = d.version();
		w.blocks.put(new BlockPos(5, 0, 0), STONE);
		d.invalidate(new BlockPos(5, 0, 0), w);
		d.invalidate(new BlockPos(0, -1, 0), w);
		assertEquals(v, d.version());
		assertEquals(8, d.missing());
	}

	@Test
	void invalidateBeforeBuiltIsIgnored() {
		Schematic s = stone(2, 2, 2);
		FakeWorld w = new FakeWorld();
		DiffIndex d = new DiffIndex(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		d.invalidate(BlockPos.ZERO, w); // never started
		d.startBuild();
		w.blocks.put(new BlockPos(1, 1, 1), STONE); // cell not yet built
		d.invalidate(new BlockPos(1, 1, 1), w);
		assertEquals(0, d.total());
		assertTrue(d.buildStep(w, 100));
		assertEquals(1, d.correct()); // the build itself saw the block
	}

	@Test
	void invalidateSectionRechecksOnlyThatSection() {
		Schematic s = stone(32, 1, 1);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), w);
		w.blocks.put(new BlockPos(3, 0, 0), STONE);
		w.blocks.put(new BlockPos(20, 0, 0), STONE);
		d.invalidateSection(SectionPos.of(0, 0, 0), w);
		assertEquals(1, d.correct());
		d.invalidateSection(SectionPos.of(1, 0, 0), w);
		assertEquals(2, d.correct());
	}

	@Test
	void budgetedBuildMatchesFullBuild() {
		Schematic s = stone(5, 4, 3);
		FakeWorld w = new FakeWorld();
		w.blocks.put(new BlockPos(2, 1, 1), STONE);
		Placement p = at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE);
		DiffIndex d = new DiffIndex(s, p);
		d.startBuild();
		int steps = 1;
		while (!d.buildStep(w, 7)) {
			steps++;
		}
		DiffIndex full = built(s, p, w);
		assertEquals(9, steps); // ceil(60 / 7)
		assertEquals(full.total(), d.total());
		assertEquals(full.correct(), d.correct());
		assertEquals(full.missing(), d.missing());
	}

	@Test
	void airCostsNoBudgetButCapsOneCallAt32TimesIt() {
		int[] cells = new int[65 * 3 * 7]; // 1365 cells, 32 * 4 looked at per call
		cells[0] = 1;
		cells[700] = 1;
		cells[cells.length - 1] = 1;
		Schematic s = new Schematic("t", 65, 3, 7, new BlockState[] {AIR, STONE}, cells, 0, Map.of());
		FakeWorld w = new FakeWorld();
		w.blocks.put(BlockPos.ZERO, STONE);
		DiffIndex d = new DiffIndex(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		d.startBuild();
		int v = d.version();
		int steps = 1;
		while (!d.buildStep(w, 4)) {
			steps++;
		}
		assertEquals(11, steps); // ceil(1365 / 128)
		assertEquals(v + steps, d.version());
		assertEquals(3, d.total());
		assertEquals(1, d.correct());
		assertEquals(2, d.missing());
	}

	@Test
	void budgetedMixedBuildMatchesFullBuild() {
		int[] cells = new int[20 * 5 * 20];
		for (int i = 0; i < cells.length; i += 3) {
			cells[i] = 1; // 667 non-air cells
		}
		Schematic s = new Schematic("t", 20, 5, 20, new BlockState[] {AIR, STONE}, cells, 0, Map.of());
		FakeWorld w = new FakeWorld();
		w.blocks.put(new BlockPos(0, 0, 0), STONE);
		w.blocks.put(new BlockPos(3, 0, 0), Blocks.DIRT.defaultBlockState());
		Placement p = at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE);
		DiffIndex d = new DiffIndex(s, p);
		d.startBuild();
		int[] compared = {0};
		DiffIndex.WorldView counting = pos -> {
			compared[0]++;
			return w.get(pos);
		};
		int steps = 1;
		while (!d.buildStep(counting, 7)) {
			assertEquals(7 * steps, compared[0]);
			steps++;
		}
		DiffIndex full = built(s, p, w);
		assertEquals(96, steps); // ceil(667 / 7)
		assertEquals(667, d.total());
		assertEquals(full.correct(), d.correct());
		assertEquals(full.wrong(), d.wrong());
		assertEquals(full.missing(), d.missing());
		assertEquals(full.remaining(1), d.remaining(1));
	}

	private static void assertInvariant(DiffIndex d) {
		int sum = 0;
		for (int p = 0; p < d.paletteSize(); p++) {
			sum += d.remaining(p);
		}
		assertEquals(d.missing() + d.wrong(), sum);
		assertEquals(sum == 0, d.layersDone(0, d.height() - 1));
	}

	@Test
	void neededPerPaletteRightAfterConstruction() {
		BlockState dirt = Blocks.DIRT.defaultBlockState();
		Schematic s = new Schematic("t", 5, 1, 1, new BlockState[] {AIR, STONE, dirt}, new int[] {1, 2, 1, 0, 1}, 0, Map.of());
		DiffIndex d = new DiffIndex(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		assertEquals(3, d.paletteSize());
		assertEquals(0, d.needed(0)); // air is never needed
		assertEquals(3, d.needed(1));
		assertEquals(1, d.needed(2));
		assertEquals(STONE, d.paletteState(1));
		for (int p = 0; p < 3; p++) {
			assertEquals(0, d.remaining(p));
		}
		d.startBuild();
		assertEquals(3, d.needed(1)); // startBuild does not touch it
		assertInvariant(d);
	}

	@Test
	void remainingFollowsTheWorld() {
		Schematic s = stone(2, 2, 2);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), w);
		assertEquals(8, d.needed(1));
		assertEquals(8, d.remaining(1));
		assertInvariant(d);

		int v = d.version();
		w.blocks.put(new BlockPos(0, 0, 0), STONE); // correct block: one less to place
		d.invalidate(new BlockPos(0, 0, 0), w);
		assertEquals(7, d.remaining(1));
		assertTrue(d.version() > v);
		assertInvariant(d);

		v = d.version();
		w.blocks.put(new BlockPos(1, 0, 0), Blocks.DIRT.defaultBlockState()); // wrong where air was: still to place
		d.invalidate(new BlockPos(1, 0, 0), w);
		assertEquals(7, d.remaining(1));
		assertEquals(1, d.wrong());
		assertTrue(d.version() > v); // MISSING -> WRONG is a status change
		assertInvariant(d);

		w.blocks.put(new BlockPos(0, 0, 0), AIR); // break the correct block
		d.invalidate(new BlockPos(0, 0, 0), w);
		assertEquals(8, d.remaining(1));
		assertEquals(8, d.needed(1));
		assertInvariant(d);
	}

	@Test
	void remainingStaysInStepWithBudgetedBuildAndSectionInvalidation() {
		Schematic s = stone(32, 1, 1);
		FakeWorld w = new FakeWorld();
		w.blocks.put(new BlockPos(2, 0, 0), STONE);
		w.blocks.put(new BlockPos(20, 0, 0), Blocks.DIRT.defaultBlockState());
		DiffIndex d = new DiffIndex(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		d.startBuild();
		while (!d.buildStep(w, 5)) {
			assertInvariant(d);
		}
		assertInvariant(d);
		assertEquals(31, d.remaining(1));
		w.blocks.put(new BlockPos(3, 0, 0), STONE);
		w.blocks.put(new BlockPos(20, 0, 0), STONE);
		d.invalidateSection(SectionPos.of(0, 0, 0), w);
		assertEquals(30, d.remaining(1));
		assertInvariant(d);
		d.invalidateSection(SectionPos.of(1, 0, 0), w);
		assertEquals(29, d.remaining(1));
		assertInvariant(d);
		d.startBuild(); // a restart zeroes remaining; needed is untouched
		assertEquals(0, d.remaining(1));
		assertEquals(32, d.needed(1));
	}

	@Test
	void layersDoneFollowsEachLayer() {
		Schematic s = stone(2, 3, 2);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.CLOCKWISE_90, Mirror.NONE), w);
		assertFalse(d.layersDone(0, 0));
		for (BlockPos p : BlockPos.betweenClosed(0, 1, 0, 1, 1, 1)) {
			w.blocks.put(p.immutable(), STONE);
			d.invalidate(p, w);
		}
		assertTrue(d.layersDone(1, 1));
		assertFalse(d.layersDone(0, 1));
		w.blocks.remove(new BlockPos(0, 1, 0)); // broken again
		d.invalidate(new BlockPos(0, 1, 0), w);
		assertFalse(d.layersDone(1, 1));
		assertInvariant(d);
	}

	@Test
	void theLineStopsAtTheFirstBlockStillToPlace() {
		Schematic s = stone(3, 3, 1);
		FakeWorld w = new FakeWorld();
		DiffIndex d = built(s, at(s, new BlockPos(10, 64, 10), Rotation.NONE, Mirror.NONE), w);
		Vec3 from = new Vec3(5.5, 65.5, 10.5);
		Vec3 to = new Vec3(20.5, 65.5, 10.5);
		OptionalInt all = OptionalInt.empty();
		assertEquals(new DiffIndex.Target(new BlockPos(10, 65, 10), STONE, Matcher.Status.MISSING), d.firstOnLine(from, to, all, false));

		w.blocks.put(new BlockPos(10, 65, 10), STONE); // built: look past it
		w.blocks.put(new BlockPos(11, 65, 10), Blocks.DIRT.defaultBlockState());
		d.invalidate(new BlockPos(10, 65, 10), w);
		d.invalidate(new BlockPos(11, 65, 10), w);
		assertEquals(new DiffIndex.Target(new BlockPos(11, 65, 10), STONE, Matcher.Status.WRONG), d.firstOnLine(from, to, all, false));

		assertNull(d.firstOnLine(from, new Vec3(9.5, 65.5, 10.5), all, false)); // too short
		assertNull(d.firstOnLine(from, to, OptionalInt.of(0), true)); // layer 1 is shaved off
		assertNull(d.firstOnLine(from, to, OptionalInt.of(2), false)); // only layer 2 shows
		assertNotNull(d.firstOnLine(from, to, OptionalInt.of(2), true));

		// from inside the last cell: that one does not count
		assertNull(d.firstOnLine(new Vec3(12.5, 65.5, 10.5), to, all, false));
	}

	@Test
	void layerFilterUsesSchematicLocalY() {
		Schematic s = stone(2, 3, 2);
		DiffIndex d = built(s, at(s, new BlockPos(0, 70, 0), Rotation.NONE, Mirror.NONE), new FakeWorld());
		List<BlockPos> got = new ArrayList<>();
		d.forEachVisible(new BlockPos(0, 70, 0), 100, OptionalInt.of(1), false, 1000, (pos, t, st) -> got.add(pos));
		assertEquals(4, got.size());
		assertTrue(got.stream().allMatch(p -> p.getY() == 71));
		got.clear();
		d.forEachVisible(new BlockPos(0, 70, 0), 100, OptionalInt.of(1), true, 1000, (pos, t, st) -> got.add(pos));
		assertEquals(8, got.size()); // up to layer 1: layers 0 and 1
		assertTrue(got.stream().allMatch(p -> p.getY() <= 71));
	}

	@Test
	void showOnlyLimitsTheViewToOneItem() {
		BlockState wallTorch = Blocks.WALL_TORCH.defaultBlockState();
		BlockState torch = Blocks.TORCH.defaultBlockState();
		// the palette holds an unused glass entry too
		Schematic s = new Schematic("t", 4, 1, 1, new BlockState[] {AIR, STONE, torch, wallTorch, Blocks.GLASS.defaultBlockState()},
			new int[] {1, 2, 3, 0}, 0, Map.of());
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), new FakeWorld());
		OptionalInt all = OptionalInt.empty();
		List<BlockPos> got = new ArrayList<>();
		int v = d.version();

		d.showOnly(Items.TORCH); // both kinds are placed with the same item
		assertTrue(d.version() > v);
		assertEquals(Items.TORCH, d.only());
		d.forEachVisible(BlockPos.ZERO, 50, all, false, 2, (pos, t, st) -> got.add(pos)); // the cap counts shown cells only
		assertEquals(Set.of(new BlockPos(1, 0, 0), new BlockPos(2, 0, 0)), Set.copyOf(got));
		assertNull(d.targetAt(BlockPos.ZERO, all, false));
		assertNotNull(d.targetAt(new BlockPos(1, 0, 0), all, false));
		assertEquals(3, d.missing());

		v = d.version();
		d.showOnly(Items.TORCH);
		assertEquals(v, d.version());

		for (Item none : new Item[] {Items.DIAMOND_PICKAXE, Items.GLASS, null}) {
			d.showOnly(Items.STONE);
			d.showOnly(none);
			assertNull(d.only());
			assertNotNull(d.targetAt(BlockPos.ZERO, all, false));
			assertNotNull(d.targetAt(new BlockPos(1, 0, 0), all, false));
		}
	}

	@Test
	void emitsOnlyMissingAndWrongNeverCorrect() {
		Schematic s = stone(2, 1, 1);
		FakeWorld w = new FakeWorld();
		w.blocks.put(new BlockPos(0, 0, 0), STONE);
		w.blocks.put(new BlockPos(1, 0, 0), Blocks.DIRT.defaultBlockState());
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), w);
		List<Matcher.Status> got = new ArrayList<>();
		d.forEachVisible(BlockPos.ZERO, 50, OptionalInt.empty(), false, 10, (pos, t, st) -> got.add(st));
		assertEquals(List.of(Matcher.Status.WRONG), got);
	}

	@Test
	void sectionsAreVisitedNearestFirst() {
		Schematic s = stone(64, 1, 64);
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), new FakeWorld());
		BlockPos camera = new BlockPos(50, 0, 50);
		List<Long> centreDist = new ArrayList<>();
		List<BlockPos> first = new ArrayList<>();
		d.forEachVisible(camera, 200, OptionalInt.empty(), false, 100000, (pos, t, st) -> {
			long dx = (pos.getX() >> 4 << 4) + 8 - camera.getX();
			long dz = (pos.getZ() >> 4 << 4) + 8 - camera.getZ();
			centreDist.add(dx * dx + dz * dz);
			if (first.isEmpty()) {
				first.add(pos);
			}
		});
		assertEquals(64 * 64, centreDist.size());
		assertEquals(3, first.get(0).getX() >> 4); // first cell is in the camera's section
		assertEquals(3, first.get(0).getZ() >> 4);
		for (int i = 1; i < centreDist.size(); i++) {
			assertTrue(centreDist.get(i) >= centreDist.get(i - 1), "section order broke at " + i);
		}
	}

	@Test
	void capIsRespected() {
		Schematic s = stone(16, 4, 16);
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), new FakeWorld());
		int[] n = {0};
		d.forEachVisible(BlockPos.ZERO, 100, OptionalInt.empty(), false, 37, (pos, t, st) -> n[0]++);
		assertEquals(37, n[0]);
	}

	@Test
	void radiusLimitsEmission() {
		Schematic s = stone(64, 1, 1);
		DiffIndex d = built(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE), new FakeWorld());
		int[] n = {0};
		d.forEachVisible(BlockPos.ZERO, 10, OptionalInt.empty(), false, 1000, (pos, t, st) -> n[0]++);
		assertEquals(11, n[0]); // x = 0..10
	}

	@Test
	void everyRotationAndMirrorAgreesWithPlacement() {
		// Asymmetric 3x2x5 with a marker cell at (2, 1, 4) among air so a wrong inverse shows up.
		int[] cells = new int[3 * 2 * 5];
		int marker = 2 + 4 * 3 + 1 * 3 * 5;
		cells[marker] = 1;
		cells[0] = 1;
		Schematic s = new Schematic("t", 3, 2, 5, new BlockState[] {AIR, STONE}, cells, 0, Map.of());
		for (Rotation r : Rotation.values()) {
			for (Mirror m : Mirror.values()) {
				Placement p = at(s, new BlockPos(-7, 5, 9), r, m);
				Set<BlockPos> expected = new HashSet<>(Set.of(p.toWorld(2, 1, 4), p.toWorld(0, 0, 0)));
				FakeWorld w = new FakeWorld();
				DiffIndex d = built(s, p, w);
				Set<BlockPos> got = new HashSet<>();
				d.forEachVisible(new BlockPos(-7, 5, 9), 100, OptionalInt.empty(), false, 100, (pos, t, st) -> got.add(pos));
				assertEquals(expected, got, r + " " + m);
				BlockPos target = p.toWorld(2, 1, 4);
				w.blocks.put(target, STONE);
				d.invalidate(target, w);
				assertEquals(1, d.correct(), r + " " + m);
				assertEquals(1, d.missing(), r + " " + m);
			}
		}
	}

	@Test
	void hugeSchematicAllocatesAndBuildsFastEnough() {
		Schematic huge = stone(256, 256, 256);
		DiffIndex big = new DiffIndex(huge, at(huge, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		big.startBuild();
		assertFalse(big.built());
		assertEquals(0, big.total());

		Schematic s = stone(64, 64, 64);
		DiffIndex d = new DiffIndex(s, at(s, BlockPos.ZERO, Rotation.NONE, Mirror.NONE));
		d.startBuild();
		long t0 = System.nanoTime();
		assertTrue(d.buildStep(p -> STONE, Integer.MAX_VALUE));
		long ms = (System.nanoTime() - t0) / 1_000_000;
		assertEquals(64 * 64 * 64, d.correct());
		assertTrue(ms < 1000, "64^3 build took " + ms + " ms");
	}
}
