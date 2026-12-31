package dev.vibebuilder.client.materials;

import dev.vibebuilder.client.PasteActions;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.materials.MaterialsModel;
import dev.vibebuilder.materials.MaterialsModel.Model;
import dev.vibebuilder.materials.MaterialsModel.Row;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import net.minecraft.ChatFormatting;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.GuiPipeline;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;
import org.jspecify.annotations.Nullable;

/** What the locked build still needs, drawn like a chest. A plain screen: no menu, nothing is sent to a server. */
public final class MaterialsScreen extends Screen {
	private static final Identifier CHEST = Identifier.withDefaultNamespace("textures/gui/container/generic_54.png");
	private static final int COLUMNS = 9;
	private static final int MAX_ROWS = 6;
	private static final int SLOT = 18;
	private static final int PANEL_WIDTH = 176;
	private static final int TOP_BORDER = 17;
	private static final int BOTTOM_BORDER = 7;
	private static final long REFRESH_NANOS = 1_000_000_000L;
	private static final int GREEN = 0x6000FF00;
	private static final int ORANGE = 0x60FFA000;
	private static final int PINNED = 0xFFFFD84A;
	private static final int BUTTON_WIDTH = 96;

	private @Nullable DiffIndex shownIndex;
	private int shownVersion = -1;
	private long shownAt;
	private @Nullable Model model;
	private int scroll;

	public MaterialsScreen() {
		super(Component.translatable("key.vibebuilder.open_materials"));
	}

	@Override
	protected void init() {
		if (minecraft.getSingleplayerServer() == null) {
			return; // paste only works on a world running in this game
		}
		int y = height - 26;
		addRenderableWidget(Button.builder(Component.translatable("vibebuilder.materials.paste"),
			b -> confirm("paste", PasteActions::paste)).bounds(width / 2 - BUTTON_WIDTH - 2, y, BUTTON_WIDTH, 20).build());
		addRenderableWidget(Button.builder(Component.translatable("vibebuilder.materials.undo"),
			b -> confirm("undo", PasteActions::undo)).bounds(width / 2 + 2, y, BUTTON_WIDTH, 20).build());
	}

	/** Asks first; yes runs the action and goes back to the game, no comes back here. */
	private void confirm(String name, Function<Minecraft, @Nullable String> action) {
		minecraft.gui.setScreen(new ConfirmScreen(yes -> {
			minecraft.gui.setScreen(yes ? null : this);
			String error = yes ? action.apply(minecraft) : null;
			if (error != null) {
				minecraft.gui.hud.setOverlayMessage(Component.translatable(error), false);
			}
		}, Component.translatable("vibebuilder.confirm." + name, schematicName()),
			Component.translatable("vibebuilder.confirm." + name + ".body")));
	}

	@Override
	public boolean isPauseScreen() {
		return false;
	}

	@Override
	public boolean isInGameUi() {
		return true;
	}

	/** "999", "1k", "12k": counts must fit a 16 px slot. */
	static String countLabel(int n) {
		return n > 999 ? n / 1000 + "k" : Integer.toString(n);
	}

	/** Recomputes when the index changed or a second passed (the inventory changes without telling us). */
	private @Nullable Model refresh() {
		DiffIndex idx = HologramState.index();
		Player player = minecraft.player;
		if (idx == null || player == null) {
			onClose();
			return null;
		}
		long now = System.nanoTime();
		if (model == null || idx != shownIndex || idx.version() != shownVersion || now - shownAt >= REFRESH_NANOS) {
			shownIndex = idx;
			shownVersion = idx.version();
			shownAt = now;
			model = MaterialsModel.compute(idx, item -> Materials.carried(player, item));
		}
		return model;
	}

	private int totalRows(Model m) {
		return (m.rows().size() + COLUMNS - 1) / COLUMNS;
	}

	private int visibleRows(Model m) {
		return Math.max(1, Math.min(MAX_ROWS, totalRows(m)));
	}

	private int left() {
		return (width - PANEL_WIDTH) / 2;
	}

	private int top(Model m) {
		return (height - panelHeight(m)) / 2;
	}

	private int panelHeight(Model m) {
		return TOP_BORDER + visibleRows(m) * SLOT + BOTTOM_BORDER;
	}

	@Override
	public void extractBackground(GuiGraphicsExtractor g) {
		super.extractBackground(g);
		Model m = refresh();
		if (m == null) {
			return;
		}
		int x = left();
		int y = top(m);
		g.blit(GuiPipeline.TEXTURED, CHEST, x, y, 0f, 0f, PANEL_WIDTH, TOP_BORDER + visibleRows(m) * SLOT, 256, 256);
		g.blit(GuiPipeline.TEXTURED, CHEST, x, y + TOP_BORDER + visibleRows(m) * SLOT, 0f, 222 - BOTTOM_BORDER, PANEL_WIDTH, BOTTOM_BORDER, 256, 256);
	}

