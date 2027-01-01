package dev.vibebuilder.client.library;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import java.nio.file.Path;
import java.util.List;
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

	/** Named "library" and "turn", not as before: a new name drops the saved K and R, which clash with Iris and vanilla. */
	public static final KeyMapping OPEN_LIBRARY = key("library", InputConstants.KEY_J);
	private static final KeyMapping REVEAL = key("reveal", InputConstants.KEY_V);
	private static final KeyMapping LAYER_UP = key("layer_up", InputConstants.KEY_PAGEUP);
	private static final KeyMapping LAYER_DOWN = key("layer_down", InputConstants.KEY_PAGEDOWN);
	public static final KeyMapping SHAVE_LAYERS = key("shave_layers", InputConstants.KEY_LALT);
	public static final KeyMapping ROTATE = key("turn", InputConstants.KEY_Z);
	public static final KeyMapping MIRROR = key("mirror", InputConstants.KEY_M);
	private static final KeyMapping NUDGE_FORWARD = key("nudge_forward", InputConstants.KEY_UP);
	private static final KeyMapping NUDGE_BACK = key("nudge_back", InputConstants.KEY_DOWN);
	private static final KeyMapping NUDGE_LEFT = key("nudge_left", InputConstants.KEY_LEFT);
	private static final KeyMapping NUDGE_RIGHT = key("nudge_right", InputConstants.KEY_RIGHT);
	private static final KeyMapping NUDGE_UP = key("nudge_up", InputConstants.KEY_HOME);
	private static final KeyMapping NUDGE_DOWN = key("nudge_down", InputConstants.KEY_END);
	public static final KeyMapping LOCK = key("lock", InputConstants.KEY_RETURN);
	public static final KeyMapping USE_NEWEST = key("use_newest", InputConstants.KEY_Y);
	public static final KeyMapping CLEAR = key("clear", InputConstants.KEY_DELETE);
	public static final KeyMapping HIDE = key("hide", InputConstants.KEY_H);
	public static final KeyMapping COMPACT = key("compact", InputConstants.KEY_N);
	public static final KeyMapping OPACITY = key("opacity", InputConstants.KEY_GRAVE);
	public static final KeyMapping AUTO_PICK = key("auto_pick", InputConstants.KEY_F7);
	public static final KeyMapping ONLY_HELD = key("only_held", InputConstants.KEY_F8);
	public static final KeyMapping ALIGN = key("align", InputConstants.KEY_U);
	public static final KeyMapping FOLLOW = key("follow", InputConstants.KEY_BACKSPACE);
	/** Forward, left, back, right. */
	public static final List<KeyMapping> NUDGES = List.of(NUDGE_FORWARD, NUDGE_LEFT, NUDGE_BACK, NUDGE_RIGHT);

	/** Percent per scroll notch. */
	private static final int OPACITY_STEP = 5;
	private static final int CLEAR_TICKS = 20;
	/** Blocks per nudge with the shave key held. */
	public static final int BIG_NUDGE = 10;

	/** True from a fresh activation until the first nudge, the follow key or a lock: the held block follows the crosshair. */
	private static boolean follow;
	private static boolean clearWasDown;
	/** Ticks the clear key has been held on a locked hologram; -1 while this press does not count. */
	private static int clearTicks = -1;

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

	public static boolean following() {
		return follow;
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
		tickClear(mc);
		while (HIDE.consumeClick()) {
			HologramState.setHidden(HologramState.mode() != Mode.NONE && !HologramState.hidden());
		}
		while (COMPACT.consumeClick()) {
			PlacementStore.setCompactPanel(!PlacementStore.compactPanel());
		}
		while (ONLY_HELD.consumeClick()) {
			if (HologramState.mode() == Mode.LOCKED) {
				HologramState.setOnlyHeld(!HologramState.onlyHeld());
				mc.gui.hud.setOverlayMessage(Component.translatable(HologramState.onlyHeld() ? "vibebuilder.only_held.on" : "vibebuilder.only_held.off"), false);
			}
		}
		while (AUTO_PICK.consumeClick()) {
			PlacementStore.setAutoPick(!PlacementStore.autoPick());
			mc.gui.hud.setOverlayMessage(autoPickText(), false);
		}
		while (LOCK.consumeClick()) {
			toggleLock();
		}
		while (ROTATE.consumeClick()) {
			Placement.Align align = PlacementStore.align();
			edit(p -> p.rotatedClockwise().heldAt(p.held(align), align));
		}
		while (MIRROR.consumeClick()) {
			edit(Placement::cycledMirror);
		}
		while (ALIGN.consumeClick()) {
			if (HologramState.mode() == Mode.PLACING) {
				PlacementStore.setAlign(PlacementStore.align().next());
			}
		}
		while (FOLLOW.consumeClick()) {
			follow = !follow && HologramState.mode() == Mode.PLACING;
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
		if (HologramState.tickLayerAdvance()) {
			PlacementStore.remember();
			mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.layers.done", layersText()), false);
		}
		// last, so an edit made this tick restarts the wait
		HologramState.tickPreview(mc.player.position());
	}

	/** Scroll with the opacity key held, or with the shave key: layers when locked, height when placing. True when used, so the hotbar must not move. */
	public static boolean onScroll(int wheelY) {
		Schematic s = HologramState.schematic();
		if (wheelY == 0 || s == null || HologramState.mode() == Mode.NONE) {
			return false;
		}
		if (OPACITY.isDown()) {
			PlacementStore.setOpacity(PlacementStore.opacity() + Integer.signum(wheelY) * OPACITY_STEP);
			Minecraft.getInstance().gui.hud.setOverlayMessage(opacityText(), false);
			return true;
		}
		if (!SHAVE_LAYERS.isDown()) {
			return false;
		}
		if (HologramState.mode() == Mode.PLACING) {
			nudge(0, Integer.signum(wheelY), 0);
			return true;
		}
		HologramState.shaveLayers(Integer.signum(wheelY));
		PlacementStore.remember();
		Minecraft.getInstance().gui.hud.setOverlayMessage(layersText(), false);
		return true;
	}

	public static Component autoPickText() {
		return Component.translatable(PlacementStore.autoPick() ? "vibebuilder.auto_pick.on" : "vibebuilder.auto_pick.off");
	}

	public static Component opacityText() {
		return Component.translatable("vibebuilder.opacity", PlacementStore.opacity());
	}

	/** "Layers 1 to 5 of 20", "Layer 5 of 20" or "All 20 layers". */
	public static Component layersText() {
		Schematic s = HologramState.schematic();
		int height = s == null ? 0 : s.height();
		OptionalInt layer = HologramState.layer();
		if (layer.isEmpty()) {
			return Component.translatable("vibebuilder.layers.all", height);
		}
		return Component.translatable(HologramState.upTo() && layer.getAsInt() > 0 ? "vibebuilder.layers.up_to" : "vibebuilder.layers.single",
			layer.getAsInt() + 1, height);
	}

	/** Removes the hologram and forgets where it was. */
	public static void clear() {
		HologramState.clear();
		PlacementStore.forgetActive();
	}

	/** How far the clear key has been held, 0 to 1. */
	public static float clearProgress() {
		return Math.max(0, clearTicks) / (float) CLEAR_TICKS;
	}

	/** A tap cancels placing; a locked hologram needs the key held, and a press that cancelled never goes on to clear. */
	private static void tickClear(Minecraft mc) {
		boolean down = CLEAR.isDown();
		if (down && !clearWasDown) {
			if (HologramState.mode() == Mode.PLACING) {
				follow = false;
				SchematicLoads.cancelAll();
				HologramState.clear();
				Library.restoreActive();
				mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.placing.cancelled"), false);
			} else if (HologramState.mode() == Mode.LOCKED) {
				clearTicks = 0;
			}
		}
		clearWasDown = down;
		if (!down || HologramState.mode() != Mode.LOCKED) {
			clearTicks = -1;
		} else if (clearTicks >= 0 && ++clearTicks >= CLEAR_TICKS) {
			clearTicks = -1;
			clear();
			mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.hologram.cleared"), false);
		}
	}

	private static void followCrosshair(Minecraft mc) {
		Placement p = HologramState.placement();
		if (!follow || p == null || HologramState.mode() != Mode.PLACING) {
			return;
		}
		BlockPos aim = Library.aim(mc);
		if (aim != null && !aim.equals(p.held(PlacementStore.align()))) {
			HologramState.setPlacement(p.heldAt(aim, PlacementStore.align()));
		}
	}

	private static void useNewest(Minecraft mc) {
		Path file = FolderWatcher.takePending();
		if (file == null) {
			mc.gui.hud.setOverlayMessage(Component.translatable("vibebuilder.watch.none"), false);
		} else {
			Library.activate(file);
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
		HologramState.setPlacement(change.apply(p));
	}

	/** Fine-tuning by hand: the hologram stops following. */
	private static void nudge(int dx, int dy, int dz) {
		int by = SHAVE_LAYERS.isDown() && dy == 0 ? BIG_NUDGE : 1;
		if (HologramState.mode() == Mode.PLACING) {
			follow = false;
		}
		edit(p -> p.nudged(dx * by, dy, dz * by));
	}

	private static void setLayer(OptionalInt layer) {
		if (HologramState.mode() == Mode.NONE) {
			return;
		}
		HologramState.setLayer(layer, false);
		PlacementStore.remember();
	}
}
