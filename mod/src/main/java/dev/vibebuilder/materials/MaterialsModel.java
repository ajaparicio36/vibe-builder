package dev.vibebuilder.materials;

import dev.vibebuilder.hologram.DiffIndex;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.ToIntFunction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.block.Block;

/** What the materials screen shows: the items a build still needs, from a {@link DiffIndex}. Pure; no client types. */
public final class MaterialsModel {
	/** @param needed items the whole build costs; @param remaining items still to place; @param carried items in the inventory */
	public record Row(Item item, int needed, int remaining, int carried) {
		public int placed() {
			return needed - remaining;
		}
	}

	/**
	 * @param rows only items with something remaining, most remaining first
	 * @param unobtainableRemaining blocks with no survival item that are still to place
	 * @param neededTotal item count of the whole build (obtainable and unobtainable)
	 * @param placedTotal the part of {@code neededTotal} already in place
	 * @param scanning the index has not finished its first pass, so every figure is partial
	 */
	public record Model(List<Row> rows, Map<Block, Integer> unobtainableRemaining, int neededTotal, int placedTotal,
		boolean scanning) {
		public Model {
			rows = List.copyOf(rows);
			unobtainableRemaining = Map.copyOf(unobtainableRemaining);
		}
	}

	private MaterialsModel() {}

	public static Model compute(DiffIndex idx, ToIntFunction<Item> carried) {
		Map<Item, int[]> perItem = new HashMap<>(); // item -> {needed, remaining}
		Map<Block, Integer> unobtainable = new HashMap<>();
		int neededTotal = 0;
		int remainingTotal = 0;
		for (int p = 0; p < idx.paletteSize(); p++) {
			int needed = idx.needed(p);
			if (needed == 0) {
				continue;
			}
			int remaining = idx.remaining(p);
			switch (MaterialCounter.cost(idx.paletteState(p))) {
				case MaterialCounter.Cost.None none -> { }
				case MaterialCounter.Cost.Items it -> {
					int[] sums = perItem.computeIfAbsent(it.item(), k -> new int[2]);
					sums[0] += needed * it.count();
					sums[1] += remaining * it.count();
					neededTotal += needed * it.count();
					remainingTotal += remaining * it.count();
				}
				case MaterialCounter.Cost.Unobtainable un -> {
					if (remaining > 0) {
						unobtainable.merge(un.block(), remaining * un.count(), Integer::sum);
					}
					neededTotal += needed * un.count();
					remainingTotal += remaining * un.count();
				}
			}
		}
		List<Row> rows = new ArrayList<>();
		for (Map.Entry<Item, int[]> e : perItem.entrySet()) {
			if (e.getValue()[1] > 0) {
				rows.add(new Row(e.getKey(), e.getValue()[0], e.getValue()[1], carried.applyAsInt(e.getKey())));
			}
		}
		rows.sort(Comparator.comparingInt(Row::remaining).reversed()
			.thenComparing(r -> BuiltInRegistries.ITEM.getKey(r.item()).toString()));
		return new Model(rows, unobtainable, neededTotal, neededTotal - remainingTotal, !idx.built());
	}
}
