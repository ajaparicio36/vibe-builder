package dev.vibebuilder.gametest;

import com.mojang.blaze3d.platform.InputConstants;
import dev.vibebuilder.client.library.LibraryScreen;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.minecraft.client.gui.screens.ConfirmScreen;

/** Drives the library with the mouse and keyboard: search, 3D view, layers, place, rename, delete. */
public final class LibraryClientTest implements FabricClientGameTest {
	/** Loading and shaping happen on another thread; long enough for the biggest test file. */
	private static final int LOAD_TICKS = 40;

	@Override
	public void runTest(ClientGameTestContext ctx) {
		Path house;
		try {
			// oldest to newest, so the order in the list is known
			age(TestSchematics.odd("odd.schem"), 4);
			age(TestSchematics.island("island.schem"), 3);
			Path broken = TestSchematics.cabin("broken.schem");
			Files.write(broken, new byte[] {1, 2, 3});
			age(broken, 2);
			house = age(TestSchematics.cabin("vibe/house.schem"), 1);
		} catch (IOException e) {
			throw new AssertionError(e);
		}
		try (TestSingleplayerContext world = ctx.worldBuilder().create()) {
			world.getConnection().waitForChunksRender();
			view(ctx);
			others(ctx);
			place(ctx, house);
			files(ctx, house);
		}
	}

	private static Path age(Path file, int hours) throws IOException {
		return Files.setLastModifiedTime(file, FileTime.fromMillis(System.currentTimeMillis() - hours * 3_600_000L));
	}

	private static void open(ClientGameTestContext ctx) {
		ctx.getInput().pressKey(InputConstants.KEY_J);
		ctx.waitForScreen(LibraryScreen.class);
		ctx.waitTicks(LOAD_TICKS);
	}

	/** The first letter goes to the search box whatever has the focus; the rest then replaces the old search. */
	private static void search(ClientGameTestContext ctx, String text) {
		ctx.getInput().typeChars("x");
		for (int i = 0; i < 12; i++) {
			ctx.getInput().pressKey(InputConstants.KEY_BACKSPACE);
		}
		ctx.getInput().typeChars(text);
		ctx.waitTick();
		ctx.getInput().pressKey(InputConstants.KEY_DOWN);
		ctx.waitTicks(LOAD_TICKS);
	}

	/** Moves the mouse to a point given as fractions of the window. */
	private static void mouse(ClientGameTestContext ctx, double x, double y) {
		int[] size = ctx.computeOnClient(mc -> new int[] {mc.getWindow().getScreenWidth(), mc.getWindow().getScreenHeight()});
		ctx.getInput().setCursorPos(size[0] * x, size[1] * y);
		ctx.waitTick();
	}

	private static void view(ClientGameTestContext ctx) {
		open(ctx);
		ctx.takeScreenshot("library");
		check(ctx, "opening places nothing", HologramState.mode() == Mode.NONE);
		mouse(ctx, 0.6, 0.4);
		ctx.getInput().holdMouse(InputConstants.MOUSE_BUTTON_LEFT);
		mouse(ctx, 0.8, 0.3);
		ctx.getInput().releaseMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.getInput().scroll(3);
		ctx.waitTicks(3);
		ctx.takeScreenshot("library-turned");
		// the layer slider sits above the buttons
		mouse(ctx, 0.6, 0.86);
		ctx.getInput().pressMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.waitTicks(10);
		ctx.takeScreenshot("library-layers");
	}

	private static void others(ClientGameTestContext ctx) {
		search(ctx, "odd");
		ctx.takeScreenshot("library-odd");
		search(ctx, "island");
		ctx.takeScreenshot("library-island");
		search(ctx, "broken");
		ctx.takeScreenshot("library-broken");
		ctx.getInput().pressKey(InputConstants.KEY_RETURN);
		ctx.waitTicks(3);
		check(ctx, "a broken file cannot be placed", HologramState.mode() == Mode.NONE);
	}

	private static void place(ClientGameTestContext ctx, Path house) {
		search(ctx, "house");
		ctx.clickScreenButton("vibebuilder.library.place");
		ctx.waitForScreen(null);
		check(ctx, "Place places", HologramState.mode() == Mode.PLACING && house.equals(HologramState.file()));
		ctx.getInput().pressKey(InputConstants.KEY_RETURN);
		ctx.waitFor(mc -> HologramState.mode() == Mode.LOCKED);
	}

	private static void files(ClientGameTestContext ctx, Path house) {
		try {
			TestSchematics.cabin("fresh.schem");
		} catch (IOException e) {
			throw new AssertionError(e);
		}
		open(ctx); // selects the active hologram's file, not the newest
		ctx.takeScreenshot("library-new");
		ctx.clickScreenButton("vibebuilder.library.rename");
		ctx.waitTicks(2);
		ctx.getInput().typeChars("2");
		ctx.takeScreenshot("library-rename");
		ctx.clickScreenButton("vibebuilder.library.rename");
		ctx.waitForScreen(LibraryScreen.class);
		Path renamed = house.resolveSibling("house2.schem");
		check(ctx, "renamed on disk", Files.exists(renamed) && !Files.exists(house));
		check(ctx, "the hologram follows", renamed.equals(HologramState.file()));
		ctx.clickScreenButton("vibebuilder.library.delete");
		ctx.waitForScreen(ConfirmScreen.class);
		ctx.takeScreenshot("library-delete");
		ctx.clickScreenButton("gui.no");
		ctx.waitForScreen(LibraryScreen.class);
		check(ctx, "no keeps the file", Files.exists(renamed));
		ctx.clickScreenButton("vibebuilder.library.delete");
		ctx.waitForScreen(ConfirmScreen.class);
		ctx.clickScreenButton("gui.yes");
		ctx.waitForScreen(LibraryScreen.class);
		check(ctx, "yes deletes it", !Files.exists(renamed));
		// a double click on the first row: fresh.schem
		mouse(ctx, 0.1, 0.18);
		ctx.getInput().pressMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.getInput().pressMouse(InputConstants.MOUSE_BUTTON_LEFT);
		ctx.waitForScreen(null);
		check(ctx, "a double click places", HologramState.mode() == Mode.PLACING && HologramState.file().endsWith("fresh.schem"));
	}

	private static void check(ClientGameTestContext ctx, String what, boolean ok) {
		if (!ok) {
			ctx.takeScreenshot("failed");
			throw new AssertionError(what + " (mode " + HologramState.mode() + ", file " + HologramState.file() + ")");
		}
	}
}
