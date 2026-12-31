package dev.vibebuilder.client.library;

import dev.vibebuilder.library.SchematicShape.Cells;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractWidget;
import net.minecraft.client.gui.narration.NarrationElementOutput;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.client.sounds.SoundManager;
import net.minecraft.network.chat.Component;
import net.minecraft.util.Mth;
import org.jspecify.annotations.Nullable;

/** The library's 3D view: drag turns, right-drag moves, scroll zooms, a double click starts over. */
final class PreviewWidget extends AbstractWidget {
	private static final float START_YAW = -35;
	private static final float START_PITCH = 25;
	private static final float DEGREES_PER_PIXEL = 1;
	private static final float MIN_ZOOM = 0.5f;
	private static final float MAX_ZOOM = 16;
	private static final float ZOOM_STEP = 1.2f;
	private static final int BACKGROUND = 0xC0101216;
	private static final int BORDER = 0xFF4A4D55;

	private @Nullable Cells cells;
	private float gridStep = 1;
	private float yaw = START_YAW;
	private float pitch = START_PITCH;
	private float zoom = 1;
	private float panX;
	private float panY;

	PreviewWidget() {
		super(0, 0, 0, 0, Component.translatable("vibebuilder.library.preview"));
	}

	/** @param gridStep blocks of {@code c} per grid square */
	void show(@Nullable Cells c, float gridStep) {
		cells = c;
		this.gridStep = gridStep;
	}

	void resetView() {
		yaw = START_YAW;
		pitch = START_PITCH;
		zoom = 1;
		panX = 0;
		panY = 0;
	}

	void pan(double dx, double dy) {
		panX += (float) dx;
		panY += (float) dy;
	}

	@Override
	protected void extractWidgetRenderState(GuiGraphicsExtractor g) {
		int x = getX();
		int y = getY();
		g.fill(x, y, x + width, y + height, BACKGROUND);
		Cells c = cells;
		if (c != null && width > 2 && height > 2) {
			// corner to corner with the grid's margin, so turning left or right never cuts it off
			double across = Math.hypot(c.width(), c.length()) + 3 * gridStep;
			double tall = across * Math.sin(Math.toRadians(START_PITCH)) + c.height() * Math.cos(Math.toRadians(START_PITCH));
			float scale = (float) Math.min(width / across, height / tall) * zoom;
			g.guiRenderState.addPicturesInPictureState(new PreviewRenderer.View(x + 1, y + 1, x + width - 1, y + height - 1,
				g.scissorStack.peek(), scale, c, gridStep, yaw, pitch, panX, panY));
		}
		g.outline(x, y, width, height, isFocused() ? 0xFFFFFFFF : BORDER);
	}

	@Override
	public void onClick(MouseButtonEvent event, boolean doubleClick) {
		if (doubleClick) {
			resetView();
		}
	}

	@Override
	protected void onDrag(MouseButtonEvent event, double dx, double dy) {
		yaw = Mth.wrapDegrees(yaw + (float) dx * DEGREES_PER_PIXEL);
		pitch = Math.clamp(pitch + (float) dy * DEGREES_PER_PIXEL, -90, 90);
	}

	@Override
	public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
		float next = Math.clamp(zoom * (float) Math.pow(ZOOM_STEP, scrollY), MIN_ZOOM, MAX_ZOOM);
		panX *= next / zoom; // keeps the middle of the picture in the middle
		panY *= next / zoom;
		zoom = next;
		return true;
	}

	@Override
	public void playDownSound(SoundManager sounds) {
		// turning the view is not a button press
	}

	@Override
	protected void updateWidgetNarration(NarrationElementOutput output) {
		defaultButtonNarrationText(output);
	}
}
