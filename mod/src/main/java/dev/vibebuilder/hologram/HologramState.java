package dev.vibebuilder.hologram;

import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.OptionalInt;
import org.jspecify.annotations.Nullable;

/**
 * The one shared hologram state. CLIENT THREAD ONLY: no synchronisation; every client class (renderer, keys,
 * screens, mixin) reads and writes only through here.
 */
public final class HologramState {
	public enum Mode { NONE, PLACING, LOCKED }

	private static @Nullable DiffIndex index;
	private static @Nullable Schematic schematic;
	private static @Nullable Path file;
	private static @Nullable Placement placement;
	private static Mode mode = Mode.NONE;
	private static boolean reveal;
	private static OptionalInt layer = OptionalInt.empty();

	private HologramState() {}

	/** Non-null only while LOCKED. */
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

	/** Schematic-local y of the single visible layer, or empty for all layers. */
	public static OptionalInt layer() {
		return layer;
	}

	public static void activate(Path f, Schematic s, Placement p, Mode m) {
		file = f;
		schematic = s;
		placement = p;
		mode = m;
		reveal = false;
		layer = OptionalInt.empty();
		rebuildIndex();
	}

	public static void setPlacement(Placement p) {
		placement = p;
		rebuildIndex();
	}

	/** LOCKED starts a build; any other mode drops the index (only the box is drawn, no diff). */
	public static void setMode(Mode m) {
		mode = m;
		rebuildIndex();
	}

	public static void setReveal(boolean on) {
		reveal = on;
	}

	/** Clamped to [0, height - 1]; empty shows every layer. */
	public static void setLayer(OptionalInt y) {
		Schematic s = schematic;
		layer = y.isPresent() && s != null ? OptionalInt.of(Math.max(0, Math.min(s.height() - 1, y.getAsInt()))) : OptionalInt.empty();
	}

	public static void clear() {
		index = null;
		schematic = null;
		file = null;
		placement = null;
		mode = Mode.NONE;
		reveal = false;
		layer = OptionalInt.empty();
	}

	private static void rebuildIndex() {
		Schematic s = schematic;
		Placement p = placement;
		if (s == null || p == null || mode != Mode.LOCKED) {
			index = null;
			return;
		}
		DiffIndex d = new DiffIndex(s, p);
		d.startBuild();
		index = d;
	}
}
