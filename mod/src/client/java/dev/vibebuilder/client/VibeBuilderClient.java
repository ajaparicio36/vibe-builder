package dev.vibebuilder.client;

import dev.vibebuilder.client.hologram.HologramRenderer;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.client.library.FolderWatcher;
import dev.vibebuilder.client.library.Library;
import dev.vibebuilder.client.library.PlacementControls;
import dev.vibebuilder.client.library.SchematicLoads;
import dev.vibebuilder.client.materials.Materials;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.library.Instances;
import java.nio.file.Files;
import java.nio.file.Path;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLevelEvents;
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
		ClientLevelEvents.AFTER_CLIENT_LEVEL_CHANGE.register((mc, level) -> onLevel(mc, level));
		ClientLifecycleEvents.CLIENT_STOPPING.register(mc -> PlacementStore.flush());
		ClientTickEvents.END_CLIENT_TICK.register(mc -> {
			onLevel(mc, mc.level);
			PlacementStore.tick();
			PlacementControls.tick(mc);
		});
	}

	/** Idempotent: both the level-change event and the tick call it, only a real change does anything. */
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
		String active = level == null ? null : PlacementStore.activeFile();
		Path file = active == null ? null : Library.resolve(active);
		if (file != null && Files.isRegularFile(file)) {
			Library.activate(file, null);
		}
	}
}
