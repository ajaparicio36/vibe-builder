package dev.vibebuilder.client;

import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.paste.PasteServer;
import net.minecraft.client.Minecraft;
import net.minecraft.server.MinecraftServer;
import org.jspecify.annotations.Nullable;

/** Paste and undo, for the commands and the materials screen. The server answers in chat. */
public final class PasteActions {
	private PasteActions() {}

	/** Pastes the locked hologram; returns the translation key of the reason when it cannot even be asked for. */
	public static @Nullable String paste(Minecraft mc) {
		MinecraftServer server = mc.getSingleplayerServer();
		if (server == null || mc.player == null) {
			return "vibebuilder.paste.needs_local_world";
		}
		Schematic schematic = HologramState.schematic();
		Placement placement = HologramState.placement();
		if (HologramState.mode() != Mode.LOCKED || schematic == null || placement == null) {
			return "vibebuilder.paste.no_hologram";
		}
		PasteServer.requestPaste(server, mc.player.getUUID(), schematic, placement);
		return null;
	}

	/** Undoes the last paste; returns the translation key of the reason when it cannot even be asked for. */
	public static @Nullable String undo(Minecraft mc) {
		MinecraftServer server = mc.getSingleplayerServer();
		if (server == null || mc.player == null) {
			return "vibebuilder.paste.needs_local_world";
		}
		PasteServer.requestUndo(server, mc.player.getUUID());
		return null;
	}
}
