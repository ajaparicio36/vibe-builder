package dev.vibebuilder.library;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InstancesTest {
	@TempDir
	Path home;

	private Path file() {
		return home.resolve(".vibe-builder").resolve("instances.json");
	}

	private JsonArray instances() throws IOException {
		return JsonParser.parseString(Files.readString(file())).getAsJsonObject().getAsJsonArray("instances");
	}

	private static Clock at(String instant) {
		return Clock.fixed(Instant.parse(instant), ZoneOffset.UTC);
	}

	@Test
	void upsertTwiceKeepsOneEntryAndUpdatesLastSeen() throws IOException {
		Path game = home.resolve("game");
		Instances.register(home, game, "26.4", 5136, at("2026-01-01T00:00:00Z"));
		Instances.register(home, game, "26.4", 5136, at("2026-02-02T00:00:00Z"));

		JsonArray list = instances();
		assertEquals(1, list.size());
		JsonObject e = list.get(0).getAsJsonObject();
		assertEquals(game.toAbsolutePath().normalize().toString(), e.get("path").getAsString());
		assertEquals("26.4", e.get("minecraftVersion").getAsString());
		assertEquals(5136, e.get("dataVersion").getAsInt());
		assertEquals("2026-02-02T00:00:00Z", e.get("lastSeen").getAsString());
	}

	@Test
	void entriesAreSortedByPathAndNormalized() throws IOException {
		Clock clock = at("2026-01-01T00:00:00Z");
		Instances.register(home, home.resolve("b"), "26.4", 1, clock);
		Instances.register(home, home.resolve("x").resolve("..").resolve("a"), "26.4", 1, clock);

		JsonArray list = instances();
		assertEquals(2, list.size());
		assertEquals(home.resolve("a").toString(), list.get(0).getAsJsonObject().get("path").getAsString());
		assertEquals(home.resolve("b").toString(), list.get(1).getAsJsonObject().get("path").getAsString());
		assertTrue(Files.readString(file()).contains("\n  \"instances\": ["), "2-space indent");
	}

	@Test
	void corruptFileIsReplaced() throws IOException {
		Files.createDirectories(file().getParent());
		Files.writeString(file(), "{ not json");

		Instances.register(home, home.resolve("game"), "26.4", 5136, at("2026-01-01T00:00:00Z"));

		assertEquals(1, instances().size());
	}

	@Test
	void noTempFileLeftBehind() throws IOException {
		Instances.register(home, home.resolve("game"), "26.4", 5136, at("2026-01-01T00:00:00Z"));

		try (Stream<Path> files = Files.list(file().getParent())) {
			assertEquals(List.of("instances.json"), files.map(p -> p.getFileName().toString()).toList());
		}
	}

	@Test
	void neverThrowsWhenHomeIsUnwritable() throws IOException {
		Path blocker = home.resolve("blocker");
		Files.writeString(blocker, "a file, not a folder");

		Instances.register(blocker, home.resolve("game"), "26.4", 5136, at("2026-01-01T00:00:00Z"));
	}
}
