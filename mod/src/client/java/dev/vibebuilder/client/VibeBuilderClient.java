package dev.vibebuilder.client;

import dev.vibebuilder.client.hologram.AutoPick;
import dev.vibebuilder.client.hologram.HologramRenderer;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.client.hud.HudPanel;
import dev.vibebuilder.client.library.FolderWatcher;
import dev.vibebuilder.client.library.Library;
import dev.vibebuilder.client.library.PlacementControls;
import dev.vibebuilder.client.library.PreviewRenderer;
import dev.vibebuilder.client.library.SchematicLoads;
import dev.vibebuilder.client.materials.Materials;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.library.Instances;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import org.jspecify.annotations.Nullable;

public class VibeBuilderClient implements ClientModInitializer {
	private static @Nullable ClientLevel lastLevel;

	@Override
	public void onInitializeClient() {
		Instances.register(FabricLoader.getInstance().getGameDir(), SharedConstants.getCurrentVersion().name(),
			SharedConstants.getCurrentVersion().dataVersion().version());
		PlacementControls.register();
		VibeCommands.register();
		FolderWatcher.start();
		HologramRenderer.register();
		Materials.register();
		HudPanel.register();
		PreviewRenderer.register();
		ClientLifecycleEvents.CLIENT_STOPPING.register(mc -> PlacementStore.flush());
		ClientTickEvents.END_CLIENT_TICK.register(mc -> {
			onLevel(mc, mc.level);
			PlacementStore.tick();
			PlacementControls.tick(mc);
			AutoPick.tick(mc);
		});
	}

	/**
	 * Called every tick, only a real change does anything. Not from Fabric's level-change event: at login that fires
	 * before the player exists, so {@code getCurrentServer()} is null and nothing could be saved or restored.
	 */
	private static void onLevel(Minecraft mc, @Nullable ClientLevel level) {
		if (level == lastLevel) {
			return;
		}
		lastLevel = level;
		PlacementStore.switchLevel(mc, level);
		HologramState.clear();
		SchematicLoads.cancelAll();
		FolderWatcher.clearPending();
		PlacementControls.setFollow(false);
		if (level != null) {
			Library.restoreActive();
		}
	}
}
