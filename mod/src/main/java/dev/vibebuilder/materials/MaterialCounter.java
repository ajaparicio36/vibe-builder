package dev.vibebuilder.materials;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import dev.vibebuilder.library.Schematic;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;

/**
 * What one block state costs in survival items. Mirrors ts/core {@code materials.ts}; the shared table is
 * {@code spec/block-items.json} (packed into the jar as {@code vibebuilder/block-items.json}).
 */
public final class MaterialCounter {
	private static final String TABLE = "/vibebuilder/block-items.json";
	/** Properties that carry "how many items this one block is worth", in the same order as the TS rules. */
	private static final List<String> COUNT_PROPS = List.of("candles", "pickles", "eggs", "layers", "flower_amount", "segment_amount");
	private static final Set<String> SKIPPED_IDS = Set.of("minecraft:piston_head", "minecraft:moving_piston");
	private static final Set<String> FLUIDS = Set.of("minecraft:water", "minecraft:lava");

	public sealed interface Cost permits Cost.None, Cost.Items, Cost.Unobtainable {
		/** Nothing to carry: air, second halves, flowing fluid, piston parts. */
		record None() implements Cost {}

		record Items(Item item, int count) implements Cost {}

		/** A block the table lists with no survival item (or does not list at all). */
		record Unobtainable(Block block, int count) implements Cost {}
	}

	public record Totals(Map<Item, Integer> items, Map<Block, Integer> unobtainable) {
		public Totals {
			items = Map.copyOf(items);
			unobtainable = Map.copyOf(unobtainable);
		}
	}

	/** Block -> item, built once from the table. A missing key means unobtainable. */
	private static final class Table {
		static final Map<Block, Item> ITEMS = load();

		private static Map<Block, Item> load() {
			JsonObject json;
			try (InputStream in = MaterialCounter.class.getResourceAsStream(TABLE)) {
				if (in == null) {
					throw new IllegalStateException(TABLE + " is missing from the jar");
				}
				try (Reader reader = new InputStreamReader(in, StandardCharsets.UTF_8)) {
					json = JsonParser.parseReader(reader).getAsJsonObject();
				}
			} catch (IOException e) {
				throw new UncheckedIOException(e);
			}
			Map<Block, Item> items = new HashMap<>();
			for (Map.Entry<String, JsonElement> e : json.entrySet()) {
				if (e.getValue().isJsonNull()) {
					continue;
				}
				Identifier block = Identifier.tryParse(e.getKey());
				Identifier item = Identifier.tryParse(e.getValue().getAsString());
				if (block == null || item == null) {
					continue;
				}
				BuiltInRegistries.BLOCK.getOptional(block).ifPresent(b -> BuiltInRegistries.ITEM.getOptional(item).ifPresent(i -> items.put(b, i)));
			}
			return Map.copyOf(items);
		}
	}

	private MaterialCounter() {}

	public static Cost cost(BlockState s) {
		if (s.isAir()) {
			return new Cost.None();
		}
		Block block = s.getBlock();
		String id = BuiltInRegistries.BLOCK.getKey(block).toString();
		int n = perCell(s, id);
		if (n == 0) {
			return new Cost.None();
		}
		Item item = Table.ITEMS.get(block);
		return item == null ? new Cost.Unobtainable(block, n) : new Cost.Items(item, n);
	}

	private static int perCell(BlockState s, String id) {
		if (SKIPPED_IDS.contains(id)) {
			return 0;
		}
		if ("upper".equals(prop(s, "half")) || "head".equals(prop(s, "part"))) {
			return 0;
		}
		if (FLUIDS.contains(id)) {
			String level = prop(s, "level");
			return level == null || level.equals("0") ? 1 : 0;
		}
		if ("double".equals(prop(s, "type"))) {
			return 2;
		}
		for (String name : COUNT_PROPS) {
			String v = prop(s, name);
			if (v != null) {
				try {
					int n = Integer.parseInt(v);
					if (n >= 1) {
						return n;
					}
				} catch (NumberFormatException ignored) {
					// not a number: keep looking, like the TS Number.isInteger check
				}
			}
		}
		return 1;
	}

	private static String prop(BlockState s, String name) {
		Property<?> p = s.getBlock().getStateDefinition().getProperty(name);
		return p == null ? null : valueName(s, p);
	}

	private static <T extends Comparable<T>> String valueName(BlockState s, Property<T> p) {
		return p.getName(s.getValue(p));
	}

	public static Totals countAll(Schematic schematic) {
		BlockState[] palette = schematic.palette();
		long[] perIndex = new long[palette.length];
		for (int c : schematic.cells()) {
			perIndex[c]++;
		}
		Map<Item, Integer> items = new HashMap<>();
		Map<Block, Integer> unobtainable = new HashMap<>();
		for (int i = 0; i < palette.length; i++) {
			if (perIndex[i] == 0) {
				continue;
			}
			switch (cost(palette[i])) {
				case Cost.None none -> { }
				case Cost.Items it -> items.merge(it.item(), (int) (it.count() * perIndex[i]), Integer::sum);
				case Cost.Unobtainable un -> unobtainable.merge(un.block(), (int) (un.count() * perIndex[i]), Integer::sum);
			}
		}
		return new Totals(items, unobtainable);
	}
}
