package dev.vibebuilder.client.hologram;

import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.materials.MaterialCounter;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.inventory.ContainerInput;
import net.minecraft.world.inventory.InventoryMenu;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import org.jspecify.annotations.Nullable;

/**
 * While switched on, selects the block that belongs where a right click would place one. When it is not on the hotbar but
 * elsewhere in the inventory, it is swapped onto the hotbar, like pressing a number key over it in the inventory. The
 * player still places every block. CLIENT THREAD ONLY.
 */
public final class AutoPick {
	/** The spot last switched for. Each spot switches once, so choosing another slot by hand sticks. */
	private static DiffIndex.@Nullable Target last;
	/** When each hotbar slot was last in hand, in ticks seen by this class. */
	private static final long[] USED = new long[Inventory.getSelectionSize()];
	private static long ticks;

	private AutoPick() {}

	public static void tick(Minecraft mc) {
		LocalPlayer player = mc.player;
		if (player == null || !PlacementStore.autoPick() || HologramState.mode() != Mode.LOCKED || HologramState.hidden()) {
			last = null;
			return;
		}
		USED[player.getInventory().getSelectedSlot()] = ++ticks;
		if (mc.options.keyAttack.isDown() || player.isUsingItem() || mc.gui.screen() != null) {
			return; // never take the pickaxe or the food out of a busy hand
		}
		DiffIndex.Target target = target(mc);
		if (target == null || target.equals(last)) {
			return;
		}
		if (MaterialCounter.cost(target.state()) instanceof MaterialCounter.Cost.Items cost) {
			Inventory inventory = player.getInventory();
			if (inventory.getSelectedItem().is(cost.item())) {
				last = target;
				return;
			}
			for (int slot = 0; slot < Inventory.getSelectionSize(); slot++) {
				if (inventory.getItem(slot).is(cost.item())) {
					inventory.setSelectedSlot(slot);
					last = target;
					return;
				}
			}
			if (fetch(mc, player, cost.item())) {
				last = target;
			}
		}
	}

	/** Swaps a stack of {@code item} from the rest of the inventory onto the hotbar and selects it. */
	private static boolean fetch(Minecraft mc, LocalPlayer player, Item item) {
		Inventory inventory = player.getInventory();
		int to = slotToGiveUp(inventory);
		if (to < 0 || mc.gameMode == null || player.containerMenu != player.inventoryMenu || !player.inventoryMenu.getCarried().isEmpty()) {
			return false;
		}
		// in the player's own menu these slots have the same numbers as in the inventory
		for (int from = InventoryMenu.INV_SLOT_START; from < InventoryMenu.INV_SLOT_END; from++) {
			if (inventory.getItem(from).is(item)) {
				mc.gameMode.handleContainerInput(player.inventoryMenu.containerId, from, to, ContainerInput.SWAP, player);
				inventory.setSelectedSlot(to);
				return true;
			}
		}
		return false;
	}

	/** An empty slot, else the block not held for the longest time; -1 when the hotbar is all tools, food and the like. */
	private static int slotToGiveUp(Inventory inventory) {
		int best = -1;
		for (int slot = 0; slot < USED.length; slot++) {
			ItemStack stack = inventory.getItem(slot);
			if (stack.isEmpty()) {
				return slot;
			}
			if (stack.getItem() instanceof BlockItem && !stack.has(DataComponents.FOOD) && (best < 0 || USED[slot] < USED[best])) {
				best = slot;
			}
		}
		return best;
	}

	/** The hologram cell a block placed right now would go into; null when out of reach or already right. */
	private static DiffIndex.@Nullable Target target(Minecraft mc) {
		DiffIndex index = HologramState.index();
		if (index == null || mc.level == null || !(mc.hitResult instanceof BlockHitResult hit) || hit.getType() != HitResult.Type.BLOCK) {
			return null;
		}
		BlockPos pos = hit.getBlockPos();
		if (!mc.level.getBlockState(pos).canBeReplaced()) { // grass and the like give way to the placed block
			pos = pos.relative(hit.getDirection());
		}
		return index.targetAt(pos, HologramState.layer(), HologramState.upTo());
	}
}
