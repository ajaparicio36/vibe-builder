package dev.vibebuilder.paste;

import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import org.jspecify.annotations.Nullable;

/**
 * One batched run over a {@link BlockSink}: a paste (schematic cells in index order, each cell snapshotted right
 * before it is set) or an undo (saved cells restored newest first). Server thread only.
 */
public final class PasteJob {
	/** A cell as it was before the paste touched it. */
	public record Saved(BlockPos pos, BlockState state, @Nullable Object blockEntity) {}

	private final String name;
	private final String dimension;
	private final BoundingBox box;
	private final boolean undo;
	private final List<Saved> saved;
	// paste only
	private final @Nullable Schematic schematic;
	private final @Nullable Placement placement;
	private final BlockState @Nullable [] targets;
	// paste: next cell index to look at; undo: saved entries still to restore
	private int cursor;

	private PasteJob(String name, String dimension, BoundingBox box, boolean undo, List<Saved> saved,
		@Nullable Schematic schematic, @Nullable Placement placement, BlockState @Nullable [] targets, int cursor) {
		this.name = name;
		this.dimension = dimension;
		this.box = box;
		this.undo = undo;
		this.saved = saved;
		this.schematic = schematic;
		this.placement = placement;
		this.targets = targets;
		this.cursor = cursor;
	}

	public static PasteJob paste(Schematic schematic, Placement placement, String dimension) {
		if (placement.width() != schematic.width() || placement.height() != schematic.height()
			|| placement.length() != schematic.length()) {
			throw new IllegalArgumentException("placement does not match the schematic size");
		}
		BlockState[] targets = new BlockState[schematic.palette().length];
		for (int i = 0; i < targets.length; i++) {
			targets[i] = placement.transform(schematic.palette()[i]);
		}
		return new PasteJob(schematic.name(), dimension, placement.worldBox(), false, new ArrayList<>(),
			schematic, placement, targets, 0);
	}

	/** Restores {@code saved} (oldest first, as recorded) in reverse. */
	public static PasteJob undo(String name, String dimension, BoundingBox box, List<Saved> saved) {
		List<Saved> copy = List.copyOf(saved);
		return new PasteJob(name, dimension, box, true, copy, null, null, null, copy.size());
	}

	public String name() {
		return name;
	}

	public String dimension() {
		return dimension;
	}

	public BoundingBox box() {
		return box;
	}

	public boolean isUndo() {
		return undo;
	}

	/** Cells snapshotted and set so far (paste), or the entries to restore (undo), oldest first. */
	public List<Saved> saved() {
		return Collections.unmodifiableList(saved);
	}

	/** Cells changed so far (paste) or to restore in total (undo). */
	public int changed() {
		return saved.size();
	}

	public boolean isDone() {
		return undo ? cursor == 0 : cursor == total();
	}

	public int percent() {
		long total = total();
		long done = undo ? saved.size() - cursor : cursor;
		return total == 0 ? 100 : (int) (done * 100 / total);
	}

	/**
	 * Handles up to {@code budget} cells. Stops, without advancing past it, at a cell in an unloaded chunk.
	 *
	 * @return true when the job is finished
	 */
	public boolean step(BlockSink sink, int budget) {
		return undo ? stepUndo(sink, budget) : stepPaste(sink, budget);
	}

	/** True when at least one cell of the paste differs from what the sink holds now. */
	public boolean wouldChange(BlockSink sink) {
		for (int i = 0; i < total(); i++) {
			if (sink.get(posAt(i)) != targetAt(i)) {
				return true;
			}
		}
		return false;
	}

	private boolean stepPaste(BlockSink sink, int budget) {
		int total = total();
		for (int n = 0; n < budget && cursor < total; n++) {
			BlockPos pos = posAt(cursor);
			if (!sink.isLoaded(pos)) {
				return false;
			}
			BlockState target = targetAt(cursor);
			BlockState before = sink.get(pos);
			if (before != target) {
				// snapshot immediately before the set, so a block entity edited since the job started is what we save
				saved.add(new Saved(pos, before, sink.saveBlockEntity(pos)));
				sink.set(pos, target);
			}
			cursor++;
		}
		return cursor == total;
	}

	private boolean stepUndo(BlockSink sink, int budget) {
		for (int n = 0; n < budget && cursor > 0; n++) {
			Saved s = saved.get(cursor - 1);
			if (!sink.isLoaded(s.pos())) {
				return false;
			}
			if (sink.get(s.pos()) != s.state()) {
				sink.set(s.pos(), s.state());
			}
			// regardless of the state check: set() clears a block entity, and an equal state may carry other data
			sink.restoreBlockEntity(s.pos(), s.blockEntity());
			cursor--;
		}
		return cursor == 0;
	}

	private int total() {
		return undo ? saved.size() : schematic().cells().length;
	}

	private Schematic schematic() {
		return Objects.requireNonNull(schematic);
	}

	private BlockPos posAt(int i) {
		Schematic s = schematic();
		int x = i % s.width();
		int rest = i / s.width();
		return Objects.requireNonNull(placement).toWorld(x, rest / s.length(), rest % s.length());
	}

	private BlockState targetAt(int i) {
		return Objects.requireNonNull(targets)[schematic().cells()[i]];
	}
}
