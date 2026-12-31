package dev.vibebuilder.client.library;

import dev.vibebuilder.VibeBuilder;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.library.SchematicLoader.Failed;
import dev.vibebuilder.library.SchematicLoader.Loaded;
import dev.vibebuilder.library.SchematicNames;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Stream;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import org.jspecify.annotations.Nullable;

/** The schematics folder and the one way a file becomes the active hologram. CLIENT THREAD ONLY. */
public final class Library {
	public record Entry(Path file, String name, long size, FileTime modified) {}

	private static final String EXTENSION = ".schem";
	/** Far beyond a player's reach: a big build is easier to aim from a distance. */
	private static final double AIM_REACH = 96;

	private Library() {}

	public static Path root() {
		return FabricLoader.getInstance().getGameDir().toAbsolutePath().normalize().resolve("schematics");
	}

	public static Path vibeDir() {
		return root().resolve("vibe");
	}

	/** Path relative to the schematics folder with '/' separators; the absolute path if it lies outside. */
	public static String relative(Path file) {
		Path abs = file.toAbsolutePath().normalize();
		Path r = root();
		return (abs.startsWith(r) ? r.relativize(abs) : abs).toString().replace('\\', '/');
	}

	/** Resolves a stored name back to a file inside the schematics folder; null for anything else. */
	public static @Nullable Path resolve(String rel) {
		Path r = root();
		Path p = r.resolve(rel).normalize();
		return p.startsWith(r) && p.getFileName() != null && p.getFileName().toString().endsWith(EXTENSION) ? p : null;
	}

	/** Every .schem under the schematics folder, newest first. */
	public static List<Entry> list() {
		Path r = root();
		if (!Files.isDirectory(r)) {
			return List.of();
		}
		try (Stream<Path> walk = Files.walk(r)) {
			return walk.filter(p -> p.getFileName().toString().endsWith(EXTENSION) && Files.isRegularFile(p))
				.map(Library::entry)
				.flatMap(Stream::ofNullable)
				.sorted(Comparator.comparing(Entry::modified).reversed())
				.toList();
		} catch (IOException | RuntimeException e) {
			VibeBuilder.LOGGER.warn("Could not list {}", r, e);
			return List.of();
		}
	}

	private static @Nullable Entry entry(Path p) {
		try {
			return new Entry(p, relative(p), Files.size(p), Files.getLastModifiedTime(p));
		} catch (IOException e) {
			return null;
		}
	}

	/** Loads off-thread, then makes the file the active hologram; a failure goes to the action bar. */
	public static void activate(Path file) {
		SchematicLoads.loadAsync(file, result -> {
			switch (result) {
				case Loaded loaded -> apply(file, loaded.schematic());
				case Failed failed -> Minecraft.getInstance().gui.hud.setOverlayMessage(
					Component.translatable("vibebuilder.load.failed", failed.reason()), false);
			}
		});
	}

	/** Makes an already loaded file the active hologram, instead of anything still loading. */
	static void place(Path file, Schematic s) {
		SchematicLoads.cancelAll();
		apply(file, s);
	}

	/** Renames within the same folder, along with its saved placements. Returns the translation key of what went wrong. */
	static @Nullable String rename(Entry entry, String name) {
		if (!SchematicNames.valid(name)) {
			return "vibebuilder.rename.invalid";
		}
		try {
			Path target = entry.file().resolveSibling(name + EXTENSION);
			if (Files.exists(target)) {
				return "vibebuilder.rename.exists";
			}
			Files.move(entry.file(), target);
			FolderWatcher.ignoreNext(target);
			PlacementStore.renamed(entry.name(), relative(target));
			HologramState.renamed(entry.file(), target);
			return null;
		} catch (IOException | RuntimeException e) {
			VibeBuilder.LOGGER.warn("Could not rename {}", entry.file(), e);
			return "vibebuilder.rename.failed";
		}
	}

	/** Deletes the file. False when that failed. */
	static boolean delete(Entry entry) {
		try {
			Files.deleteIfExists(entry.file());
			return true;
		} catch (IOException | RuntimeException e) {
			VibeBuilder.LOGGER.warn("Could not delete {}", entry.file(), e);
			return false;
		}
	}

	/** Brings back this world's last locked hologram, if there is one. */
	public static void restoreActive() {
		String active = PlacementStore.activeFile();
		Path file = active == null ? null : resolve(active);
		if (file != null && Files.isRegularFile(file)) {
			activate(file);
		}
	}

	private static void apply(Path file, Schematic s) {
		PlacementStore.Saved saved = PlacementStore.saved(relative(file));
		if (saved != null) {
			Placement p = new Placement(saved.origin(), saved.rotation(), saved.mirror(), s.width(), s.height(), s.length());
			HologramState.activate(file, s, p, saved.locked() ? Mode.LOCKED : Mode.PLACING);
			HologramState.setLayer(saved.layer(), saved.upTo());
			saved.pins().forEach(HologramState::togglePin);
			PlacementControls.setFollow(false);
			PlacementStore.remember(); // now the active one: the file to bring back at the next login
			return;
		}
		Minecraft mc = Minecraft.getInstance();
		BlockPos aim = aim(mc);
		BlockPos at = aim != null ? aim : mc.player == null ? BlockPos.ZERO : mc.player.blockPosition();
		Placement p = new Placement(at, Rotation.NONE, Mirror.NONE, s.width(), s.height(), s.length()).heldAt(at, PlacementStore.align());
		HologramState.activate(file, s, p, Mode.PLACING);
		PlacementControls.setFollow(true);
	}

	/** The block in front of the face you look at, however far within {@link #AIM_REACH}; null when you look at none. */
	static @Nullable BlockPos aim(Minecraft mc) {
		return mc.player != null && mc.player.pick(AIM_REACH, 1, false) instanceof BlockHitResult hit && hit.getType() == HitResult.Type.BLOCK
			? hit.getBlockPos().relative(hit.getDirection()) : null;
	}
}
