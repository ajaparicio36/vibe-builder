package dev.vibebuilder.library;

import com.mojang.serialization.Dynamic;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import net.minecraft.SharedConstants;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.NbtAccounter;
import net.minecraft.nbt.NbtAccounterException;
import net.minecraft.nbt.NbtIo;
import net.minecraft.nbt.NbtOps;
import net.minecraft.nbt.Tag;
import net.minecraft.resources.Identifier;
import net.minecraft.util.datafix.DataFixers;
import net.minecraft.util.datafix.fixes.References;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;

/** Lenient Sponge .schem (v2 and v3) reader. Files are untrusted: caps, validation, never throws. */
public final class SchematicLoader {
	public static final long MAX_FILE_BYTES = 32L * 1024 * 1024;
	public static final int MAX_DIMENSION = 512;
	public static final int MAX_PALETTE = 65536;
	/** Oldest data version (1.13) with the flattened block names this loader understands. */
	public static final int MIN_DATA_VERSION = 1451;
	/** First data version whose block state compounds use {@code id}/{@code properties} instead of {@code Name}/{@code Properties}. */
	private static final int LOWERCASE_KEYS_VERSION = 5006;
	private static final int MAX_LISTED = 5;

	public sealed interface LoadResult permits Loaded, Failed {}

	public record Loaded(Schematic schematic, List<String> warnings) implements LoadResult {}

	public record Failed(String reason) implements LoadResult {}

	private SchematicLoader() {}

	/** Thrown internally to turn a validation problem into {@link Failed}. */
	private static final class Invalid extends Exception {
		Invalid(String message) {
			super(message);
		}
	}

	private record ResolvedState(BlockState state, boolean skipped, boolean partial) {}

	public static LoadResult load(Path file) {
		try {
			return read(file);
		} catch (Invalid e) {
			return new Failed(e.getMessage());
		} catch (OutOfMemoryError e) {
			return new Failed("not enough memory: give Minecraft more in the launcher");
		} catch (Exception e) {
			String detail = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
			return new Failed("could not read file: " + (detail.length() > 120 ? detail.substring(0, 120) : detail));
		}
	}

	private static LoadResult read(Path file) throws Invalid, IOException {
		if (Files.size(file) > MAX_FILE_BYTES) {
			throw new Invalid("file is larger than " + (MAX_FILE_BYTES >> 20) + " MiB");
		}
		CompoundTag root;
		try {
			root = NbtIo.readCompressed(file, NbtAccounter.uncompressedQuota());
		} catch (NbtAccounterException e) {
			// The same class reports nesting depth; only its message tells the two apart.
			if (!String.valueOf(e.getMessage()).contains("too big")) {
				throw e;
			}
			throw new Invalid("unpacks to more than " + (NbtAccounter.UNCOMPRESSED_NBT_QUOTA >> 20)
				+ " MiB (about 104 million blocks): split it into smaller files");
		}
		Optional<CompoundTag> v3 = root.getCompound("Schematic");
		CompoundTag s = v3.orElse(root);
		int version = s.getInt("Version").orElseThrow(() -> new Invalid("missing schematic version"));
		if (version != (v3.isPresent() ? 3 : 2)) {
			throw new Invalid("unsupported schematic version " + version);
		}

		int fileVersion = s.getInt("DataVersion").orElse(0);
		int current = SharedConstants.getCurrentVersion().dataVersion().version();
		if (fileVersion < MIN_DATA_VERSION) {
			throw new Invalid("missing or too old data version (" + fileVersion + ")");
		}
		if (fileVersion > current) {
			throw new Invalid("made with a newer Minecraft (data version " + fileVersion + " > " + current + "): update Minecraft");
		}

		int w = dimension(s, "Width");
		int h = dimension(s, "Height");
		int l = dimension(s, "Length");

		CompoundTag blocks = v3.isPresent() ? s.getCompoundOrEmpty("Blocks") : s;
		CompoundTag paletteTag = blocks.getCompound("Palette").orElseThrow(() -> new Invalid("missing palette"));
		byte[] data = blocks.getByteArray(v3.isPresent() ? "Data" : "BlockData").orElseThrow(() -> new Invalid("missing block data"));

		List<String> warnings = new ArrayList<>();
		if (paletteTag.size() > MAX_PALETTE) {
			throw new Invalid("palette has too many entries (" + paletteTag.size() + ")");
		}
		BlockState[] palette = new BlockState[paletteTag.size()];
		boolean[] skippedIdx = new boolean[palette.length];
		String[] names = new String[palette.length];
		List<String> partial = new ArrayList<>();
		for (String key : paletteTag.keySet()) {
			int id = paletteTag.getInt(key).orElseThrow(() -> new Invalid("palette entry is not a number"));
			if (id < 0 || id >= palette.length || palette[id] != null) {
				throw new Invalid("palette index " + id + " is out of range or duplicated");
			}
			ResolvedState r = resolve(key, fileVersion, current);
			palette[id] = r.state();
			skippedIdx[id] = r.skipped();
			names[id] = key;
			if (r.partial()) {
				partial.add(key);
			}
		}

		int[] cells = decode(data, palette.length, (long) w * h * l);

		Map<String, Integer> skipped = new LinkedHashMap<>();
		if (containsTrue(skippedIdx)) {
			int[] perIndex = new int[palette.length];
			for (int c : cells) {
				perIndex[c]++;
			}
			for (int i = 0; i < palette.length; i++) {
				if (skippedIdx[i]) {
					skipped.put(names[i], perIndex[i]);
				}
			}
		}
		if (!skipped.isEmpty()) {
			warnings.add(skipped.size() + " unknown block states replaced by air: " + listed(skipped.keySet()));
		}
		if (!partial.isEmpty()) {
			warnings.add(partial.size() + " block states had unknown properties ignored: " + listed(partial));
		}

		String name = file.getFileName().toString();
		if (name.endsWith(".schem")) {
			name = name.substring(0, name.length() - ".schem".length());
		}
		return new Loaded(new Schematic(name, w, h, l, palette, cells, fileVersion, skipped), List.copyOf(warnings));
	}

