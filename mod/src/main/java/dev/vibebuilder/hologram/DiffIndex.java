package dev.vibebuilder.hologram;

import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.materials.MaterialCounter;
import java.util.Arrays;
import java.util.OptionalInt;
import net.minecraft.core.BlockPos;
import net.minecraft.core.SectionPos;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.state.BlockState;
import org.jspecify.annotations.Nullable;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.level.BlockGetter;
import net.minecraft.world.level.levelgen.structure.BoundingBox;

/**
 * Per-cell match status of a placed schematic against the world. One byte per schematic-local cell
 * ({@code x + z*W + y*W*L}): 0 = not built yet, otherwise {@code Matcher.Status.ordinal() + 1}. Client-thread only.
 */
public final class DiffIndex {
	public interface WorldView {
		BlockState get(BlockPos p);
	}

	public interface VisibleSink {
		/** @param target the schematic state, already transformed by the placement */
		void accept(BlockPos world, BlockState target, Matcher.Status status);
	}

	private static final Matcher.Status[] STATUSES = Matcher.Status.values();

	private final Schematic schematic;
	private final Placement placement;
	private final BlockState[] transformed;
	private final int cellCount;
	/** Non-IGNORED cells per schematic palette index; fixed at construction. */
	private final int[] neededByPalette;
	/**
	 * MISSING + WRONG cells per palette index, so sum == {@code missing + wrong}.
	 * shortcut: a partially placed count-like cell (candles 1 of 3, one slab where a double is wanted) still counts
	 * its full cost; split per-cell progress if the materials screen needs it.
	 */
	private final int[] remainingByPalette;
	/** MISSING + WRONG cells per schematic-local y. */
	private final int[] remainingByLayer;
	private byte[] status;
	private int cursor;
	private boolean built;
	private int missing;
	private int wrong;
	private int correct;
	private int version;
	private @Nullable Item asked;
	private @Nullable Item only;
	/** Per palette entry, whether it shows; null shows all. */
	private boolean @Nullable [] shown;

	public DiffIndex(Schematic s, Placement p) {
		this.schematic = s;
		this.placement = p;
		this.transformed = new BlockState[s.palette().length];
		for (int i = 0; i < transformed.length; i++) {
			transformed[i] = p.transform(s.palette()[i]);
		}
		this.cellCount = s.cells().length;
		this.neededByPalette = new int[transformed.length];
		this.remainingByPalette = new int[transformed.length];
		this.remainingByLayer = new int[s.height()];
		for (int c : s.cells()) {
			neededByPalette[c]++;
		}
		for (int i = 0; i < transformed.length; i++) {
			if (transformed[i].isAir()) {
				neededByPalette[i] = 0;
			}
		}
	}

	/** Allocates the status array (not done at construction) and resets all counters. */
	public void startBuild() {
		status = new byte[cellCount];
		cursor = 0;
		built = false;
		missing = 0;
		wrong = 0;
		correct = 0;
		Arrays.fill(remainingByPalette, 0);
		Arrays.fill(remainingByLayer, 0);
		version++;
	}

	/**
	 * Builds cells in index order, comparing up to {@code budget} non-air cells with the world. Air cells are free, but one
	 * call looks at no more than {@code 32 * budget} cells. True when every cell is built.
	 */
	public boolean buildStep(WorldView w, int budget) {
		if (status == null) {
			return false;
		}
		int end = (int) Math.min(cursor + 32L * budget, cellCount);
		int wl = placement.length() * placement.width();
		int width = placement.width();
		int[] cells = schematic.cells();
		int compared = 0;
		int i = cursor;
		for (; i < end; i++) {
			BlockState target = transformed[cells[i]];
			if (target.isAir()) {
				set(i, Matcher.Status.IGNORED);
			} else if (compared < budget) {
				compared++;
				set(i, Matcher.match(target, w.get(placement.toWorld(i % width, i / wl, i % wl / width))));
			} else {
				break;
			}
		}
		if (i > cursor) {
			version++;
		}
		cursor = i;
		built = cursor >= cellCount;
		return built;
	}

