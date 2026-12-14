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
import net.minecraft.client.Minecraft;

/** Off-thread schematic loading. Only the newest request (and only inside the same level) is ever applied. */
public final class SchematicLoads {
	private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(r -> {
		Thread t = new Thread(r, "vibebuilder-load");
		t.setDaemon(true);
		return t;
	});
	private static final AtomicInteger GENERATION = new AtomicInteger();

	private SchematicLoads() {}

	/** Drops every load still in flight; called on level change. */
	public static void cancelAll() {
		GENERATION.incrementAndGet();
	}

	/** Loads on the worker thread, then runs {@code onDone} on the client thread if nothing newer superseded it. */
	public static void loadAsync(Path file, Consumer<LoadResult> onDone) {
		int generation = GENERATION.incrementAndGet();
		Minecraft mc = Minecraft.getInstance();
		EXECUTOR.execute(() -> {
			LoadResult result;
			try {
				result = SchematicLoader.load(file);
			} catch (RuntimeException e) {
				VibeBuilder.LOGGER.warn("Loading {} failed", file, e);
				result = new Failed("unexpected error: " + e);
			}
			LoadResult done = result;
			mc.execute(() -> {
				if (generation == GENERATION.get() && mc.level != null) {
					onDone.accept(done);
				}
			});
		});
	}
}
