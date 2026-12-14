package dev.vibebuilder.paste;

import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.util.UUID;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerLifecycleEvents;
import net.fabricmc.fabric.api.event.lifecycle.v1.ServerTickEvents;
import net.minecraft.network.chat.Component;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.server.permissions.Permissions;
import net.minecraft.world.level.GameType;
import org.jspecify.annotations.Nullable;

/** Glue between the server and {@link PasteService}: checks, tick loop, messages. Server thread only. */
public final class PasteServer {
	private static final int PROGRESS_EVERY_TICKS = 20;

	private static @Nullable PasteService service;

	private PasteServer() {}

	public static void register() {
		ServerTickEvents.END_SERVER_TICK.register(PasteServer::tick);
		ServerLifecycleEvents.SERVER_STOPPING.register(server -> {
			if (service != null) {
				service.abortAll(dim -> sinkFor(server, dim));
			}
			service = null;
		});
	}

	/** Safe to call from any thread; the work runs on the server thread. */
	public static void requestPaste(MinecraftServer server, UUID player, Schematic s, Placement p) {
		server.execute(() -> {
			ServerPlayer sp = server.getPlayerList().getPlayer(player);
			if (sp == null) {
				return;
			}
			PasteService.Request req = new PasteService.Request(
				player, s, p,
				sp.gameMode() == GameType.CREATIVE,
				sp.permissions().hasPermission(Permissions.COMMANDS_GAMEMASTER));
			tell(sp, service().start(req, new ServerLevelSink(sp.level())));
		});
	}

	/** Safe to call from any thread; the work runs on the server thread. */
	public static void requestUndo(MinecraftServer server, UUID player) {
		server.execute(() -> {
			ServerPlayer sp = server.getPlayerList().getPlayer(player);
			if (sp != null) {
				tell(sp, service().undo(player, dim -> sinkFor(server, dim)));
			}
		});
	}

	private static PasteService service() {
		if (service == null) {
			service = new PasteService();
		}
		return service;
	}

	private static void tick(MinecraftServer server) {
		PasteService svc = service;
		if (svc == null) {
			return;
		}
		svc.tick(dim -> sinkFor(server, dim));
		PasteService.Completion c;
		while ((c = svc.takeCompletion()) != null) {
			ServerPlayer sp = server.getPlayerList().getPlayer(c.player());
			if (sp != null) {
				sp.sendSystemMessage(Component.translatable(c.key(), c.args()));
			}
		}
		PasteService.Progress prog = svc.progress();
		if (prog != null && server.getTickCount() % PROGRESS_EVERY_TICKS == 0) {
			ServerPlayer sp = server.getPlayerList().getPlayer(prog.player());
			if (sp != null) {
				sp.sendOverlayMessage(Component.translatable("vibebuilder.paste.progress", prog.name(), prog.percent()));
			}
		}
	}

	private static @Nullable BlockSink sinkFor(MinecraftServer server, String dimension) {
		for (ServerLevel level : server.getAllLevels()) {
			if (level.dimension().identifier().toString().equals(dimension)) {
				return new ServerLevelSink(level);
			}
		}
		return null;
	}

	private static void tell(ServerPlayer sp, PasteService.Result r) {
		sp.sendSystemMessage(Component.translatable(r.key(), r.args()));
	}
}
