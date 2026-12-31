package dev.vibebuilder.client.library;

import dev.vibebuilder.library.SchematicNames;
import java.util.function.Function;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.network.chat.Component;
import org.jspecify.annotations.Nullable;

/** Asks for a new file name; stays open with the reason when the name does not work. */
final class RenameScreen extends Screen {
	private static final int BOX_WIDTH = 200;

	private final Screen parent;
	private final Function<String, @Nullable String> rename;
	private String name;
	private @Nullable Component error;

	/** @param rename takes the name typed, without .schem; returns the translation key of what is wrong, or null when done */
	RenameScreen(Screen parent, String current, Function<String, @Nullable String> rename) {
		super(Component.translatable("vibebuilder.rename.title", current));
		this.parent = parent;
		this.name = current;
		this.rename = rename;
	}

	@Override
	protected void init() {
		int x = (width - BOX_WIDTH) / 2;
		int y = height / 2 - 20;
		EditBox box = new EditBox(font, x, y, BOX_WIDTH, 20, title);
		box.setMaxLength(SchematicNames.MAX_LENGTH);
		box.setValue(name);
		box.setResponder(value -> name = value);
		addRenderableWidget(box);
		setInitialFocus(box);
		addRenderableWidget(Button.builder(Component.translatable("vibebuilder.library.rename"), b -> submit())
			.bounds(x, y + 40, BOX_WIDTH / 2 - 2, 20).build());
		addRenderableWidget(Button.builder(Component.translatable("gui.cancel"), b -> onClose())
			.bounds(x + BOX_WIDTH / 2 + 2, y + 40, BOX_WIDTH / 2 - 2, 20).build());
	}

	@Override
	public void extractRenderState(GuiGraphicsExtractor g) {
		super.extractRenderState(g);
		g.centeredText(font, title, width / 2, height / 2 - 38, 0xFFFFFFFF);
		if (error != null) {
			g.centeredText(font, error, width / 2, height / 2 + 6, 0xFFF09595);
		}
	}

	@Override
	public boolean keyPressed(KeyEvent event) {
		if (event.isConfirmation() && getFocused() instanceof EditBox) {
			submit();
			return true;
		}
		return super.keyPressed(event);
	}

	@Override
	public void onClose() {
		minecraft.gui.setScreen(parent);
	}

	private void submit() {
		String key = rename.apply(name.strip());
		if (key == null) {
			onClose();
		} else {
			error = Component.translatable(key);
		}
	}
}
