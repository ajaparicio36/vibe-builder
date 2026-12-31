package dev.vibebuilder.gametest;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.library.Library;
import dev.vibebuilder.client.materials.MaterialsScreen;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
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
