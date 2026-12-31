package dev.vibebuilder.client.library;

import dev.vibebuilder.VibeBuilder;
import java.io.IOException;
import java.nio.file.ClosedWatchServiceException;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardWatchEventKinds;
import java.nio.file.WatchEvent;
import java.nio.file.WatchKey;
import java.nio.file.WatchService;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.components.toasts.SystemToast;
import net.minecraft.network.chat.Component;
import org.jspecify.annotations.Nullable;

/**
 * Watches {@code schematics/vibe/} for new or changed .schem files and offers the newest one through a toast.
 * The watcher thread never touches shared state; it hands each settled file to the client thread.
 */
public final class FolderWatcher {
	private static final long DEBOUNCE_MS = 500;
	private static final long RETRY_MS = 5000;

	private static @Nullable Path pending;

	/** Files this game is about to write itself, so they need no toast; client thread only. */
	private static final Set<Path> OWN = new HashSet<>();

	private FolderWatcher() {}

	/** Skips the toast for {@code file} the next time it shows up in the watched folder. */
	static void ignoreNext(Path file) {
		if (Library.vibeDir().equals(file.getParent())) {
			OWN.add(file);
		}
	}

	public static void start() {
		Thread t = new Thread(FolderWatcher::run, "vibebuilder-watch");
		t.setDaemon(true);
		t.start();
	}

	/** The newest watched file, once; client thread only. */
	public static @Nullable Path takePending() {
		Path p = pending;
		pending = null;
		return p;
	}

	public static void clearPending() {
		pending = null;
	}

	private static void run() {
		while (true) {
			try {
				watch();
			} catch (InterruptedException e) {
				return;
			} catch (IOException | RuntimeException e) {
				VibeBuilder.LOGGER.warn("Schematic folder watcher stopped, retrying", e);
			}
			try {
				Thread.sleep(RETRY_MS);
			} catch (InterruptedException e) {
				return;
			}
		}
	}

	private static void watch() throws IOException, InterruptedException {
		Path dir = Library.vibeDir();
		Files.createDirectories(dir);
		try (WatchService ws = FileSystems.getDefault().newWatchService()) {
			dir.register(ws, StandardWatchEventKinds.ENTRY_CREATE, StandardWatchEventKinds.ENTRY_MODIFY);
			Map<Path, Long> due = new HashMap<>();
			while (true) {
				WatchKey key = due.isEmpty() ? ws.take() : ws.poll(untilNextDeadline(due), TimeUnit.MILLISECONDS);
				if (key != null) {
					for (WatchEvent<?> event : key.pollEvents()) {
						try {
							if (event.kind() != StandardWatchEventKinds.OVERFLOW && event.context() instanceof Path name
								&& name.toString().endsWith(".schem")) {
								due.put(dir.resolve(name), System.currentTimeMillis() + DEBOUNCE_MS);
							}
						} catch (RuntimeException e) {
							VibeBuilder.LOGGER.warn("Ignoring bad watch event", e);
						}
					}
					key.reset();
				}
				fireDue(due);
			}
		} catch (ClosedWatchServiceException e) {
			throw new IOException(e);
		}
	}

	private static long untilNextDeadline(Map<Path, Long> due) {
		long next = Long.MAX_VALUE;
		for (long deadline : due.values()) {
			next = Math.min(next, deadline);
		}
		return Math.max(1, next - System.currentTimeMillis());
	}

	private static void fireDue(Map<Path, Long> due) {
		long now = System.currentTimeMillis();
		Iterator<Map.Entry<Path, Long>> it = due.entrySet().iterator();
		while (it.hasNext()) {
			Map.Entry<Path, Long> e = it.next();
			if (e.getValue() <= now) {
				it.remove();
				Path file = e.getKey();
				Minecraft mc = Minecraft.getInstance();
				mc.execute(() -> offer(mc, file));
			}
		}
	}

	private static void offer(Minecraft mc, Path file) {
		if (OWN.remove(file) || mc.level == null || !Files.isRegularFile(file)) {
			return;
		}
		pending = file;
		SystemToast.addOrUpdate(mc.gui.toastManager(), new SystemToast.SystemToastId(),
			Component.translatable("vibebuilder.toast.new_schematic", Library.relative(file)),
			Component.translatable("vibebuilder.toast.use_hint", PlacementControls.USE_NEWEST.getTranslatedKeyMessage()));
	}
}
