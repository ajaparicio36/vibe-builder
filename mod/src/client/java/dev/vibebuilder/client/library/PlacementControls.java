package dev.vibebuilder.client.library;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.OptionalInt;
import java.util.function.UnaryOperator;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;

/** Key mappings and what they do to the hologram. Runs from the client tick, only while no screen is open. */
public final class PlacementControls {
	private static final KeyMapping.Category CATEGORY = KeyMapping.Category.register(Identifier.fromNamespaceAndPath("vibebuilder", "main"));

	public static final KeyMapping OPEN_LIBRARY = key("open_library", InputConstants.KEY_K);
	private static final KeyMapping REVEAL = key("reveal", InputConstants.KEY_V);
	private static final KeyMapping LAYER_UP = key("layer_up", InputConstants.KEY_PAGEUP);
	private static final KeyMapping LAYER_DOWN = key("layer_down", InputConstants.KEY_PAGEDOWN);
	private static final KeyMapping SHAVE_LAYERS = key("shave_layers", InputConstants.KEY_LALT);
	private static final KeyMapping ROTATE = key("rotate", InputConstants.KEY_R);
	private static final KeyMapping MIRROR = key("mirror", InputConstants.KEY_M);
	private static final KeyMapping NUDGE_FORWARD = key("nudge_forward", InputConstants.KEY_UP);
	private static final KeyMapping NUDGE_BACK = key("nudge_back", InputConstants.KEY_DOWN);
	private static final KeyMapping NUDGE_LEFT = key("nudge_left", InputConstants.KEY_LEFT);
	private static final KeyMapping NUDGE_RIGHT = key("nudge_right", InputConstants.KEY_RIGHT);
	private static final KeyMapping NUDGE_UP = key("nudge_up", InputConstants.KEY_HOME);
	private static final KeyMapping NUDGE_DOWN = key("nudge_down", InputConstants.KEY_END);
	private static final KeyMapping LOCK = key("lock", InputConstants.KEY_RETURN);
	public static final KeyMapping USE_NEWEST = key("use_newest", InputConstants.KEY_Y);

	/** True from a fresh activation until the first nudge, rotate, mirror or lock: the origin follows the crosshair. */
	private static boolean follow;

	private PlacementControls() {}

	/** Registers a mapping under the shared Vibe Builder category; other client features use this too. */
	public static KeyMapping key(String name, int code) {
		return KeyMappingHelper.registerKeyMapping(new KeyMapping("key.vibebuilder." + name, code, CATEGORY));
	}

	/** Forces the key class to load so every mapping is registered before the options file is read. */
	public static void register() {}

	public static void setFollow(boolean on) {
		follow = on;
	}

	public static void tick(Minecraft mc) {
		if (mc.gui.screen() != null || mc.player == null || mc.level == null) {
			return;
		}
		HologramState.setReveal(REVEAL.isDown());
		followCrosshair(mc);
		while (OPEN_LIBRARY.consumeClick()) {
			mc.gui.setScreen(new LibraryScreen());
		}
		while (USE_NEWEST.consumeClick()) {
			useNewest(mc);
		}
		while (LOCK.consumeClick()) {
			toggleLock();
		}
		while (ROTATE.consumeClick()) {
			edit(Placement::rotatedClockwise);
		}
		while (MIRROR.consumeClick()) {
			edit(Placement::cycledMirror);
		}
		Direction forward = mc.player.getDirection();
		Direction right = forward.getClockWise();
		while (NUDGE_FORWARD.consumeClick()) {
			nudge(forward.getStepX(), 0, forward.getStepZ());
		}
		while (NUDGE_BACK.consumeClick()) {
			nudge(-forward.getStepX(), 0, -forward.getStepZ());
		}
		while (NUDGE_RIGHT.consumeClick()) {
			nudge(right.getStepX(), 0, right.getStepZ());
		}
		while (NUDGE_LEFT.consumeClick()) {
			nudge(-right.getStepX(), 0, -right.getStepZ());
		}
		while (NUDGE_UP.consumeClick()) {
			nudge(0, 1, 0);
		}
		while (NUDGE_DOWN.consumeClick()) {
			nudge(0, -1, 0);
		}
		while (LAYER_UP.consumeClick()) {
			OptionalInt layer = HologramState.layer();
			setLayer(layer.isPresent() ? OptionalInt.of(layer.getAsInt() + 1) : OptionalInt.of(0));
		}
		while (LAYER_DOWN.consumeClick()) {
			OptionalInt layer = HologramState.layer();
			if (layer.isPresent()) {
				setLayer(layer.getAsInt() == 0 ? OptionalInt.empty() : OptionalInt.of(layer.getAsInt() - 1));
			}
		}
		// last, so an edit made this tick restarts the wait
		HologramState.tickPreview(mc.player.position());
	}

	/** Scroll with the shave key held on a locked hologram; true when it was used, so the hotbar must not move. */
	public static boolean onScroll(int wheelY) {
		Schematic s = HologramState.schematic();
		if (wheelY == 0 || s == null || HologramState.mode() != Mode.LOCKED || !SHAVE_LAYERS.isDown()) {
			return false;
		}
		HologramState.shaveLayers(Integer.signum(wheelY));
		PlacementStore.remember();
		OptionalInt layer = HologramState.layer();
		Minecraft.getInstance().gui.hud.setOverlayMessage(layer.isPresent()
			? Component.translatable("vibebuilder.layers.up_to", layer.getAsInt() + 1, s.height())
			: Component.translatable("vibebuilder.layers.all"), false);
		return true;
	}

	private static void followCrosshair(Minecraft mc) {
		Placement p = HologramState.placement();
		if (!follow || p == null || HologramState.mode() != Mode.PLACING) {
			return;
		}
		BlockPos origin = Library.crosshairOrigin(mc);
		if (!origin.equals(p.origin())) {
			HologramState.setPlacement(p.withOrigin(origin));
		}
	}

	private static void useNewest(Minecraft mc) {
		Path file = FolderWatcher.takePending();
		if (file == null) {
			mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.watch.none"), false);
		} else {
			Library.activate(file, null);
		}
	}

	private static void toggleLock() {
		Mode mode = HologramState.mode();
		if (mode == Mode.PLACING) {
			follow = false;
			HologramState.setMode(Mode.LOCKED);
			PlacementStore.remember();
			PlacementStore.flush();
		} else if (mode == Mode.LOCKED) {
			HologramState.setMode(Mode.PLACING);
		}
	}

	/** Rotate, mirror and nudge only edit a placement that is still being placed. */
	private static void edit(UnaryOperator<Placement> change) {
		Placement p = HologramState.placement();
		if (p == null || HologramState.mode() != Mode.PLACING) {
			return;
		}
		follow = false;
		HologramState.setPlacement(change.apply(p));
	}

	private static void nudge(int dx, int dy, int dz) {
		edit(p -> p.nudged(dx, dy, dz));
	}

	private static void setLayer(OptionalInt layer) {
		if (HologramState.mode() == Mode.NONE) {
			return;
		}
		HologramState.setLayer(layer, false);
		PlacementStore.remember();
	}
}