	public boolean built() {
		return built;
	}

	/** O(1): re-matches the one cell at {@code world}; ignored outside the box or before that cell is built. */
	public void invalidate(BlockPos world, WorldView w) {
		if (recheck(world.getX(), world.getY(), world.getZ(), w)) {
			version++;
		}
	}

	/** Re-checks only the built cells inside {@code sec} and the placed box. */
	public void invalidateSection(SectionPos sec, WorldView w) {
		BoundingBox box = placement.worldBox();
		int x0 = Math.max(sec.minBlockX(), box.minX());
		int x1 = Math.min(sec.minBlockX() + 15, box.maxX());
		int y0 = Math.max(sec.minBlockY(), box.minY());
		int y1 = Math.min(sec.minBlockY() + 15, box.maxY());
		int z0 = Math.max(sec.minBlockZ(), box.minZ());
		int z1 = Math.min(sec.minBlockZ() + 15, box.maxZ());
		boolean changed = false;
		for (int y = y0; y <= y1; y++) {
			for (int z = z0; z <= z1; z++) {
				for (int x = x0; x <= x1; x++) {
					changed |= recheck(x, y, z, w);
				}
			}
		}
		if (changed) {
			version++;
		}
	}

	public int missing() {
		return missing;
	}

	public int wrong() {
		return wrong;
	}

	public int correct() {
		return correct;
	}

	/** Non-IGNORED cells built so far (all of them once {@link #built()}). */
	public int total() {
		return missing + wrong + correct;
	}

	public int height() {
		return remainingByLayer.length;
	}

	public int paletteSize() {
		return transformed.length;
	}

	/** Non-air cells whose schematic state is palette entry {@code p}. */
	public int needed(int p) {
		return neededByPalette[p];
	}

	/** Built cells of palette entry {@code p} that are still MISSING or WRONG. */
	public int remaining(int p) {
		return remainingByPalette[p];
	}

	/** True when nothing is MISSING or WRONG in layers {@code from} to {@code to} (inclusive); needs {@link #built()}. */
	public boolean layersDone(int from, int to) {
		for (int y = from; y <= to; y++) {
			if (remainingByLayer[y] > 0) {
				return false;
			}
		}
		return true;
	}

	/** The schematic's own palette state (not rotated or mirrored; that never changes the items). */
	public BlockState paletteState(int p) {
		return schematic.palette()[p];
	}

	/**
	 * Only cells placed with {@code item} count as visible from now on. Null, or an item this build has no use for,
	 * brings everything back. Counts and layers are not affected.
	 */
	public void showOnly(@Nullable Item item) {
		if (item == asked) {
			return;
		}
		asked = item;
		boolean[] match = new boolean[transformed.length];
		boolean any = false;
		for (int i = 0; i < match.length; i++) {
			match[i] = neededByPalette[i] > 0 && MaterialCounter.cost(transformed[i]) instanceof MaterialCounter.Cost.Items cost && cost.item() == item;
			any |= match[i];
		}
		Item now = any ? item : null;
		if (now != only) {
			only = now;
			shown = any ? match : null;
			version++;
		}
	}

	/** The item {@link #showOnly} limits the view to; null when everything shows. */
	public @Nullable Item only() {
		return only;
	}

	/** A cell still to place or fix, and the block that belongs there. */
	public record Target(BlockPos pos, BlockState state, Matcher.Status status) {}

	/**
	 * The first MISSING or WRONG cell on the line from {@code from} to {@code to}, among the visible cells. The block
	 * {@code from} is in does not count, or standing inside a build would hide the rest of it.
	 */
	public @Nullable Target firstOnLine(Vec3 from, Vec3 to, OptionalInt layerY, boolean upTo) {
		if (status == null) {
			return null;
		}
		BlockPos start = BlockPos.containing(from);
		return BlockGetter.traverseBlocks(from, to, this, (d, pos) -> pos.equals(start) ? null : d.targetAt(pos, layerY, upTo), d -> null);
	}

