package dev.vibebuilder.hologram;

import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.OptionalInt;
import net.minecraft.world.phys.Vec3;
import org.jspecify.annotations.Nullable;

/**
 * The one shared hologram state. CLIENT THREAD ONLY: no synchronisation; every client class (renderer, keys,
 * screens, mixin) reads and writes only through here.
 */
public final class HologramState {
	public enum Mode { NONE, PLACING, LOCKED }

	/** One second without moving before the blocks show while PLACING. */
	static final int PREVIEW_TICKS = 20;

	private static @Nullable DiffIndex index;
	private static @Nullable Schematic schematic;
	private static @Nullable Path file;
	private static @Nullable Placement placement;
	private static Mode mode = Mode.NONE;
	private static boolean reveal;
	private static OptionalInt layer = OptionalInt.empty();
	private static boolean upTo;
	private static @Nullable Vec3 lastPlayerPos;
	private static int stillTicks;

	private HologramState() {}

	/** Non-null while LOCKED, and while PLACING once the preview shows. */
	public static @Nullable DiffIndex index() {
		return index;
	}

	public static @Nullable Schematic schematic() {
		return schematic;
	}

	public static @Nullable Path file() {
		return file;
	}

	/** Null while nothing is active. */
	public static @Nullable Placement placement() {
		return placement;
	}

	public static Mode mode() {
		return mode;
	}

	public static boolean reveal() {
		return reveal;
	}

	/** Schematic-local y of the visible layer (the top one if {@link #upTo()}), or empty for all layers. */
	public static OptionalInt layer() {
		return layer;
	}

	/** True when the layers below {@link #layer()} show too. */
	public static boolean upTo() {
		return upTo;
	}

	public static void activate(Path f, Schematic s, Placement p, Mode m) {
		file = f;
		schematic = s;
		placement = p;
		mode = m;
		reveal = false;
		setLayer(OptionalInt.empty(), false);
		rebuildIndex();
	}

	public static void setPlacement(Placement p) {
		placement = p;
		rebuildIndex();
	}

	/** LOCKED starts a build; any other mode drops the index (only the box is drawn until the preview shows). */
	public static void setMode(Mode m) {
		mode = m;
		rebuildIndex();
	}

	public static void setReveal(boolean on) {
		reveal = on;
	}

	/** Clamped to [0, height - 1]; empty shows every layer. */
	public static void setLayer(OptionalInt y, boolean withLayersBelow) {
		Schematic s = schematic;
		upTo = withLayersBelow;
		layer = y.isPresent() && s != null ? OptionalInt.of(Math.max(0, Math.min(s.height() - 1, y.getAsInt()))) : OptionalInt.empty();
	}

	/** Moves the top visible layer by {@code delta}, with everything below it visible; at the top all layers show. */
	public static void shaveLayers(int delta) {
		Schematic s = schematic;
		if (s == null) {
			return;
		}
		int top = s.height() - 1;
		int y = layer.orElse(top) + delta;
		setLayer(y >= top ? OptionalInt.empty() : OptionalInt.of(y), true);
	}

	/** Call every tick: while PLACING, the blocks show once neither the player nor the hologram moved for a second. */
	public static void tickPreview(Vec3 playerPos) {
		if (mode != Mode.PLACING) {
			return;
		}
		if (!playerPos.equals(lastPlayerPos)) {
			lastPlayerPos = playerPos;
			stillTicks = 0;
			index = null;
		} else if (++stillTicks == PREVIEW_TICKS) {
			buildIndex();
		}
	}

	public static void clear() {
		index = null;
		schematic = null;
		file = null;
		placement = null;
		mode = Mode.NONE;
		reveal = false;
		setLayer(OptionalInt.empty(), false);
	}

	private static void rebuildIndex() {
		index = null;
		stillTicks = 0;
		if (mode == Mode.LOCKED) {
			buildIndex();
		}
	}

	private static void buildIndex() {
		Schematic s = schematic;
		Placement p = placement;
		if (s == null || p == null) {
			return;
		}
		DiffIndex d = new DiffIndex(s, p);
		d.startBuild();
		index = d;
	}
}
