package dev.vibebuilder.client.hologram;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import dev.vibebuilder.client.library.Library;
import dev.vibebuilder.VibeBuilder;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.OptionalInt;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.storage.LevelResource;
import org.jspecify.annotations.Nullable;

/**
 * Remembers locked placements per world and dimension in {@code <configDir>/vibebuilder/placements.json}:
 * {@code {worldKey: {dimId: {active, files: {rel: {origin, rotation, mirror, locked, layer, upTo, pins}}}}},
 * "ui:compact": bool, "ui:librarySeen": millis,
 * "ui:align": name, "ui:opacity": percent, "ui:autoPick": bool}}. No world key contains a colon except those starting with "server:".
 * CLIENT THREAD ONLY. The file is untrusted input: anything of the wrong shape is ignored.
 */
public final class PlacementStore {
	/** A restored placement; the schematic's size comes from the freshly loaded file, not from here. */
	public record Saved(BlockPos origin, Rotation rotation, Mirror mirror, boolean locked, OptionalInt layer, boolean upTo,
		List<Item> pins) {}

	private static final long FLUSH_INTERVAL_MS = 1000;
	private static final String COMPACT = "ui:compact";
	private static final int MIN_OPACITY = 10;
	private static final int DEFAULT_OPACITY = 45;
	private static final String AUTO_PICK = "ui:autoPick";
	private static final String OPACITY = "ui:opacity";
	private static final String ALIGN = "ui:align";
	private static final String LIBRARY_SEEN = "ui:librarySeen";

	private static @Nullable JsonObject root;
	private static @Nullable String worldKey;
	private static String dimension = "";
	private static boolean dirty;
	private static long lastFlush;

	private PlacementStore() {}

	private static Path path() {
		return FabricLoader.getInstance().getConfigDir().resolve("vibebuilder").resolve("placements.json");
	}

	/** Called on every level change: flushes the old world, then caches the key of the new one. */
	public static void switchLevel(Minecraft mc, @Nullable ClientLevel level) {
		flush();
		worldKey = level == null ? null : worldKey(mc);
		dimension = level == null ? "" : level.dimension().identifier().toString();
	}

	private static @Nullable String worldKey(Minecraft mc) {
		MinecraftServer server = mc.getSingleplayerServer();
		if (server != null) {
			Path name = server.getWorldPath(LevelResource.ROOT).normalize().getFileName();
			return name == null ? null : name.toString();
		}
		ServerData data = mc.getCurrentServer();
		return data == null ? null : "server:" + data.ip;
	}

	public static @Nullable String activeFile() {
		JsonObject dim = dimension(false);
		if (dim == null || !(dim.get("active") instanceof JsonPrimitive p) || !p.isString()) {
			return null;
		}
		return p.getAsString();
	}

	public static @Nullable Saved saved(String rel) {
		JsonObject dim = dimension(false);
		if (dim == null || !(dim.get("files") instanceof JsonObject files) || !(files.get(rel) instanceof JsonObject e)) {
			return null;
		}
		if (!(e.get("origin") instanceof JsonArray o) || o.size() != 3) {
			return null;
		}
		try {
			BlockPos origin = new BlockPos(o.get(0).getAsInt(), o.get(1).getAsInt(), o.get(2).getAsInt());
			Rotation rotation = Rotation.NONE;
			for (Rotation r : Rotation.values()) {
				if (e.get("rotation") instanceof JsonPrimitive p && r.name().equals(p.getAsString())) {
					rotation = r;
				}
			}
			Mirror mirror = Mirror.NONE;
			for (Mirror m : Mirror.values()) {
				if (e.get("mirror") instanceof JsonPrimitive p && m.name().equals(p.getAsString())) {
					mirror = m;
				}
			}
			boolean locked = e.get("locked") instanceof JsonPrimitive p && p.isBoolean() && p.getAsBoolean();
			OptionalInt layer = e.get("layer") instanceof JsonPrimitive p && p.isNumber()
				? OptionalInt.of(p.getAsInt()) : OptionalInt.empty();
			boolean upTo = e.get("upTo") instanceof JsonPrimitive p && p.isBoolean() && p.getAsBoolean();
			List<Item> pins = new ArrayList<>();
			if (e.get("pins") instanceof JsonArray ids) {
				for (JsonElement id : ids) {
					Identifier key = id instanceof JsonPrimitive p ? Identifier.tryParse(p.getAsString()) : null;
					if (key != null) {
						BuiltInRegistries.ITEM.getOptional(key).ifPresent(pins::add);
					}
				}
			}
			return new Saved(origin, rotation, mirror, locked, layer, upTo, pins);
		} catch (RuntimeException ex) {
			return null;
		}
	}

	/** Records the active locked placement; a no-op unless the hologram is LOCKED (PLACING is never saved). */
	public static void remember() {
		Placement p = HologramState.placement();
		Path file = HologramState.file();
		if (worldKey == null || p == null || file == null || HologramState.mode() != Mode.LOCKED) {
			return;
		}
		String rel = Library.relative(file);
		JsonObject dim = dimension(true);
		if (dim == null) {
			return;
		}
		dim.addProperty("active", rel);
		JsonObject files = child(dim, "files");
		JsonObject e = new JsonObject();
		JsonArray o = new JsonArray();
		o.add(p.origin().getX());
		o.add(p.origin().getY());
		o.add(p.origin().getZ());
		e.add("origin", o);
		e.addProperty("rotation", p.rotation().name());
		e.addProperty("mirror", p.mirror().name());
		e.addProperty("locked", true);
		if (HologramState.layer().isPresent()) {
			e.addProperty("layer", HologramState.layer().getAsInt());
			e.addProperty("upTo", HologramState.upTo());
		}
		if (!HologramState.pins().isEmpty()) {
			JsonArray pins = new JsonArray();
			HologramState.pins().forEach(item -> pins.add(BuiltInRegistries.ITEM.getKey(item).toString()));
			e.add("pins", pins);
		}
		files.add(rel, e);
		dirty = true;
	}

