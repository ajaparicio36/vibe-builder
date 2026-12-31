package dev.vibebuilder.client.hologram;

import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.materials.MaterialCounter;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.core.BlockPos;
import net.minecraft.world.entity.player.Inventory;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import org.jspecify.annotations.Nullable;

/**
 * While switched on, selects the hotbar slot with the block that belongs where a right click would place one. It only
 * changes the selected slot: the player still places every block. CLIENT THREAD ONLY.
 */
public final class AutoPick {
	/** The spot last switched for. Each spot switches once, so choosing another slot by hand sticks. */
	private static DiffIndex.@Nullable Target last;

	private AutoPick() {}

	public static void tick(Minecraft mc) {
		LocalPlayer player = mc.player;
		if (player == null || !PlacementStore.autoPick() || HologramState.mode() != Mode.LOCKED || HologramState.hidden()) {
			last = null;
			return;
		}
		if (mc.options.keyAttack.isDown() || player.isUsingItem()) {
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
		}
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
