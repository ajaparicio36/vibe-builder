package dev.vibebuilder.client;

import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.client.library.LibraryScreen;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.paste.PasteServer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.fabricmc.fabric.api.client.command.v2.FabricClientCommandSource;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;

/** Client-side {@code /vibe} commands: library, paste, undo, clear. */
final class VibeCommands {
	private VibeCommands() {}

	static void register() {
		ClientCommandRegistrationCallback.EVENT.register((dispatcher, context) -> dispatcher.register(
			ClientCommands.literal("vibe")
				.then(ClientCommands.literal("library").executes(c -> {
					Minecraft mc = c.getSource().getClient();
					// The chat screen is still open while a command runs, so open ours on the next tick.
					mc.schedule(() -> mc.gui.setScreen(new LibraryScreen()));
					return 1;
				}))
				.then(ClientCommands.literal("paste").executes(c -> paste(c.getSource())))
				.then(ClientCommands.literal("undo").executes(c -> undo(c.getSource())))
				.then(ClientCommands.literal("clear").executes(c -> clear(c.getSource())))));
	}

	private static int paste(FabricClientCommandSource source) {
		MinecraftServer server = source.getClient().getSingleplayerServer();
		if (server == null) {
			return fail(source, "vibebuilder.paste.needs_local_world");
		}
		Schematic schematic = HologramState.schematic();
		Placement placement = HologramState.placement();
		if (HologramState.mode() != Mode.LOCKED || schematic == null || placement == null) {
			return fail(source, "vibebuilder.paste.no_hologram");
		}
		PasteServer.requestPaste(server, source.getPlayer().getUUID(), schematic, placement);
		return 1;
	}

	private static int undo(FabricClientCommandSource source) {
		MinecraftServer server = source.getClient().getSingleplayerServer();
		if (server == null) {
			return fail(source, "vibebuilder.paste.needs_local_world");
		}
		PasteServer.requestUndo(server, source.getPlayer().getUUID());
		return 1;
	}

	private static int clear(FabricClientCommandSource source) {
		HologramState.clear();
		PlacementStore.forgetActive();
		source.sendFeedback(Component.translatable("vibebuilder.hologram.cleared"));
		return 1;
	}

	private static int fail(FabricClientCommandSource source, String key) {
		source.sendError(Component.translatable(key));
		return 0;
	}
}
