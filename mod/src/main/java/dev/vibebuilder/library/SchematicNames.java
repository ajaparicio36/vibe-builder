package dev.vibebuilder.library;

import java.util.regex.Pattern;

/** File names typed by the player. */
public final class SchematicNames {
	public static final int MAX_LENGTH = 100;
	private static final Pattern FORBIDDEN = Pattern.compile("[\\\\/:*?\"<>|\\p{Cntrl}]");

	private SchematicNames() {}

	/** True when {@code name} (without .schem) is one plain file name on every system: no folders, no hidden files. */
	public static boolean valid(String name) {
		return !name.isBlank() && name.length() <= MAX_LENGTH && !name.startsWith(".") && !FORBIDDEN.matcher(name).find();
	}
}
