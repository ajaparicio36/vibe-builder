package dev.vibebuilder.client.materials;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.library.PlacementControls;
import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.library.Schematic;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.toasts.SystemToast;
import net.minecraft.network.chat.Component;
import org.jspecify.annotations.Nullable;

/** The materials key and the build-complete toast. Client thread only. */
public final class Materials {
	public static final KeyMapping OPEN = PlacementControls.key("open_materials", InputConstants.KEY_B);
	private static final SystemToast.SystemToastId TOAST = new SystemToast.SystemToastId();

	private static @Nullable DiffIndex watched;
	/** The watched index has been seen built with blocks still to place; only then does reaching zero mean "finished". */
	private static boolean sawIncomplete;

	private Materials() {}

	public static void register() {
		ClientTickEvents.END_CLIENT_TICK.register(Materials::tick);
	}

	private static void tick(Minecraft mc) {
		toast(mc);
		while (OPEN.consumeClick()) {
			if (mc.gui.screen() != null || mc.player == null) {
				continue;
			}
			DiffIndex idx = HologramState.index();
			if (idx != null && HologramState.mode() == Mode.LOCKED) {
				mc.gui.setScreen(new MaterialsScreen());
			} else {
				mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.materials.none"), false);
			}
		}
	}

	private static void toast(Minecraft mc) {
		DiffIndex idx = HologramState.index();
		if (idx != watched) {
			watched = idx;
			sawIncomplete = false;
		}
		if (idx == null || HologramState.mode() != Mode.LOCKED || !idx.built()) {
			return;
		}
		if (idx.missing() + idx.wrong() > 0) {
			sawIncomplete = true;
		} else if (sawIncomplete) {
			sawIncomplete = false;
			Schematic s = HologramState.schematic();
			SystemToast.addOrUpdate(mc.gui.toastManager(), TOAST,
				Component.translatable("vibebuilder.toast.build_complete", s == null ? "" : s.name()),
				Component.translatable("vibebuilder.toast.build_complete_body"));
		}
	}
}