	/** Drops the active entry of this world and dimension (used by {@code /vibe clear}). */
	public static void forgetActive() {
		JsonObject dim = dimension(false);
		String rel = activeFile();
		if (dim == null || rel == null) {
			return;
		}
		dim.remove("active");
		if (dim.get("files") instanceof JsonObject files) {
			files.remove(rel);
		}
		dirty = true;
	}

	/** Whether the on-screen panel is shrunk to one line; the same in every world. */
	public static boolean compactPanel() {
		return root().get(COMPACT) instanceof JsonPrimitive p && p.isBoolean() && p.getAsBoolean();
	}

	public static void setCompactPanel(boolean on) {
		root().addProperty(COMPACT, on);
		dirty = true;
	}

	/** What new holograms are held by; the same in every world. */
	public static Placement.Align align() {
		for (Placement.Align a : Placement.Align.values()) {
			if (root().get(ALIGN) instanceof JsonPrimitive p && a.name().equals(p.getAsString())) {
				return a;
			}
		}
		return Placement.Align.CORNER;
	}

	public static void setAlign(Placement.Align align) {
		root().addProperty(ALIGN, align.name());
		dirty = true;
	}

	/** How solid the hologram's blocks look, in percent: 10 to 100, the same in every world. */
	public static int opacity() {
		try {
			return root().get(OPACITY) instanceof JsonPrimitive p && p.isNumber() ? Math.clamp(p.getAsInt(), MIN_OPACITY, 100) : DEFAULT_OPACITY;
		} catch (NumberFormatException e) {
			return DEFAULT_OPACITY;
		}
	}

	public static void setOpacity(int percent) {
		root().addProperty(OPACITY, Math.clamp(percent, MIN_OPACITY, 100));
		dirty = true;
	}

	/** Whether looking at a hologram block selects it on the hotbar; the same in every world, off at first. */
	public static boolean autoPick() {
		return root().get(AUTO_PICK) instanceof JsonPrimitive p && p.isBoolean() && p.getAsBoolean();
	}

	public static void setAutoPick(boolean on) {
		root().addProperty(AUTO_PICK, on);
		dirty = true;
	}

	/** Marks the library as looked at now, and returns when it was before (epoch millis); 0 the first time. */
	public static long touchLibrarySeen() {
		long before = 0;
		try {
			before = root().get(LIBRARY_SEEN) instanceof JsonPrimitive p && p.isNumber() ? p.getAsLong() : 0;
		} catch (NumberFormatException e) {
			// not a time: as if never opened
		}
		root().addProperty(LIBRARY_SEEN, System.currentTimeMillis());
		dirty = true;
		return before;
	}

	/** Moves a file's placements to its new name, in every world. */
	public static void renamed(String from, String to) {
		for (String world : root().keySet()) {
			if (!(root().get(world) instanceof JsonObject dims)) {
				continue;
			}
			for (String id : dims.keySet()) {
				if (!(dims.get(id) instanceof JsonObject dim)) {
					continue;
				}
				if (dim.get("active") instanceof JsonPrimitive p && p.isString() && p.getAsString().equals(from)) {
					dim.addProperty("active", to);
				}
				if (dim.get("files") instanceof JsonObject files && files.has(from)) {
					files.add(to, files.remove(from));
				}
			}
		}
		dirty = true;
	}

	/** Writes at most once a second while something changed. */
	public static void tick() {
		if (dirty && System.currentTimeMillis() - lastFlush >= FLUSH_INTERVAL_MS) {
			flush();
		}
	}

	public static void flush() {
		if (!dirty || root == null) {
			return;
		}
		dirty = false;
		lastFlush = System.currentTimeMillis();
		Path target = path();
		Path tmp = target.resolveSibling("placements.json.tmp");
		try {
			Files.createDirectories(target.getParent());
			Files.writeString(tmp, root.toString(), StandardCharsets.UTF_8);
			try {
				Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
			} catch (AtomicMoveNotSupportedException e) {
				Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
			}
		} catch (IOException | RuntimeException e) {
			VibeBuilder.LOGGER.warn("Could not save {}", target, e);
		}
	}

	private static JsonObject root() {
		JsonObject r = root;
		if (r != null) {
			return r;
		}
		r = new JsonObject();
		Path p = path();
		if (Files.isRegularFile(p)) {
			try {
				JsonElement parsed = JsonParser.parseString(Files.readString(p, StandardCharsets.UTF_8));
				if (parsed instanceof JsonObject o) {
					r = o;
				} else {
					VibeBuilder.LOGGER.warn("Ignoring {}: not a JSON object", p);
				}
			} catch (IOException | RuntimeException e) {
				VibeBuilder.LOGGER.warn("Ignoring unreadable {}", p, e);
			}
		}
		root = r;
		return r;
	}

	private static JsonObject child(JsonObject parent, String key) {
		if (parent.get(key) instanceof JsonObject o) {
			return o;
		}
		JsonObject o = new JsonObject();
		parent.add(key, o);
		return o;
	}

	private static @Nullable JsonObject dimension(boolean create) {
		String key = worldKey;
		if (key == null) {
			return null;
		}
		JsonObject r = root();
		if (create) {
			return child(child(r, key), dimension);
		}
		return r.get(key) instanceof JsonObject w && w.get(dimension) instanceof JsonObject d ? d : null;
	}
}
