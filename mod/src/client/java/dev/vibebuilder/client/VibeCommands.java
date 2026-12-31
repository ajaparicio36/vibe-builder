package dev.vibebuilder.client;

import dev.vibebuilder.client.library.LibraryScreen;
import dev.vibebuilder.client.library.PlacementControls;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.fabricmc.fabric.api.client.command.v2.FabricClientCommandSource;
import net.minecraft.client.Minecraft;
import net.minecraft.network.chat.Component;
import org.jspecify.annotations.Nullable;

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
				.then(ClientCommands.literal("paste").executes(c -> report(c.getSource(), PasteActions.paste(c.getSource().getClient()))))
				.then(ClientCommands.literal("undo").executes(c -> report(c.getSource(), PasteActions.undo(c.getSource().getClient()))))
				.then(ClientCommands.literal("clear").executes(c -> clear(c.getSource())))));
	}

	/** @param error translation key of what went wrong, or null */
	private static int report(FabricClientCommandSource source, @Nullable String error) {
		if (error == null) {
			return 1;
		}
		source.sendError(Component.translatable(error));
		return 0;
	}

	private static int clear(FabricClientCommandSource source) {
		PlacementControls.clear();
		source.sendFeedback(Component.translatable("vibebuilder.hologram.cleared"));
		return 1;
	}
}
