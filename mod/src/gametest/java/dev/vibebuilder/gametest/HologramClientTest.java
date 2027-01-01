package dev.vibebuilder.gametest;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.hologram.HologramRenderer;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.client.library.Library;
import dev.vibebuilder.client.materials.MaterialsScreen;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Matcher;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.hologram.Placement.Align;
import java.io.IOException;
import java.nio.file.Path;
import java.util.OptionalInt;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.fabricmc.fabric.api.client.gametest.v1.world.TestWorldSave;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.phys.Vec3;

/** Drives the hologram with real key presses and scrolling. Screenshots land in build/run/clientGameTest/screenshots. */
public final class HologramClientTest implements FabricClientGameTest {
	private static final int SECOND = 20;

	@Override
	public void runTest(ClientGameTestContext ctx) {
		Path cabin;
		Path other;
		try {
			cabin = TestSchematics.cabin("cabin.schem");
			other = TestSchematics.cabin("vibe/other.schem");
		} catch (IOException e) {
			throw new AssertionError(e);
		}
		TestWorldSave save;
		try (TestSingleplayerContext world = ctx.worldBuilder().create()) {
			world.getConnection().waitForChunksRender();
			save = world.getWorldSave();
			placing(ctx, cabin);
			layers(ctx, world);
			look(ctx);
			opacity(ctx);
			autoPick(ctx, world);
			fetch(ctx, world);
			onlyHeld(ctx, world);
			panel(ctx);
			materials(ctx);
			cancelAndHide(ctx, other);
		}
		check(ctx, "cleared on the title screen", HologramState.mode() == Mode.NONE);
		try (TestSingleplayerContext world = save.open()) {
			world.getConnection().waitForChunksRender();
			ctx.waitFor(mc -> HologramState.mode() == Mode.LOCKED);
			check(ctx, "layers survive a relog", HologramState.layer().equals(OptionalInt.of(3)) && HologramState.upTo());
			check(ctx, "pins survive a relog", HologramState.pins().size() == 1);
			ctx.takeScreenshot("relog");
			clear(ctx);
		}
	}

	private static void placing(ClientGameTestContext ctx, Path file) {
		ctx.getInput().lookAt(0, 20);
		ctx.runOnClient(mc -> Library.activate(file));
		ctx.waitFor(mc -> HologramState.mode() == Mode.PLACING);
		check(ctx, "no blocks right away", HologramState.index() == null);
		ctx.takeScreenshot("placing-box");
		align(ctx);
		for (int i = 0; i < 6; i++) {
			ctx.getInput().pressKey(InputConstants.KEY_UP);
			ctx.waitTick();
		}
		ctx.waitTicks(SECOND + 5);
		check(ctx, "blocks after a second", HologramState.index() != null);
		ctx.takeScreenshot("placing-preview");
		ctx.getInput().pressKey(InputConstants.KEY_RETURN);
		ctx.waitFor(mc -> HologramState.mode() == Mode.LOCKED && HologramState.index() != null && HologramState.index().built());
		ctx.waitTicks(5);
		ctx.takeScreenshot("locked");
	}

	private static void align(ClientGameTestContext ctx) {
		BlockPos aim = HologramState.placement().held(Align.CORNER);
		ctx.getInput().pressKey(InputConstants.KEY_U);
		ctx.waitTicks(2);
		check(ctx, "U holds it by the middle", aim.equals(HologramState.placement().held(Align.MIDDLE)));
		ctx.getInput().pressKey(InputConstants.KEY_U);
		ctx.getInput().pressKey(InputConstants.KEY_Z);
		ctx.waitTicks(2);
		check(ctx, "Z turns around the held block", HologramState.placement().front() == Direction.WEST
			&& aim.equals(HologramState.placement().held(Align.FRONT)));
		ctx.getInput().lookAt(0, 8); // still following: the ground far away is a target too
		ctx.waitTicks(2);
		check(ctx, "follows far away", HologramState.placement().held(Align.FRONT).distManhattan(aim) > 5);
		ctx.waitTicks(SECOND + 5);
		ctx.takeScreenshot("placing-far");
		ctx.getInput().lookAt(0, 20);
		ctx.waitTicks(2);
		ctx.getInput().pressKey(InputConstants.KEY_BACKSPACE);
		ctx.getInput().lookAt(0, 30);
		ctx.waitTicks(2);
		check(ctx, "Backspace stops it", aim.equals(HologramState.placement().held(Align.FRONT)));
		ctx.getInput().holdKey(InputConstants.KEY_LALT);
		ctx.getInput().scroll(1);
		ctx.waitTick();
		check(ctx, "Alt + scroll raises it", aim.above().equals(HologramState.placement().held(Align.FRONT)));
		ctx.getInput().scroll(-1);
		ctx.getInput().pressKey(InputConstants.KEY_UP);
		ctx.waitTick();
		check(ctx, "Alt + arrow is a big step", aim.south(10).equals(HologramState.placement().held(Align.FRONT)));
		ctx.getInput().pressKey(InputConstants.KEY_DOWN);
		ctx.getInput().releaseKey(InputConstants.KEY_LALT);
		ctx.getInput().lookAt(0, 20);
		ctx.waitTick();
	}

