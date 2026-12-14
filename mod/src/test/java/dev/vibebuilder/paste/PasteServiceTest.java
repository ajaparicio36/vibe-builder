package dev.vibebuilder.paste;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Predicate;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import org.jspecify.annotations.Nullable;
import org.junit.jupiter.api.Test;

class PasteServiceTest {
	static {
		// before the BlockState constants below, which need the registries (a @BeforeAll would run too late)
		SharedConstants.tryDetectVersion();
		Bootstrap.bootStrap();
	}

	private static final BlockState STONE = Blocks.STONE.defaultBlockState();
	private static final BlockState DIRT = Blocks.DIRT.defaultBlockState();
	private static final BlockState CHEST = Blocks.CHEST.defaultBlockState();
	private static final BlockState AIR = Blocks.AIR.defaultBlockState();
	private static final UUID PLAYER = UUID.randomUUID();

	private record Be(String tag) {}

	/** Map-backed world; like the real adapter, set() drops the block entity at that cell. */
	private static final class FakeSink implements BlockSink {
		final String dim;
		final Map<BlockPos, BlockState> states = new HashMap<>();
		final Map<BlockPos, Object> blockEntities = new HashMap<>();
		final List<String> log = new ArrayList<>();
		Predicate<BlockPos> loaded = p -> true;
		int minY = -64;
		int maxYExclusive = 320;

		FakeSink(String dim) {
			this.dim = dim;
		}

		@Override public String dimension() { return dim; }
		@Override public BlockState get(BlockPos p) { return states.getOrDefault(p, AIR); }

		@Override public void set(BlockPos p, BlockState s) {
			log.add("set " + p.toShortString());
			states.put(p, s);
			blockEntities.remove(p);
		}

		@Override public @Nullable Object saveBlockEntity(BlockPos p) {
			log.add("save " + p.toShortString());
			return blockEntities.get(p);
		}

		@Override public void restoreBlockEntity(BlockPos p, @Nullable Object saved) {
			if (saved == null) {
				blockEntities.remove(p);
			} else {
				blockEntities.put(p, saved);
			}
		}

		@Override public boolean isLoaded(BlockPos p) { return loaded.test(p); }
		@Override public int minY() { return minY; }
		@Override public int maxYExclusive() { return maxYExclusive; }
	}

	private static Schematic solid(int w, int h, int l, BlockState state) {
		return new Schematic("test", w, h, l, new BlockState[] {state}, new int[w * h * l], 0, Map.of());
	}

	private static Placement at(Schematic s, BlockPos origin) {
		return new Placement(origin, Rotation.NONE, Mirror.NONE, s.width(), s.height(), s.length());
	}

	private static PasteService.Request req(Schematic s, BlockPos origin) {
		return new PasteService.Request(PLAYER, s, at(s, origin), true, true);
	}

	private static Function<String, @Nullable BlockSink> only(BlockSink sink) {
		return dim -> dim.equals(sink.dimension()) ? sink : null;
	}

	private static int tickUntilDone(PasteService svc, BlockSink sink) {
		int ticks = 0;
		while (svc.progress() != null) {
			svc.tick(only(sink));
			ticks++;
			assertTrue(ticks < 1000);
		}
		return ticks;
	}

	@Test
	void hundredByHundredNeedsThreeTicks() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		Schematic s = solid(100, 1, 100, STONE);
		assertTrue(svc.start(req(s, new BlockPos(0, 64, 0)), sink).ok());

		svc.tick(only(sink));
		assertNotNull(svc.progress());
		assertEquals(40, svc.progress().percent());
		svc.tick(only(sink));
		assertEquals(81, svc.progress().percent());
		svc.tick(only(sink));
		assertNull(svc.progress());