	/** The cell at {@code pos} if it is visible and MISSING or WRONG, else null. */
	public @Nullable Target targetAt(BlockPos pos, OptionalInt layerY, boolean upTo) {
		int idx = localIndex(pos.getX(), pos.getY(), pos.getZ());
		if (idx < 0 || status == null || status[idx] == 0) {
			return null;
		}
		if (shown != null && !shown[schematic.cells()[idx]]) {
			return null;
		}
		int y = pos.getY() - placement.origin().getY();
		if (layerY.isPresent() && (upTo ? y > layerY.getAsInt() : y != layerY.getAsInt())) {
			return null;
		}
		Matcher.Status st = STATUSES[status[idx] - 1];
		return st == Matcher.Status.MISSING || st == Matcher.Status.WRONG
			? new Target(pos.immutable(), transformed[schematic.cells()[idx]], st) : null;
	}

	/** Incremented on every status change; renderers cache against it. */
	public int version() {
		return version;
	}

	/**
	 * Emits MISSING and WRONG cells within {@code radius} blocks of {@code camera}, 16^3 sections nearest-first
	 * (by section-centre distance; cells inside a section are in no particular order), at most {@code cap}.
	 * {@code layerY} is a schematic-local y; {@code upTo} adds every layer below it.
	 */
	public void forEachVisible(BlockPos camera, int radius, OptionalInt layerY, boolean upTo, int cap, VisibleSink sink) {
		if (status == null || cap <= 0) {
			return;
		}
		BoundingBox box = placement.worldBox();
		int minY = box.minY();
		int maxY = box.maxY();
		if (layerY.isPresent()) {
			maxY = placement.origin().getY() + layerY.getAsInt();
			minY = upTo ? minY : maxY;
		}
		long r2 = (long) radius * radius;
		int sx0 = SectionPos.blockToSectionCoord(box.minX());
		int sx1 = SectionPos.blockToSectionCoord(box.maxX());
		int sy0 = SectionPos.blockToSectionCoord(minY);
		int sy1 = SectionPos.blockToSectionCoord(maxY);
		int sz0 = SectionPos.blockToSectionCoord(box.minZ());
		int sz1 = SectionPos.blockToSectionCoord(box.maxZ());
		int ny = sy1 - sy0 + 1;
		int nz = sz1 - sz0 + 1;
		int total = (sx1 - sx0 + 1) * ny * nz;
		// key = squared centre distance << 24 | section number; only sections touching the radius are kept
		long[] keys = new long[total];
		int n = 0;
		for (int sx = sx0; sx <= sx1; sx++) {
			for (int sy = sy0; sy <= sy1; sy++) {
				for (int sz = sz0; sz <= sz1; sz++) {
					if (distSq(camera, Math.max(sx << 4, box.minX()), Math.min((sx << 4) + 15, box.maxX()),
						Math.max(sy << 4, minY), Math.min((sy << 4) + 15, maxY),
						Math.max(sz << 4, box.minZ()), Math.min((sz << 4) + 15, box.maxZ())) > r2) {
						continue;
					}
					long dx = (sx << 4) + 8 - camera.getX();
					long dy = (sy << 4) + 8 - camera.getY();
					long dz = (sz << 4) + 8 - camera.getZ();
					long centre = dx * dx + dy * dy + dz * dz;
					keys[n++] = centre << 24 | (long) (((sx - sx0) * ny + (sy - sy0)) * nz + (sz - sz0));
				}
			}
		}
		Arrays.sort(keys, 0, n);
		int[] cells = schematic.cells();
		int emitted = 0;
		for (int k = 0; k < n; k++) {
			int num = (int) (keys[k] & 0xFFFFFF);
			int sz = sz0 + num % nz;
			int sy = sy0 + num / nz % ny;
			int sx = sx0 + num / nz / ny;
			int x0 = Math.max(sx << 4, box.minX());
			int x1 = Math.min((sx << 4) + 15, box.maxX());
			int y0 = Math.max(sy << 4, minY);
			int y1 = Math.min((sy << 4) + 15, maxY);
			int z0 = Math.max(sz << 4, box.minZ());
			int z1 = Math.min((sz << 4) + 15, box.maxZ());
			for (int y = y0; y <= y1; y++) {
				for (int z = z0; z <= z1; z++) {
					for (int x = x0; x <= x1; x++) {
						int idx = localIndex(x, y, z);
						if (idx < 0) {
							continue;
						}
						int st = status[idx] - 1;
						if (st != Matcher.Status.MISSING.ordinal() && st != Matcher.Status.WRONG.ordinal()) {
							continue;
						}
						if (shown != null && !shown[cells[idx]]) {
							continue;
						}
						long dx = x - camera.getX();
						long dy = y - camera.getY();
						long dz = z - camera.getZ();
						if (dx * dx + dy * dy + dz * dz > r2) {
							continue;
						}
						sink.accept(new BlockPos(x, y, z), transformed[cells[idx]], STATUSES[st]);
						if (++emitted >= cap) {
							return;
						}
					}
				}
			}
		}
	}

