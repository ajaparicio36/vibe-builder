package dev.vibebuilder.paste;

import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import it.unimi.dsi.fastutil.ints.Int2ObjectOpenHashMap;
import it.unimi.dsi.fastutil.ints.IntArrayList;
import java.util.ArrayList;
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
	/** The old 256^3 maximum: how far {@link #wouldChange} looks before it just says yes. */
	private static final int MAX_CHANGE_SCAN = 1 << 24;

	/**
	 * The changed cells as they were before the paste touched them, oldest first. Compact because a city changes
	 * millions: a schematic cell index and a state each, block entity data only where there was some.
	 */
	public static final class Saved {
		private final Placement placement;
		private final IntArrayList cells = new IntArrayList();
		private final ArrayList<BlockState> states = new ArrayList<>();
		private final Int2ObjectOpenHashMap<Object> blockEntities = new Int2ObjectOpenHashMap<>();

		private Saved(Placement placement) {
			this.placement = placement;
		}

		private void add(int cell, BlockState state, @Nullable Object blockEntity) {
			if (blockEntity != null) {
				blockEntities.put(cell, blockEntity);
			}
			cells.add(cell);
			states.add(state);
		}

		public int size() {
			// states is added last, so an add that ran out of memory half way is not counted
			return states.size();
		}
	}

	private final String name;
	private final String dimension;
	private final BoundingBox box;
	private final boolean undo;
	private final Saved saved;
	// paste only
	private final @Nullable Schematic schematic;
	private final BlockState @Nullable [] targets;
	// paste: next cell index to look at; undo: saved entries still to restore
	private int cursor;

	private PasteJob(String name, String dimension, BoundingBox box, boolean undo, Saved saved,
		@Nullable Schematic schematic, BlockState @Nullable [] targets, int cursor) {
		this.name = name;
		this.dimension = dimension;
		this.box = box;
		this.undo = undo;
		this.saved = saved;
		this.schematic = schematic;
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
		return new PasteJob(schematic.name(), dimension, placement.worldBox(), false, new Saved(placement),
			schematic, targets, 0);
	}

	/** Restores {@code saved} (oldest first, as recorded) in reverse. */
	public static PasteJob undo(String name, String dimension, Saved saved) {
		return new PasteJob(name, dimension, saved.placement.worldBox(), true, saved, null, null, saved.size());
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

	/** Cells snapshotted and set so far (paste), or the cells to restore (undo). */
	public Saved saved() {
		return saved;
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
	 * Changes (paste) or restores (undo) up to {@code budget} cells; a paste also looks at no more than
	 * {@code 16 * budget}, so long stretches that already match stay cheap. Stops, without advancing past it, at a cell
	 * in an unloaded chunk.
	 *
	 * @return true when the job is finished
	 */
	public boolean step(BlockSink sink, int budget) {
		return undo ? stepUndo(sink, budget) : stepPaste(sink, budget);
	}

	/**
	 * True when a cell of the paste differs from what the sink holds now, or when the first {@link #MAX_CHANGE_SCAN}
	 * all match and more remain: scanning a whole city in one tick would freeze the server.
	 */
	public boolean wouldChange(BlockSink sink) {
		int scan = Math.min(total(), MAX_CHANGE_SCAN);
		for (int i = 0; i < scan; i++) {
			if (sink.get(posAt(i)) != targetAt(i)) {
				return true;
			}
		}
		return scan < total();
	}

	private boolean stepPaste(BlockSink sink, int budget) {
		int total = total();
		long looks = 16L * budget;
		for (int sets = 0; sets < budget && looks > 0 && cursor < total; looks--) {
			BlockPos pos = posAt(cursor);
			if (!sink.isLoaded(pos)) {
				return false;
			}
			BlockState target = targetAt(cursor);
			BlockState before = sink.get(pos);
			if (before != target) {
				// snapshot immediately before the set, so a block entity edited since the job started is what we save
				saved.add(cursor, before, sink.saveBlockEntity(pos));
				sink.set(pos, target);
				sets++;
			}
			cursor++;
		}
		return cursor == total;
	}

	private boolean stepUndo(BlockSink sink, int budget) {
		for (int n = 0; n < budget && cursor > 0; n++) {
			int cell = saved.cells.getInt(cursor - 1);
			BlockPos pos = posOf(saved.placement, cell);
			if (!sink.isLoaded(pos)) {
				return false;
			}
			BlockState state = saved.states.get(cursor - 1);
			if (sink.get(pos) != state) {
				sink.set(pos, state);
			}
			// regardless of the state check: set() clears a block entity, and an equal state may carry other data
			sink.restoreBlockEntity(pos, saved.blockEntities.get(cell));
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
		return posOf(saved.placement, i);
	}

	/** World position of schematic cell {@code i}; the placement has the schematic's size. */
	private static BlockPos posOf(Placement p, int i) {
		int rest = i / p.width();
		return p.toWorld(i % p.width(), rest / p.length(), rest % p.length());
	}

	private BlockState targetAt(int i) {
		return Objects.requireNonNull(targets)[schematic().cells()[i]];
	}
}
