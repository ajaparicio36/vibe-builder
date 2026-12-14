package dev.vibebuilder.paste;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/** Every translation key the paste code can emit exists in en_us.json with the right number of placeholders. */
class LangKeysTest {
	private static final Path MAIN = Path.of("src/main");
	private static final Pattern PLACEHOLDER = Pattern.compile("%(?:(\\d+)\\$)?s");

	/** key -> argument count, or -1 when the code builds the arguments in a way this test cannot count. */
	private static final Map<String, Integer> KEYS = new HashMap<>();

	private static String read(String rel) throws IOException {
		return Files.readString(MAIN.resolve(rel), StandardCharsets.UTF_8);
	}

	/** Index just past the bracket that closes the one at {@code open}. */
	private static int close(String s, int open) {
		int depth = 0;
		for (int i = open; i < s.length(); i++) {
			char c = s.charAt(i);
			if (c == '(' || c == '{' || c == '[') {
				depth++;
			} else if (c == ')' || c == '}' || c == ']') {
				depth--;
				if (depth == 0) {
					return i + 1;
				}
			}
		}
		throw new IllegalStateException("unbalanced: " + s.substring(open));
	}

	/** Number of top-level, comma separated items inside the brackets of {@code body} (including them). */
	private static int items(String body) {
		String inner = body.substring(1, body.length() - 1).trim();
		if (inner.isEmpty()) {
			return 0;
		}
		int depth = 0;
		int n = 1;
		for (char c : inner.toCharArray()) {
			if (c == '(' || c == '{' || c == '[') {
				depth++;
			} else if (c == ')' || c == '}' || c == ']') {
				depth--;
			} else if (c == ',' && depth == 0) {
				n++;
			}
		}
		return n;
	}

	private static void scan(String src) {
		Pattern lit = Pattern.compile("\"([a-z_]+)\"");
		// key("x"[, ...]) optionally followed by ", new Object[] {args}" (PasteService.Result and Completion)
		Matcher m = Pattern.compile("\\bkey\\(").matcher(src);
		while (m.find()) {
			int open = m.end() - 1;
			int end = close(src, open);
			Matcher after = Pattern.compile("\\G\\s*,\\s*new Object\\[\\]\\s*(\\{)").matcher(src);
			int args = -1;
			if (after.find(end)) {
				int b = after.start(1);
				args = items(src.substring(b, close(src, b)));
			}
			Matcher l = lit.matcher(src.substring(open, end));
			while (l.find()) {
				KEYS.put("vibebuilder.paste." + l.group(1), args);
			}
		}
		// refuse("x", args...): the first item is the key
		m = Pattern.compile("\\brefuse\\(\\s*\"([a-z_]+)\"").matcher(src);
		while (m.find()) {
			int open = src.indexOf('(', m.start());
			KEYS.put("vibebuilder.paste." + m.group(1), items(src.substring(open, close(src, open))) - 1);
		}
		// Component.translatable("vibebuilder.paste.x", args...)
		m = Pattern.compile("translatable\\(\\s*\"(vibebuilder\\.paste\\.[a-z_]+)\"").matcher(src);
		while (m.find()) {
			int open = src.indexOf('(', m.start());
			KEYS.put(m.group(1), items(src.substring(open, close(src, open))) - 1);
		}
	}

	private static int placeholders(String text) {
		Matcher m = PLACEHOLDER.matcher(text);
		Set<String> positional = new HashSet<>();
		int sequential = 0;
		while (m.find()) {
			if (m.group(1) == null) {
				sequential++;
			} else {
				positional.add(m.group(1));
			}
		}
		return sequential + positional.size();
	}

	@Test
	void everyPasteKeyIsTranslatedWithMatchingPlaceholders() throws IOException {
		KEYS.clear();
		scan(read("java/dev/vibebuilder/paste/PasteService.java"));
		scan(read("java/dev/vibebuilder/paste/PasteServer.java"));
		JsonObject lang = JsonParser.parseString(read("resources/assets/vibebuilder/lang/en_us.json")).getAsJsonObject();

		assertTrue(KEYS.size() >= 16, "scan found too few keys: " + KEYS);
		for (Map.Entry<String, Integer> e : KEYS.entrySet()) {
			assertTrue(lang.has(e.getKey()), "missing in en_us.json: " + e.getKey());
			if (e.getValue() >= 0) {
				assertEquals(e.getValue(), placeholders(lang.get(e.getKey()).getAsString()), "placeholders of " + e.getKey());
			}
		}
		Map<String, Integer> expected = Map.of(
			"too_large", 3, "out_of_bounds", 2, "undo_started", 2, "done", 2, "undone", 2, "progress", 2);
		expected.forEach((name, n) -> assertEquals(n, KEYS.get("vibebuilder.paste." + name), "arg count of " + name));
	}

	@Test
	void clientCommandKeysExist() throws IOException {
		JsonObject lang = JsonParser.parseString(read("resources/assets/vibebuilder/lang/en_us.json")).getAsJsonObject();
		for (String k : new String[] {
			"vibebuilder.paste.needs_local_world", "vibebuilder.paste.no_hologram", "vibebuilder.hologram.cleared"}) {
			assertTrue(lang.has(k), "missing in en_us.json: " + k);
		}
	}
}