		PasteService.Completion c = svc.takeCompletion();
		assertNotNull(c);
		assertEquals("vibebuilder.paste.done", c.key());
		assertEquals(10000, c.args()[1]);
		assertNull(svc.takeCompletion());
		assertEquals(STONE, sink.get(new BlockPos(99, 64, 99)));
	}

	@Test
	void snapshotComesRightBeforeEachSet() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(3, 1, 1, STONE), new BlockPos(0, 64, 0)), sink).ok());
		tickUntilDone(svc, sink);
		assertEquals(List.of(
			"save 0, 64, 0", "set 0, 64, 0",
			"save 1, 64, 0", "set 1, 64, 0",
			"save 2, 64, 0", "set 2, 64, 0"), sink.log);
	}

	@Test
	void undoRestoresStatesAndBlockEntitiesEvenIfChangedMidPaste() {
		FakeSink sink = new FakeSink("overworld");
		BlockPos early = new BlockPos(1, 64, 0);
		BlockPos late = new BlockPos(0, 64, 50); // cell index 5000: after the first 4096-cell batch
		sink.states.put(early, CHEST);
		sink.blockEntities.put(early, new Be("early"));
		sink.states.put(late, CHEST);
		sink.blockEntities.put(late, new Be("before"));
		Map<BlockPos, BlockState> originalStates = new HashMap<>(sink.states);

		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(100, 1, 100, STONE), new BlockPos(0, 64, 0)), sink).ok());
		svc.tick(only(sink));
		assertEquals(STONE, sink.get(early));
		sink.blockEntities.put(late, new Be("edited while pasting"));
		tickUntilDone(svc, sink);
		assertEquals("vibebuilder.paste.done", drain(svc).key());

		assertTrue(svc.undo(PLAYER, only(sink)).ok());
		tickUntilDone(svc, sink);

		sink.states.forEach((pos, state) -> assertEquals(originalStates.getOrDefault(pos, AIR), state, pos.toString()));
		assertEquals(new Be("early"), sink.blockEntities.get(early));
		assertEquals(new Be("edited while pasting"), sink.blockEntities.get(late));
		assertEquals(2, sink.blockEntities.size());
		assertEquals("vibebuilder.paste.undone", drain(svc).key());
		// the snapshot is dropped by a finished undo
		assertEquals("vibebuilder.paste.nothing_to_undo", svc.undo(PLAYER, only(sink)).key());
	}

	@Test
	void cellAlreadyEqualToTargetKeepsItsBlockEntityAndIsNotCounted() {
		FakeSink sink = new FakeSink("overworld");
		BlockPos kept = new BlockPos(0, 64, 0);
		sink.states.put(kept, CHEST);
		sink.blockEntities.put(kept, new Be("keep"));
		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(2, 1, 1, CHEST), new BlockPos(0, 64, 0)), sink).ok());
		tickUntilDone(svc, sink);

		assertEquals(1, drain(svc).args()[1]);
		assertEquals(new Be("keep"), sink.blockEntities.get(kept));
		assertFalse(sink.log.contains("save " + kept.toShortString()));
		assertTrue(svc.undo(PLAYER, only(sink)).ok());
		tickUntilDone(svc, sink);
		assertEquals(new Be("keep"), sink.blockEntities.get(kept));
		assertEquals(CHEST, sink.get(kept));
		assertEquals(AIR, sink.get(new BlockPos(1, 64, 0)));
	}

	@Test
	void zeroChangePasteIsAlreadyBuiltAndKeepsTheSnapshot() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		Schematic s = solid(2, 1, 1, STONE);
		BlockPos origin = new BlockPos(0, 64, 0);
		assertEquals("vibebuilder.paste.started", svc.start(req(s, origin), sink).key());
		tickUntilDone(svc, sink);
		drain(svc);

		PasteService.Result again = svc.start(req(s, origin), sink);
		assertFalse(again.ok());
		assertEquals("vibebuilder.paste.already_built", again.key());
		assertNull(svc.progress());

		assertTrue(svc.undo(PLAYER, only(sink)).ok());
		tickUntilDone(svc, sink);
		assertEquals(AIR, sink.get(origin));
	}

	@Test
	void replacingAnOlderSnapshotIsReported() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		BlockPos origin = new BlockPos(0, 64, 0);
		svc.start(req(solid(1, 1, 1, STONE), origin), sink);
		tickUntilDone(svc, sink);
		assertEquals("vibebuilder.paste.started_replacing", svc.start(req(solid(1, 1, 1, DIRT), origin), sink).key());
		tickUntilDone(svc, sink);
		// the newer snapshot wins: undo goes back to the stone, not the air
		assertTrue(svc.undo(PLAYER, only(sink)).ok());
		tickUntilDone(svc, sink);
		assertEquals(STONE, sink.get(origin));
	}

	@Test
	void onlyOneJobAtATime() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(100, 1, 100, STONE), new BlockPos(0, 64, 0)), sink).ok());
		assertEquals("vibebuilder.paste.busy", svc.start(req(solid(1, 1, 1, DIRT), new BlockPos(500, 64, 0)), sink).key());
		assertEquals("vibebuilder.paste.busy", svc.undo(PLAYER, only(sink)).key());
		tickUntilDone(svc, sink);
		assertTrue(svc.start(req(solid(1, 1, 1, DIRT), new BlockPos(500, 64, 0)), sink).ok());
	}

	@Test
	void refusals() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		Schematic s = solid(2, 2, 2, STONE);
		BlockPos origin = new BlockPos(0, 64, 0);

		assertEquals("vibebuilder.paste.not_creative",
			svc.start(new PasteService.Request(PLAYER, s, at(s, origin), false, true), sink).key());
		assertEquals("vibebuilder.paste.no_permission",
			svc.start(new PasteService.Request(PLAYER, s, at(s, origin), true, false), sink).key());

		Schematic wide = solid(257, 1, 1, STONE);
		assertEquals("vibebuilder.paste.too_large", svc.start(req(wide, origin), sink).key());

		assertEquals("vibebuilder.paste.out_of_bounds", svc.start(req(s, new BlockPos(0, 319, 0)), sink).key());
		assertEquals("vibebuilder.paste.out_of_bounds", svc.start(req(s, new BlockPos(0, -65, 0)), sink).key());
		assertTrue(svc.start(req(solid(1, 1, 1, STONE), new BlockPos(0, 319, 0)), sink).ok());
		tickUntilDone(svc, sink);

		sink.loaded = p -> p.getX() < 16;
		assertEquals("vibebuilder.paste.not_loaded", svc.start(req(solid(40, 1, 1, DIRT), origin), sink).key());
		assertNull(svc.progress());
		assertTrue(sink.states.keySet().stream().noneMatch(p -> sink.get(p) == DIRT));
	}

	@Test
	void undoUsesTheStoredDimensionOnly() {
		FakeSink overworld = new FakeSink("overworld");
		FakeSink nether = new FakeSink("nether");
		nether.loaded = p -> false; // must never be asked
		PasteService svc = new PasteService();
		BlockPos origin = new BlockPos(0, 64, 0);
		svc.start(req(solid(2, 1, 1, STONE), origin), overworld);
		tickUntilDone(svc, overworld);

		List<String> asked = new ArrayList<>();
		Function<String, @Nullable BlockSink> both = dim -> {
			asked.add(dim);
			return dim.equals("overworld") ? overworld : nether;
		};
		assertTrue(svc.undo(PLAYER, both).ok());
		while (svc.progress() != null) {
			svc.tick(both);
		}
		assertEquals(AIR, overworld.get(origin));
		assertTrue(nether.log.isEmpty());
		assertEquals(List.of("overworld"), asked.stream().distinct().toList());
	}

	@Test
	void unloadedChunkPausesWithoutAdvancing() {
		FakeSink sink = new FakeSink("overworld");
		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(40, 1, 1, STONE), new BlockPos(0, 64, 0)), sink).ok());
		sink.loaded = p -> p.getX() < 16;
		svc.tick(only(sink));
		svc.tick(only(sink));
		assertEquals(40, svc.progress().percent()); // 16 of 40 cells
		assertEquals(AIR, sink.get(new BlockPos(16, 64, 0)));
		sink.loaded = p -> true;
		tickUntilDone(svc, sink);
		assertEquals(STONE, sink.get(new BlockPos(39, 64, 0)));
		assertEquals(40, (int) drain(svc).args()[1]);
	}

	@Test
	void abortAllRollsBackAPartialPaste() {
		FakeSink sink = new FakeSink("overworld");
		BlockPos early = new BlockPos(2, 64, 0);
		sink.states.put(early, CHEST);
		sink.blockEntities.put(early, new Be("early"));
		PasteService svc = new PasteService();
		assertTrue(svc.start(req(solid(100, 1, 100, STONE), new BlockPos(0, 64, 0)), sink).ok());
		svc.tick(only(sink));
		assertEquals(STONE, sink.get(early));

		svc.abortAll(only(sink));
		assertNull(svc.progress());
		assertNull(svc.takeCompletion());
		assertEquals(CHEST, sink.get(early));
		assertEquals(new Be("early"), sink.blockEntities.get(early));
		assertTrue(sink.states.entrySet().stream().allMatch(e -> e.getKey().equals(early) || e.getValue().isAir()));
		assertEquals("vibebuilder.paste.nothing_to_undo", svc.undo(PLAYER, only(sink)).key());
		assertTrue(svc.start(req(solid(1, 1, 1, DIRT), new BlockPos(500, 64, 0)), sink).ok());
	}

	@Test
	void anAbortedJobIsUndoableFromItsRecordedCells() {
		FakeSink sink = new FakeSink("overworld");
		Schematic s = solid(10, 1, 1, STONE);
		PasteJob job = PasteJob.paste(s, at(s, new BlockPos(0, 64, 0)), "overworld");
		assertFalse(job.step(sink, 4));
		assertEquals(4, job.changed());
		PasteJob undo = PasteJob.undo("test", "overworld", job.box(), job.saved());
		assertTrue(undo.step(sink, 4096));
		assertTrue(sink.states.values().stream().allMatch(BlockState::isAir));
		assertSame(AIR, sink.get(new BlockPos(0, 64, 0)));
	}

	private static PasteService.Completion drain(PasteService svc) {
		PasteService.Completion c = svc.takeCompletion();
		assertNotNull(c);
		return c;
	}
}