	private static boolean containsTrue(boolean[] flags) {
		for (boolean f : flags) {
			if (f) {
				return true;
			}
		}
		return false;
	}

	private static String listed(java.util.Collection<String> items) {
		List<String> all = List.copyOf(items);
		String head = String.join(", ", all.subList(0, Math.min(all.size(), MAX_LISTED)));
		return all.size() > MAX_LISTED ? head + " (+" + (all.size() - MAX_LISTED) + " more)" : head;
	}

	private static int dimension(CompoundTag s, String key) throws Invalid {
		int v = s.getShort(key).orElseThrow(() -> new Invalid("missing " + key)) & 0xFFFF;
		if (v < 1 || v > MAX_DIMENSION) {
			throw new Invalid(key.toLowerCase() + " " + v + " is outside 1.." + MAX_DIMENSION);
		}
		return v;
	}

	/** Decodes exactly {@code expected} varints, each below {@code paletteSize}; anything else is invalid. */
	private static int[] decode(byte[] data, int paletteSize, long expected) throws Invalid {
		// Every varint takes at least one byte: refuse before allocating for a size the data cannot fill.
		if (data.length < expected) {
			throw new Invalid("block data has at most " + data.length + " cells, expected " + expected);
		}
		int[] cells = new int[(int) expected];
		int count = 0;
		int pos = 0;
		while (pos < data.length) {
			int value = 0;
			int shift = 0;
			while (true) {
				if (pos >= data.length) {
					throw new Invalid("block data is truncated");
				}
				int b = data[pos++];
				value |= (b & 0x7F) << shift;
				if ((b & 0x80) == 0) {
					break;
				}
				shift += 7;
				if (shift > 28) {
					throw new Invalid("block data has an oversized varint");
				}
			}
			if (value < 0 || value >= paletteSize) {
				throw new Invalid("block data references palette index " + value + " out of range");
			}
			if (count >= expected) {
				throw new Invalid("block data has more cells than width x height x length");
			}
			cells[count++] = value;
		}
		if (count != expected) {
			throw new Invalid("block data has " + count + " cells, expected " + expected);
		}
		return cells;
	}

	private static ResolvedState resolve(String stateString, int fileVersion, int current) {
		int open = stateString.indexOf('[');
		String id = open < 0 ? stateString : stateString.substring(0, open);
		Map<String, String> props = new LinkedHashMap<>();
		if (open >= 0) {
			if (!stateString.endsWith("]")) {
				return unknown();
			}
			String body = stateString.substring(open + 1, stateString.length() - 1);
			if (!body.isEmpty()) {
				for (String part : body.split(",", -1)) {
					int eq = part.indexOf('=');
					if (eq <= 0) {
						return unknown();
					}
					props.put(part.substring(0, eq), part.substring(eq + 1));
				}
			}
		}

		if (fileVersion < current) {
			boolean lower = fileVersion >= LOWERCASE_KEYS_VERSION;
			CompoundTag in = new CompoundTag();
			in.putString(lower ? "id" : "Name", id);
			if (!props.isEmpty()) {
				CompoundTag p = new CompoundTag();
				props.forEach(p::putString);
				in.put(lower ? "properties" : "Properties", p);
			}
			Tag fixed = DataFixers.getDataFixer()
				.update(References.BLOCK_STATE, new Dynamic<>(NbtOps.INSTANCE, in), fileVersion, current)
				.getValue();
			if (!(fixed instanceof CompoundTag out)) {
				return unknown();
			}
			id = out.getString("id").or(() -> out.getString("Name")).orElse("");
			props.clear();
			CompoundTag p = out.getCompound("properties").or(() -> out.getCompound("Properties")).orElseGet(CompoundTag::new);
			for (String k : p.keySet()) {
				p.getString(k).ifPresent(v -> props.put(k, v));
			}
		}

		Identifier ident = Identifier.tryParse(id);
		Optional<Block> block = ident == null ? Optional.empty() : BuiltInRegistries.BLOCK.getOptional(ident);
		if (block.isEmpty()) {
			return unknown();
		}
		BlockState state = block.get().defaultBlockState();
		boolean partial = false;
		for (Map.Entry<String, String> e : props.entrySet()) {
			Property<?> property = block.get().getStateDefinition().getProperty(e.getKey());
			Optional<BlockState> next = property == null ? Optional.empty() : apply(state, property, e.getValue());
			if (next.isPresent()) {
				state = next.get();
			} else {
				partial = true;
			}
		}
		return new ResolvedState(state, false, partial);
	}

	private static ResolvedState unknown() {
		return new ResolvedState(Blocks.AIR.defaultBlockState(), true, false);
	}

	private static <T extends Comparable<T>> Optional<BlockState> apply(BlockState state, Property<T> property, String value) {
		return property.getValue(value).map(v -> state.setValue(property, v));
	}

}
