package dev.vibebuilder.client;

import dev.vibebuilder.client.library.LibraryScreen;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.command.v2.ClientCommands;
import net.minecraft.client.Minecraft;

/** Client-side {@code /vibe} commands. */
final class VibeCommands {
	private VibeCommands() {}

	static void register() {
		ClientCommandRegistrationCallback.EVENT.register((dispatcher, context) -> dispatcher.register(
			ClientCommands.literal("vibe").then(ClientCommands.literal("library").executes(c -> {
				Minecraft mc = c.getSource().getClient();
				// The chat screen is still open while a command runs, so open ours on the next tick.
				mc.schedule(() -> mc.gui.setScreen(new LibraryScreen()));
				return 1;
			}))));
	}
}
