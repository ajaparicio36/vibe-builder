package dev.vibebuilder.paste;

import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.util.ArrayDeque;
import java.util.HashMap;
import java.util.Map;
import java.util.Queue;
import java.util.UUID;
import java.util.function.Function;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import org.jspecify.annotations.Nullable;

/**
 * Creative paste and one-level undo, a batch per tick. Single-threaded: call everything from the server thread.
 * All user-facing text is a {@code vibebuilder.paste.*} translation key plus args (see the key list on
 * {@link #start}, {@link #undo} and {@link #takeCompletion}).
 */
public final class PasteService {
	public static final int MAX_SIDE = 512;
	/** Changed cells per tick; see {@link PasteJob#step}. */
	public static final int CELLS_PER_TICK = 4096;

	public record Request(UUID player, Schematic schematic, Placement placement, boolean creative, boolean permitted) {}

	/** {@code ok} means a job started; otherwise {@code key} says why not. */
	public record Result(boolean ok, String key, Object[] args) {}

	/** A job ended; the adapter tells {@code player}. */
	public record Completion(UUID player, String key, Object[] args) {}

	public record Progress(UUID player, String name, boolean undo, int percent) {}

	private record Snapshot(String name, String dimension, PasteJob.Saved saved) {}

	private final Map<UUID, Snapshot> snapshots = new HashMap<>();
	private final Queue<Completion> completions = new ArrayDeque<>();
	private @Nullable PasteJob running;
	private @Nullable UUID runningPlayer;

	/**
	 * Checks in order, refusing with: {@code not_creative}, {@code no_permission}, {@code busy}, {@code too_large}
	 * (w, h, l), {@code out_of_bounds} (minY, maxY), {@code not_loaded}, {@code already_built} (name).
	 * Starts with {@code started} (name) or {@code started_replacing} (name) when an older undo is replaced.
	 */
	public Result start(Request r, BlockSink sink) {
		Schematic s = r.schematic();
		if (!r.creative()) {
			return refuse("not_creative");
		}
		if (!r.permitted()) {
			return refuse("no_permission");
		}
		if (running != null) {
			return refuse("busy");
		}
		if (s.width() > MAX_SIDE || s.height() > MAX_SIDE || s.length() > MAX_SIDE) {
			return refuse("too_large", s.width(), s.height(), s.length());
		}
		PasteJob job = PasteJob.paste(s, r.placement(), sink.dimension());
		BoundingBox box = job.box();
		if (box.minY() < sink.minY() || box.maxY() >= sink.maxYExclusive()) {
			return refuse("out_of_bounds", sink.minY(), sink.maxYExclusive() - 1);
		}
		if (!columnsLoaded(sink, box)) {
			return refuse("not_loaded");
		}
		if (!job.wouldChange(sink)) {
			return refuse("already_built", s.name());
		}
		boolean replacing = snapshots.containsKey(r.player());
		running = job;
		runningPlayer = r.player();
		return new Result(true, key(replacing ? "started_replacing" : "started"), new Object[] {s.name()});
	}

	/**
	 * Refuses with {@code busy}, {@code nothing_to_undo}, {@code no_dimension}, {@code not_loaded}; starts with
	 * {@code undo_started} (name, changed cells). Only the stored dimension key and saved cells are used.
	 */
	public Result undo(UUID player, Function<String, @Nullable BlockSink> sinkForDimension) {
		if (running != null) {
			return refuse("busy");
		}
		Snapshot snap = snapshots.get(player);
		if (snap == null) {
			return refuse("nothing_to_undo");
		}
		BlockSink sink = sinkForDimension.apply(snap.dimension());
		if (sink == null) {
			return refuse("no_dimension", snap.dimension());
		}
		PasteJob job = PasteJob.undo(snap.name(), snap.dimension(), snap.saved());
		if (!columnsLoaded(sink, job.box())) {
			return refuse("not_loaded");
		}
		running = job;
		runningPlayer = player;
		return new Result(true, key("undo_started"), new Object[] {snap.name(), snap.saved().size()});
	}

	/** Runs one batch of the current job. A finished job queues a {@link Completion}. */
	public void tick(Function<String, @Nullable BlockSink> sinkForDimension) {
		advance(sinkForDimension, CELLS_PER_TICK);
	}

	/**
	 * The next finished-job message, or null: {@code done} (name, cells changed), {@code nothing_changed} (name; the
	 * world already matched, the old undo is kept) or {@code undone} (name, cells restored).
	 */
	public @Nullable Completion takeCompletion() {
		return completions.poll();
	}

	/**
	 * Stops the running job now: a paste is rolled back synchronously, an undo is finished, so the world is never
	 * left half pasted. A cell in an unloaded chunk cannot be restored and stays as it is.
	 */
	public void abortAll(Function<String, @Nullable BlockSink> sinkForDimension) {
		PasteJob job = running;
		UUID player = runningPlayer;
		if (job != null && player != null) {
			BlockSink sink = sinkForDimension.apply(job.dimension());
			if (sink != null) {
				(job.isUndo() ? job : PasteJob.undo(job.name(), job.dimension(), job.saved()))
					.step(sink, Integer.MAX_VALUE);
			}
		}
		running = null;
		runningPlayer = null;
		completions.clear();
		snapshots.clear();
	}

	public @Nullable Progress progress() {
		PasteJob job = running;
		UUID player = runningPlayer;
		return job == null || player == null ? null : new Progress(player, job.name(), job.isUndo(), job.percent());
	}

	private void advance(Function<String, @Nullable BlockSink> sinkForDimension, int budget) {
		PasteJob job = running;
		UUID player = runningPlayer;
		if (job == null || player == null) {
			return;
		}
		BlockSink sink = sinkForDimension.apply(job.dimension());
		if (sink == null || !job.step(sink, budget)) {
			return;
		}
		running = null;
		runningPlayer = null;
		if (job.isUndo()) {
			snapshots.remove(player);
			completions.add(new Completion(player, key("undone"), new Object[] {job.name(), job.changed()}));
		} else if (job.changed() == 0) {
			completions.add(new Completion(player, key("nothing_changed"), new Object[] {job.name()}));
		} else {
			snapshots.put(player, new Snapshot(job.name(), job.dimension(), job.saved()));
			completions.add(new Completion(player, key("done"), new Object[] {job.name(), job.changed()}));
		}
	}

	private static boolean columnsLoaded(BlockSink sink, BoundingBox box) {
		for (int cx = box.minX() >> 4; cx <= box.maxX() >> 4; cx++) {
			for (int cz = box.minZ() >> 4; cz <= box.maxZ() >> 4; cz++) {
				if (!sink.isLoaded(new BlockPos(cx << 4, box.minY(), cz << 4))) {
					return false;
				}
			}
		}
		return true;
	}

	private static String key(String name) {
		return "vibebuilder.paste." + name;
	}

	private static Result refuse(String name, Object... args) {
		return new Result(false, key(name), args);
	}
}
