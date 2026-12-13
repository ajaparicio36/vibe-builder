package dev.vibebuilder.library;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import dev.vibebuilder.VibeBuilder;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Clock;
import java.util.Comparator;
import java.util.TreeMap;

/**
 * Records this game instance in {@code <home>/.vibe-builder/instances.json} so the Vibe Builder
 * tooling can find it. Holds only folder paths, versions and timestamps.
 */
public final class Instances {
	private static final Gson GSON = new GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create();

	private Instances() {
	}

	public static void register(Path gameDir, String mcVersion, int dataVersion) {
		register(Path.of(System.getProperty("user.home")), gameDir, mcVersion, dataVersion, Clock.systemUTC());
	}

	/** Upserts the instance keyed by normalized absolute path. Never throws. */
	public static void register(Path homeDir, Path gameDir, String mcVersion, int dataVersion, Clock clock) {
		try {
			Path dir = homeDir.resolve(".vibe-builder");
			Path file = dir.resolve("instances.json");
			Files.createDirectories(dir);

			TreeMap<String, JsonObject> byPath = new TreeMap<>(Comparator.naturalOrder());
			readExisting(file, byPath);

			String path = gameDir.toAbsolutePath().normalize().toString();
			JsonObject entry = new JsonObject();
			entry.addProperty("path", path);
			entry.addProperty("minecraftVersion", mcVersion);
			entry.addProperty("dataVersion", dataVersion);
			entry.addProperty("lastSeen", clock.instant().toString());
			byPath.put(path, entry);

			JsonArray list = new JsonArray();
			byPath.values().forEach(list::add);
			JsonObject root = new JsonObject();
			root.add("instances", list);

			write(dir, file, GSON.toJson(root));
		} catch (Exception e) {
			VibeBuilder.LOGGER.warn("Could not update instances.json", e);
		}
	}

	private static void readExisting(Path file, TreeMap<String, JsonObject> out) {
		if (!Files.exists(file)) {
			return;
		}
		try {
			JsonElement parsed = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
			for (JsonElement e : parsed.getAsJsonObject().getAsJsonArray("instances")) {
				JsonObject o = e.getAsJsonObject();
				out.put(o.get("path").getAsString(), o);
			}
		} catch (Exception e) {
			out.clear();
			VibeBuilder.LOGGER.warn("Replacing corrupt instances.json", e);
		}
	}

	private static void write(Path dir, Path file, String json) throws IOException {
		Path tmp = Files.createTempFile(dir, "instances", ".tmp");
		try {
			Files.writeString(tmp, json, StandardCharsets.UTF_8);
			try {
				Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
			} catch (AtomicMoveNotSupportedException e) {
				Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
			}
		} finally {
			Files.deleteIfExists(tmp);
		}
	}
}