	private static void layers(ClientGameTestContext ctx, TestSingleplayerContext world) {
		int slot = ctx.computeOnClient(mc -> mc.player.getInventory().getSelectedSlot());
		ctx.getInput().holdKey(InputConstants.KEY_LALT);
		for (int i = 0; i < 6; i++) {
			ctx.getInput().scroll(-1);
			ctx.waitTick();
		}
		ctx.getInput().releaseKey(InputConstants.KEY_LALT);
		check(ctx, "six notches leave the bottom layer", HologramState.layer().equals(OptionalInt.of(0)));
		check(ctx, "the hotbar stays", ctx.computeOnClient(mc -> mc.player.getInventory().getSelectedSlot()) == slot);
		ctx.waitTicks(3);
		ctx.takeScreenshot("one-layer");
		Placement p = HologramState.placement();
		BlockPos a = p.origin();
		world.getServer().runCommand("fill %d %d %d %d %d %d minecraft:cobblestone".formatted(
			a.getX(), a.getY(), a.getZ(), a.getX() + 6, a.getY(), a.getZ() + 6));
		ctx.waitFor(mc -> HologramState.layer().equals(OptionalInt.of(1)));
		world.getServer().runCommand("setblock %d %d %d minecraft:dirt".formatted(a.getX(), a.getY() + 1, a.getZ()));
		ctx.waitFor(mc -> HologramState.index().wrong() == 1);
		ctx.getInput().holdKey(InputConstants.KEY_LALT);
		ctx.getInput().scroll(2);
		ctx.waitTick();
		ctx.getInput().scroll(1);
		ctx.getInput().releaseKey(InputConstants.KEY_LALT);
		ctx.waitTicks(3);
		check(ctx, "scrolling up brings layers back", HologramState.layer().equals(OptionalInt.of(3)));
	}

	private static void look(ClientGameTestContext ctx) {
		BlockPos a = HologramState.placement().origin(); // its corner is dirt now
		ctx.getInput().lookAt(a.above());
		ctx.waitTicks(3);
		check(ctx, "names what a wrong block should be", HologramRenderer.lookedAt() != null
			&& HologramRenderer.lookedAt().status() == Matcher.Status.WRONG && HologramRenderer.lookedAt().state().is(Blocks.OAK_LOG));
		ctx.takeScreenshot("look-wrong");
		ctx.getInput().lookAt(a.offset(1, 1, 0));
		ctx.waitTicks(3);
		check(ctx, "names a missing block", HologramRenderer.lookedAt() != null
			&& HologramRenderer.lookedAt().status() == Matcher.Status.MISSING && HologramRenderer.lookedAt().pos().equals(a.offset(1, 1, 0)));
		ctx.takeScreenshot("look-missing");
		ctx.getInput().lookAt(0, 60);
		ctx.waitTicks(3);
		check(ctx, "nothing at your feet", HologramRenderer.lookedAt() == null);
		ctx.getInput().lookAt(0, 20);
	}

