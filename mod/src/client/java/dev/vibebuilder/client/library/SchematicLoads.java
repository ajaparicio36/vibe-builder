package dev.vibebuilder.client.library;

import dev.vibebuilder.VibeBuilder;
import dev.vibebuilder.library.SchematicLoader;
import dev.vibebuilder.library.SchematicLoader.Failed;
import dev.vibebuilder.library.SchematicLoader.LoadResult;
import java.nio.file.Path;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;
import java.util.function.Supplier;
import net.minecraft.client.Minecraft;

/**
 * Off-thread schematic loading. Only the newest request (and only inside the same level) is ever applied. Previews are
 * counted apart, so looking around in the library never drops a hologram that is still loading.
 */
public final class SchematicLoads {
	private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(r -> {
		Thread t = new Thread(r, "vibebuilder-load");
		t.setDaemon(true);
		return t;
	});
	private static final AtomicInteger GENERATION = new AtomicInteger();
	private static final AtomicInteger PREVIEW_GENERATION = new AtomicInteger();

	private SchematicLoads() {}

	/** Drops every load still in flight; called on level change. */
	public static void cancelAll() {
		GENERATION.incrementAndGet();
		cancelPreviews();
	}

	public static void cancelPreviews() {
		PREVIEW_GENERATION.incrementAndGet();
	}

	/** Loads on the worker thread, then runs {@code onDone} on the client thread if nothing newer superseded it. */
	public static void loadAsync(Path file, Consumer<LoadResult> onDone) {
		run(GENERATION, () -> load(file), onDone);
	}

	/** Same for the library's preview; {@code work} must not throw. Work superseded before it starts is skipped. */
	static <T> void previewAsync(Supplier<T> work, Consumer<T> onDone) {
		run(PREVIEW_GENERATION, work, onDone);
	}

	/** Loads on the calling thread; never throws. */
	static LoadResult load(Path file) {
		try {
			return SchematicLoader.load(file);
		} catch (RuntimeException e) {
			VibeBuilder.LOGGER.warn("Loading {} failed", file, e);
			return new Failed("unexpected error: " + e);
		}
	}

	private static <T> void run(AtomicInteger newest, Supplier<T> work, Consumer<T> onDone) {
		int generation = newest.incrementAndGet();
		Minecraft mc = Minecraft.getInstance();
		EXECUTOR.execute(() -> {
			if (generation != newest.get()) {
				return;
			}
			T done = work.get();
			mc.execute(() -> {
				if (generation == newest.get() && mc.level != null) {
					onDone.accept(done);
				}
			});
		});
	}
}