	private static long distSq(BlockPos c, int x0, int x1, int y0, int y1, int z0, int z1) {
		long dx = Math.max(Math.max(x0 - c.getX(), c.getX() - x1), 0);
		long dy = Math.max(Math.max(y0 - c.getY(), c.getY() - y1), 0);
		long dz = Math.max(Math.max(z0 - c.getZ(), c.getZ() - z1), 0);
		return dx * dx + dy * dy + dz * dz;
	}

	/** Re-matches one built cell; true when its status changed. */
	private boolean recheck(int wx, int wy, int wz, WorldView w) {
		int idx = localIndex(wx, wy, wz);
		if (idx < 0 || status == null || status[idx] == 0) {
			return false;
		}
		BlockState target = transformed[schematic.cells()[idx]];
		if (target.isAir()) {
			return false;
		}
		int old = status[idx];
		set(idx, Matcher.match(target, w.get(new BlockPos(wx, wy, wz))));
		return status[idx] != old;
	}

	private void set(int idx, Matcher.Status st) {
		int old = status[idx] - 1;
		int p = schematic.cells()[idx];
		int y = idx / (placement.width() * placement.length());
		if (old >= 0) {
			count(STATUSES[old], p, y, -1);
		}
		count(st, p, y, 1);
		status[idx] = (byte) (st.ordinal() + 1);
	}

	private void count(Matcher.Status st, int p, int y, int d) {
		switch (st) {
			case MISSING -> {
				missing += d;
				remainingByPalette[p] += d;
				remainingByLayer[y] += d;
			}
			case WRONG -> {
				wrong += d;
				remainingByPalette[p] += d;
				remainingByLayer[y] += d;
			}
			case CORRECT -> correct += d;
			case IGNORED -> { }
		}
	}

	/** Allocation-free {@link Placement#toLocal} flattened to the cell index, or -1 outside the box. */
	private int localIndex(int wx, int wy, int wz) {
		int w = placement.width();
		int l = placement.length();
		int dx = wx - placement.origin().getX();
		int dy = wy - placement.origin().getY();
		int dz = wz - placement.origin().getZ();
		int mx;
		int mz;
		switch (placement.rotation()) {
			case NONE -> { mx = dx; mz = dz; }
			case CLOCKWISE_90 -> { mx = dz; mz = l - 1 - dx; }
			case CLOCKWISE_180 -> { mx = w - 1 - dx; mz = l - 1 - dz; }
			default -> { mx = w - 1 - dz; mz = dx; }
		}
		if (mx < 0 || mx >= w || mz < 0 || mz >= l || dy < 0 || dy >= placement.height()) {
			return -1;
		}
		int x = placement.mirror() == Mirror.FRONT_BACK ? w - 1 - mx : mx;
		int z = placement.mirror() == Mirror.LEFT_RIGHT ? l - 1 - mz : mz;
		return x + z * w + dy * w * l;
	}
}