	private static void opacity(ClientGameTestContext ctx) {
		int slot = ctx.computeOnClient(mc -> mc.player.getInventory().getSelectedSlot());
		ctx.getInput().holdKey(InputConstants.KEY_GRAVE);
		for (int i = 0; i < 20; i++) {
			ctx.getInput().scroll(1);
			ctx.waitTick();
		}
		check(ctx, "scrolling up makes it solid", PlacementStore.opacity() == 100);
		ctx.waitTicks(3);
		ctx.takeScreenshot("opacity-100");
		for (int i = 0; i < 17; i++) {
			ctx.getInput().scroll(-1);
			ctx.waitTick();
		}
		ctx.waitTicks(3);
		ctx.takeScreenshot("opacity-15");
		ctx.getInput().releaseKey(InputConstants.KEY_GRAVE);
		check(ctx, "scrolling down makes it faint", PlacementStore.opacity() == 15);
		check(ctx, "layers and hotbar stay", HologramState.layer().equals(OptionalInt.of(3))
			&& ctx.computeOnClient(mc -> mc.player.getInventory().getSelectedSlot()) == slot);
		ctx.runOnClient(mc -> PlacementStore.setOpacity(45));
	}

	private static int slot(ClientGameTestContext ctx) {
		return ctx.computeOnClient(mc -> mc.player.getInventory().getSelectedSlot());
	}

	/** Looks at an exact point; the test input itself only aims at the middle of a block. */
	private static void aim(ClientGameTestContext ctx, Vec3 at) {
		Vec3 to = at.subtract(ctx.computeOnClient(mc -> mc.player.getEyePosition()));
		ctx.getInput().lookAt((float) Math.toDegrees(Math.atan2(-to.x, to.z)), (float) -Math.toDegrees(Math.atan2(to.y, Math.hypot(to.x, to.z))));
	}

	private static void autoPick(ClientGameTestContext ctx, TestSingleplayerContext world) {
		BlockPos a = HologramState.placement().origin(); // layer 1: a log on this corner (dirt for now), planks beside it
		world.getServer().runCommand("setblock %d %d %d minecraft:air".formatted(a.getX(), a.getY() + 1, a.getZ()));
		world.getServer().runCommand("item replace entity @a hotbar.4 with minecraft:oak_log 8");
		world.getServer().runCommand("item replace entity @a hotbar.6 with minecraft:oak_planks 8");
		world.getServer().runCommand("tp @a %d.5 %d %d.5 0 20".formatted(a.getX(), a.getY(), a.getZ() - 3));
		ctx.waitTicks(10);
		int start = slot(ctx);
		Vec3 log = new Vec3(a.getX() + 0.5, a.getY() + 1, a.getZ() + 0.3); // on top of the floor
		Vec3 planks = log.add(1, 0, 0);
		aim(ctx, log);
		ctx.waitTicks(5);
		check(ctx, "off at first", slot(ctx) == start);
		ctx.getInput().pressKey(InputConstants.KEY_F7);
		ctx.waitTicks(3);
		check(ctx, "switches to the log", slot(ctx) == 4);
		aim(ctx, planks);
		ctx.waitTicks(3);
		check(ctx, "switches to the planks", slot(ctx) == 6);
		ctx.takeScreenshot("auto-pick");
		ctx.getInput().pressKey(InputConstants.KEY_1);
		ctx.waitTicks(5);
		check(ctx, "a slot chosen by hand sticks", slot(ctx) == 0);
		ctx.getInput().holdMouse(InputConstants.MOUSE_BUTTON_LEFT);
		aim(ctx, log);
		ctx.waitTicks(3);
		check(ctx, "not while mining", slot(ctx) == 0);
		ctx.getInput().releaseMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.waitTicks(3);
		check(ctx, "after mining", slot(ctx) == 4);
		ctx.getInput().pressMouse(InputConstants.MOUSE_BUTTON_RIGHT);
		ctx.waitFor(mc -> HologramState.index().wrong() == 0 && HologramState.index().correct() == 50);
		ctx.getInput().pressKey(InputConstants.KEY_F7);
		// back to how the rest of the test expects it
		world.getServer().runCommand("setblock %d %d %d minecraft:dirt".formatted(a.getX(), a.getY() + 1, a.getZ()));
		world.getServer().runCommand("clear @a");
		world.getServer().runCommand("tp @a 0.5 %d 0.5 0 20".formatted(a.getY()));
		ctx.waitTicks(10);
	}