	@Override
	public void extractRenderState(GuiGraphicsExtractor g) {
		super.extractRenderState(g);
		Model m = refresh();
		if (m == null) {
			return;
		}
		int x = left();
		int y = top(m);
		g.text(font, fit(Component.translatable("vibebuilder.materials.title", schematicName(), m.placedTotal(), m.neededTotal()).getString(),
			PANEL_WIDTH - 16), x + 8, y + 6, 0xFF404040, false);
		int first = scroll * COLUMNS;
		int shown = Math.min(visibleRows(m) * COLUMNS, m.rows().size() - first);
		List<Component> tooltip = null;
		int tipX = 0;
		int tipY = 0;
		for (int i = 0; i < shown; i++) {
			Row r = m.rows().get(first + i);
			int sx = x + 8 + i % COLUMNS * SLOT;
			int sy = y + TOP_BORDER + 1 + i / COLUMNS * SLOT;
			ItemStack stack = new ItemStack(r.item());
			if (r.carried() >= r.remaining()) {
				g.fill(sx, sy, sx + 16, sy + 16, GREEN);
			} else if (r.carried() > 0) {
				g.fill(sx, sy, sx + 16, sy + 16, ORANGE);
			}
			g.item(stack, sx, sy);
			g.itemDecorations(font, stack, sx, sy, countLabel(r.remaining()));
			if (HologramState.pins().contains(r.item())) {
				g.outline(sx - 1, sy - 1, 18, 18, PINNED);
			}
			if (g.mouseX() >= sx && g.mouseX() < sx + 16 && g.mouseY() >= sy && g.mouseY() < sy + 16) {
				g.fill(sx, sy, sx + 16, sy + 16, 0x80FFFFFF);
				tooltip = tooltipFor(stack, r);
				tipX = g.mouseX();
				tipY = g.mouseY();
			}
		}
		if (tooltip != null) {
			g.setComponentTooltipForNextFrame(font, tooltip, tipX, tipY);
		}
		if (m.rows().isEmpty() && !m.scanning()) {
			g.centeredText(font, Component.translatable("vibebuilder.materials.done"), width / 2, y + TOP_BORDER + 6, 0xFF404040);
		}
		int below = y + panelHeight(m) + 4;
		if (m.scanning()) {
			g.centeredText(font, Component.translatable("vibebuilder.materials.scanning"), width / 2, below, 0xFFFFDD66);
		} else if (!m.unobtainableRemaining().isEmpty()) {
			List<String> parts = new ArrayList<>();
			m.unobtainableRemaining().forEach((block, n) -> parts.add(n + " x " + block.getName().getString()));
			g.centeredText(font, fit(Component.translatable("vibebuilder.materials.unobtainable", String.join(", ", parts)).getString(),
				width - 40), width / 2, below, 0xFFFFDD66);
		}
	}

	private static List<Component> tooltipFor(ItemStack stack, Row r) {
		return List.of(
			stack.getHoverName(),
			Component.translatable("vibebuilder.materials.needed", r.needed()),
			Component.translatable("vibebuilder.materials.placed", r.placed()),
			Component.translatable("vibebuilder.materials.carried", r.carried()),
			Component.translatable("vibebuilder.materials.missing", Math.max(0, r.remaining() - r.carried())),
			Component.translatable(HologramState.pins().contains(r.item()) ? "vibebuilder.materials.unpin" : "vibebuilder.materials.pin")
				.withStyle(ChatFormatting.GRAY));
	}

	private static String schematicName() {
		var s = HologramState.schematic();
		return s == null ? "" : s.name();
	}

	/** A click on a slot pins that material to the on-screen panel, or unpins it. */
	@Override
	public boolean mouseClicked(MouseButtonEvent event, boolean doubleClick) {
		Model m = model;
		if (m != null && event.isLeftMouse()) {
			int column = Math.floorDiv((int) event.x() - left() - 8, SLOT);
			int row = Math.floorDiv((int) event.y() - top(m) - TOP_BORDER - 1, SLOT);
			int i = (scroll + row) * COLUMNS + column;
			if (column >= 0 && column < COLUMNS && row >= 0 && row < visibleRows(m) && i < m.rows().size()) {
				HologramState.togglePin(m.rows().get(i).item());
				PlacementStore.remember();
				return true;
			}
		}
		return super.mouseClicked(event, doubleClick);
	}

	@Override
	public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
		Model m = model;
		int maxScroll = m == null ? 0 : Math.max(0, totalRows(m) - MAX_ROWS);
		scroll = Math.max(0, Math.min(maxScroll, scroll - (int) Math.signum(scrollY)));
		return true;
	}

	@Override
	public boolean keyPressed(KeyEvent event) {
		if (Materials.OPEN.matches(event)) {
			onClose();
			return true;
		}
		return super.keyPressed(event);
	}

	private String fit(String text, int maxWidth) {
		String t = text;
		while (t.length() > 1 && font.width(t) > maxWidth) {
			t = t.substring(0, t.length() - 1);
		}
		return t.length() == text.length() ? t : t + "...";
	}
}