	private static boolean has(ClientGameTestContext ctx, TestSingleplayerContext world, int slot, Item item) {
		return ctx.computeOnClient(mc -> mc.player.getInventory().getItem(slot).is(item))
			&& world.getServer().computeOnServer(s -> s.getPlayerList().getPlayers().getFirst().getInventory().getItem(slot).is(item));
	}

	/** Auto-switch with the blocks in the inventory and a full hotbar: two blocks, the rest tools. */
	private static void fetch(ClientGameTestContext ctx, TestSingleplayerContext world) {
		BlockPos a = HologramState.placement().origin();
		world.getServer().runCommand("setblock %d %d %d minecraft:air".formatted(a.getX(), a.getY() + 1, a.getZ()));
		for (int i = 0; i < 9; i++) {
			world.getServer().runCommand("item replace entity @a hotbar.%d with %s".formatted(i, i == 2 ? "minecraft:dirt" : i == 5 ? "minecraft:sand" : "minecraft:iron_pickaxe"));
		}
		world.getServer().runCommand("item replace entity @a inventory.3 with minecraft:oak_log 8");
		world.getServer().runCommand("item replace entity @a inventory.26 with minecraft:oak_planks 8");
		world.getServer().runCommand("tp @a %d.5 %d %d.5 0 20".formatted(a.getX(), a.getY(), a.getZ() - 3));
		ctx.getInput().lookAt(0, 60);
		ctx.getInput().pressKey(InputConstants.KEY_F7);
		ctx.getInput().pressKey(InputConstants.KEY_3); // dirt was in hand last, so sand goes first
		ctx.waitTicks(10);
		Vec3 log = new Vec3(a.getX() + 0.5, a.getY() + 1, a.getZ() + 0.3);
		aim(ctx, log);
		ctx.waitTicks(10);
		check(ctx, "fetches the log", slot(ctx) == 5 && has(ctx, world, 5, Items.OAK_LOG) && has(ctx, world, 12, Items.SAND));
		aim(ctx, log.add(1, 0, 0));
		ctx.waitTicks(10);
		check(ctx, "fetches the planks", slot(ctx) == 2 && has(ctx, world, 2, Items.OAK_PLANKS) && has(ctx, world, 35, Items.DIRT));
		check(ctx, "tools stay", has(ctx, world, 0, Items.IRON_PICKAXE) && has(ctx, world, 8, Items.IRON_PICKAXE));
		ctx.takeScreenshot("fetch");
		ctx.getInput().pressKey(InputConstants.KEY_F7);
	}

	private static void onlyHeld(ClientGameTestContext ctx, TestSingleplayerContext world) {
		BlockPos a = HologramState.placement().origin();
		world.getServer().runCommand("tp @a 0.5 %d 0.5 0 20".formatted(a.getY()));
		ctx.waitTicks(10); // the teleport turns the player too
		ctx.getInput().lookAt(a.offset(1, 1, 0));
		ctx.getInput().pressKey(InputConstants.KEY_6); // logs
		ctx.getInput().pressKey(InputConstants.KEY_F8);
		ctx.waitTicks(10);
		check(ctx, "only logs", HologramState.index().only() == Items.OAK_LOG
			&& (HologramRenderer.lookedAt() == null || HologramRenderer.lookedAt().state().is(Blocks.OAK_LOG)));
		ctx.takeScreenshot("only-logs");
		ctx.getInput().pressKey(InputConstants.KEY_3);
		ctx.waitTicks(5);
		check(ctx, "only planks", HologramState.index().only() == Items.OAK_PLANKS && HologramRenderer.lookedAt().state().is(Blocks.OAK_PLANKS));
		ctx.takeScreenshot("only-planks");
		world.getServer().runCommand("item replace entity @a hotbar.2 with minecraft:air");
		ctx.waitTicks(5);
		check(ctx, "an empty hand keeps the last block", HologramState.index().only() == Items.OAK_PLANKS);
		ctx.getInput().pressKey(InputConstants.KEY_1);
		ctx.waitTicks(5);
		check(ctx, "a tool shows everything", HologramState.index().only() == null);
		world.getServer().runCommand("item replace entity @a hotbar.0 with minecraft:cobblestone");
		ctx.waitTicks(5);
		check(ctx, "a finished block shows nothing", HologramRenderer.nothingShows());
		ctx.takeScreenshot("only-none");
		ctx.getInput().pressKey(InputConstants.KEY_F8);
		ctx.waitTicks(5);
		check(ctx, "off shows everything", HologramState.index().only() == null && !HologramRenderer.nothingShows());
		// back to how the rest of the test expects it
		world.getServer().runCommand("setblock %d %d %d minecraft:dirt".formatted(a.getX(), a.getY() + 1, a.getZ()));
		world.getServer().runCommand("clear @a");
		ctx.getInput().lookAt(0, 20);
		ctx.waitTicks(10);
	}

	private static void panel(ClientGameTestContext ctx) {
		ctx.takeScreenshot("panel-progress");
		ctx.getInput().pressKey(InputConstants.KEY_F3);
		ctx.waitTicks(3);
		ctx.takeScreenshot("panel-f3");
		ctx.getInput().pressKey(InputConstants.KEY_F3);
		ctx.waitTick();
		ctx.getInput().pressKey(InputConstants.KEY_N);
		ctx.waitTicks(3);
		ctx.takeScreenshot("panel-compact");
		ctx.getInput().pressKey(InputConstants.KEY_N);
		ctx.waitTick();
	}

	private static void materials(ClientGameTestContext ctx) {
		ctx.getInput().pressKey(InputConstants.KEY_B);
		ctx.waitForScreen(MaterialsScreen.class);
		ctx.waitTicks(2);
		double scale = ctx.computeOnClient(mc -> (double) mc.getWindow().getGuiScale());
		int[] size = ctx.computeOnClient(mc -> new int[] {mc.getWindow().getGuiScaledWidth(), mc.getWindow().getGuiScaledHeight()});
		// one row of slots: the panel is 176 x 42, its first slot starts at (8, 18)
		ctx.getInput().setCursorPos(((size[0] - 176) / 2 + 16) * scale, ((size[1] - 42) / 2 + 26) * scale);
		ctx.getInput().pressMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.waitTicks(3);
		check(ctx, "a click pins", HologramState.pins().size() == 1);
		ctx.takeScreenshot("materials");
		ctx.clickScreenButton("vibebuilder.materials.paste");
		ctx.waitForScreen(ConfirmScreen.class);
		ctx.takeScreenshot("paste-confirm");
		ctx.clickScreenButton("gui.no");
		ctx.waitForScreen(MaterialsScreen.class);
		ctx.getInput().pressKey(InputConstants.KEY_B);
		ctx.waitForScreen(null);
		ctx.waitTicks(3);
		ctx.takeScreenshot("panel-pins");
	}

	private static void cancelAndHide(ClientGameTestContext ctx, Path other) {
		BlockPos origin = HologramState.placement().origin();
		ctx.getInput().pressKey(InputConstants.KEY_H);
		ctx.waitTicks(3);
		check(ctx, "H hides", HologramState.hidden());
		ctx.takeScreenshot("hidden");
		ctx.getInput().pressKey(InputConstants.KEY_H);
		ctx.waitTicks(2);
		ctx.runOnClient(mc -> Library.activate(other));
		ctx.waitFor(mc -> HologramState.mode() == Mode.PLACING);
		ctx.getInput().holdKeyFor(InputConstants.KEY_DELETE, 2 * SECOND); // cancels, and must not go on to clear
		ctx.waitTicks(5);
		check(ctx, "Delete brings back the locked one", HologramState.mode() == Mode.LOCKED && HologramState.placement().origin().equals(origin));
		ctx.getInput().holdKeyFor(InputConstants.KEY_DELETE, 5);
		ctx.waitTicks(2);
		check(ctx, "a tap does not clear", HologramState.mode() == Mode.LOCKED);
	}

	private static void clear(ClientGameTestContext ctx) {
		ctx.getInput().holdKey(InputConstants.KEY_DELETE);
		ctx.waitTicks(12);
		ctx.takeScreenshot("clearing");
		ctx.waitTicks(12);
		ctx.getInput().releaseKey(InputConstants.KEY_DELETE);
		check(ctx, "holding Delete clears", HologramState.mode() == Mode.NONE);
	}

	private static void check(ClientGameTestContext ctx, String what, boolean ok) {
		if (!ok) {
			ctx.takeScreenshot("failed");
			throw new AssertionError(what + " (mode " + HologramState.mode() + ", layer " + HologramState.layer() + ")");
		}
	}
}
