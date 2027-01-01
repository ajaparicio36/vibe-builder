package dev.vibebuilder.client.hud;

import dev.vibebuilder.client.hologram.HologramRenderer;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.client.library.PlacementControls;
import dev.vibebuilder.client.materials.Materials;
import dev.vibebuilder.hologram.DiffIndex;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.hologram.HologramState.Mode;
import dev.vibebuilder.hologram.Matcher;
import dev.vibebuilder.hologram.Placement;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.materials.MaterialsModel;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.fabricmc.fabric.api.client.rendering.v1.hud.VanillaHudElements;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.ChatScreen;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import org.jspecify.annotations.Nullable;

/** The panel at the top left: what the hologram is doing and which keys work right now. Hides with F1, F3 and menus. */
public final class HudPanel {
	private static final int MARGIN = 6;
	private static final int PAD = 5;
	private static final int LINE = 12;
	private static final int ICON_LINE = 16;
	private static final int MAX_NAME = 120;
	private static final long PINS_REFRESH_NANOS = 250_000_000L;
	private static final int BACKGROUND = 0xB0101216;
	private static final int BORDER = 0xFF4A4D55;
	private static final int KEY_BOX = 0xFF3A3D45;
	private static final int WHITE = 0xFFFFFFFF;
	private static final int GREY = 0xFFC8C8C8;
	private static final int AMBER = 0xFFFAC775;
	private static final int GREEN = 0xFF9FE1CB;
	private static final int RED = 0xFFF09595;
	private static final int BAR = 0xFF5DCAA5;
	private static final int CLEARING = 0xFFA32D2D;

	private sealed interface Line {
		/** Text, after an optional key box. {@code fill} (0 to 1) paints that much of the line red. */
		record Text(@Nullable Component key, Component text, int color, float fill) implements Line {}

		record Bar(float done) implements Line {}

		record Material(ItemStack stack, Component text, int color) implements Line {}
	}

	private static List<Line> pinLines = List.of();
	private static @Nullable DiffIndex pinIndex;
	private static List<Item> pinItems = List.of();
	private static long pinsAt;

	private HudPanel() {}

	public static void register() {
		// before chat, so messages stay readable on top
		HudElementRegistry.attachElementBefore(VanillaHudElements.CHAT, Identifier.fromNamespaceAndPath("vibebuilder", "panel"),
			HudPanel::extract);
	}

	private static void extract(GuiGraphicsExtractor g) {
		Minecraft mc = Minecraft.getInstance();
		Schematic s = HologramState.schematic();
		if (s == null || mc.player == null || HologramState.mode() == Mode.NONE || mc.gui.hud.isHidden()
			|| mc.getDebugOverlay().showDebugScreen() || mc.gui.screen() != null && !(mc.gui.screen() instanceof ChatScreen)) {
			return;
		}
		List<Line> lines = PlacementStore.compactPanel() ? compact(mc.font, mc.player, s) : full(mc.font, mc.player, s);
		draw(g, mc.font, lines);
	}

	private static List<Line> full(Font font, Player player, Schematic s) {
		List<Line> out = new ArrayList<>();
		boolean locked = HologramState.mode() == Mode.LOCKED;
		Component state = HologramState.hidden() ? Component.translatable("vibebuilder.panel.hidden")
			: Component.translatable(locked ? "vibebuilder.panel.locked" : "vibebuilder.panel.placing");
		out.add(text(Component.translatable("vibebuilder.panel.title", fit(font, s.name()), state),
			HologramState.hidden() ? RED : locked ? GREEN : AMBER));
		if (!locked) {
			Placement p = HologramState.placement();
			if (p != null) {
				out.add(text(Component.translatable("vibebuilder.panel.front", Component.translatable("vibebuilder.direction." + p.front().getName())), WHITE));
				out.add(text(Component.translatable("vibebuilder.panel.at", p.origin().getX(), p.origin().getY(), p.origin().getZ()), GREY));
			}
			out.add(key(PlacementControls.LOCK.getTranslatedKeyMessage(), "lock"));
			out.add(key(PlacementControls.FOLLOW.getTranslatedKeyMessage(), PlacementControls.following() ? "stop" : "follow"));
			out.add(key(PlacementControls.ALIGN.getTranslatedKeyMessage(), "align." + PlacementStore.align().name().toLowerCase(Locale.ROOT)));
			Component alt = PlacementControls.SHAVE_LAYERS.getTranslatedKeyMessage();
			out.add(new Line.Text(nudgeKeys(), Component.translatable("vibebuilder.panel.move", alt, PlacementControls.BIG_NUDGE), GREY, 0));
			out.add(key(Component.translatable("vibebuilder.panel.scroll", alt), "height"));
			out.add(key(PlacementControls.ROTATE.getTranslatedKeyMessage(), "turn"));
			out.add(key(PlacementControls.MIRROR.getTranslatedKeyMessage(), "mirror"));
			out.add(key(PlacementControls.CLEAR.getTranslatedKeyMessage(), "cancel"));
		} else {
			DiffIndex d = HologramState.index();
			if (d != null) {
				progress(out, d);
			}
			out.add(text(PlacementControls.layersText(), GREY));
			if (d != null && !HologramState.hidden()) {
				out.add(looking(font));
			}
			if (d != null && !HologramState.pins().isEmpty()) {
				out.addAll(pins(player, d));
			}
			out.add(key(Component.translatable("vibebuilder.panel.scroll", PlacementControls.SHAVE_LAYERS.getTranslatedKeyMessage()), "layers"));
			out.add(key(Materials.OPEN.getTranslatedKeyMessage(), "materials"));
			out.add(new Line.Text(PlacementControls.AUTO_PICK.getTranslatedKeyMessage(), PlacementControls.autoPickText(),
				PlacementStore.autoPick() ? GREEN : GREY, 0));
			out.add(new Line.Text(PlacementControls.ONLY_HELD.getTranslatedKeyMessage(), onlyHeld(font, d), HologramState.onlyHeld() ? GREEN : GREY, 0));
			out.add(key(PlacementControls.LOCK.getTranslatedKeyMessage(), "unlock"));
			out.add(new Line.Text(Component.translatable("vibebuilder.panel.hold", PlacementControls.CLEAR.getTranslatedKeyMessage()),
				Component.translatable("vibebuilder.panel.clear"), GREY, PlacementControls.clearProgress()));
		}
		out.add(new Line.Text(Component.translatable("vibebuilder.panel.scroll", PlacementControls.OPACITY.getTranslatedKeyMessage()),
			PlacementControls.opacityText(), GREY, 0));
		out.add(key(PlacementControls.HIDE.getTranslatedKeyMessage(), HologramState.hidden() ? "show" : "hide"));
		out.add(key(PlacementControls.COMPACT.getTranslatedKeyMessage(), "less"));
		return out;
	}

	private static List<Line> compact(Font font, Player player, Schematic s) {
		Component name = Component.literal(fit(font, s.name()));
		DiffIndex d = HologramState.index();
		Component text = name;
		if (HologramState.mode() == Mode.LOCKED && d != null) {
			text = Component.translatable("vibebuilder.panel.compact", name, percent(d), PlacementControls.layersText());
		}
		List<Line> out = new ArrayList<>();
		out.add(new Line.Text(PlacementControls.COMPACT.getTranslatedKeyMessage(), text, WHITE, PlacementControls.clearProgress()));
		return out;
	}

	/** Rounded down, so 100 means finished. */
	private static int percent(DiffIndex d) {
		return d.total() == 0 ? 100 : (int) (100L * d.correct() / d.total());
	}

	private static void progress(List<Line> out, DiffIndex d) {
		if (!d.built()) {
			out.add(text(Component.translatable("vibebuilder.materials.scanning"), GREY));
			return;
		}
		out.add(d.wrong() == 0 ? text(Component.translatable("vibebuilder.panel.placed", d.correct(), d.total()), GREY)
			: text(Component.translatable("vibebuilder.panel.placed_wrong", d.correct(), d.total(), d.wrong()), RED));
		out.add(new Line.Bar(d.total() == 0 ? 1 : (float) d.correct() / d.total()));
	}

	/** The hologram block in view with its icon. Always there, so the lines below do not jump as you look around. */
	private static Line looking(Font font) {
		DiffIndex.Target t = HologramRenderer.lookedAt();
		if (t == null) {
			return new Line.Material(ItemStack.EMPTY, Component.translatable("vibebuilder.panel.look"), GREY);
		}
		String name = fit(font, t.state().getBlock().getName().getString());
		boolean wrong = t.status() == Matcher.Status.WRONG;
		return new Line.Material(new ItemStack(t.state().getBlock().asItem()),
			wrong ? Component.translatable("vibebuilder.panel.should_be", name) : Component.literal(name), wrong ? RED : WHITE);
	}

	private static Component onlyHeld(Font font, @Nullable DiffIndex d) {
		Item only = d == null ? null : d.only();
		if (only == null) {
			return Component.translatable(HologramState.onlyHeld() ? "vibebuilder.only_held.on" : "vibebuilder.only_held.off");
		}
		return Component.translatable(HologramRenderer.nothingShows() ? "vibebuilder.panel.only_none" : "vibebuilder.panel.only",
			fit(font, new ItemStack(only).getHoverName().getString()));
	}

	/** Refreshed a few times a second: counting the inventory every frame is wasted work. */
	private static List<Line> pins(Player player, DiffIndex d) {
		long now = System.nanoTime();
		List<Item> items = List.copyOf(HologramState.pins());
		if (d != pinIndex || !items.equals(pinItems) || now - pinsAt >= PINS_REFRESH_NANOS) {
			pinIndex = d;
			pinItems = items;
			pinsAt = now;
			List<MaterialsModel.Row> rows = MaterialsModel.compute(d, item -> Materials.carried(player, item)).rows();
			pinLines = items.stream().map(item -> pin(item, rows)).toList();
		}
		return pinLines;
	}

	private static Line pin(Item item, List<MaterialsModel.Row> rows) {
		for (MaterialsModel.Row r : rows) {
			if (r.item() == item) {
				return new Line.Material(new ItemStack(item), Component.translatable("vibebuilder.panel.pin", r.remaining(), r.carried()),
					r.carried() >= r.remaining() ? GREEN : r.carried() > 0 ? AMBER : GREY);
			}
		}
		return new Line.Material(new ItemStack(item), Component.translatable("vibebuilder.panel.pin_done"), GREEN);
	}

	private static Component nudgeKeys() {
		return PlacementControls.NUDGES.stream().allMatch(KeyMapping::isDefault) ? Component.translatable("vibebuilder.panel.arrows")
			: Component.literal(String.join(" ", PlacementControls.NUDGES.stream().map(k -> k.getTranslatedKeyMessage().getString()).toList()));
	}

	private static Line text(Component text, int color) {
		return new Line.Text(null, text, color, 0);
	}

	private static Line key(Component key, String action) {
		return new Line.Text(key, Component.translatable("vibebuilder.panel." + action), GREY, 0);
	}

	private static String fit(Font font, String name) {
		return font.width(name) <= MAX_NAME ? name : font.plainSubstrByWidth(name, MAX_NAME) + "...";
	}

	private static int height(Line line) {
		return switch (line) {
			case Line.Text t -> LINE;
			case Line.Bar b -> 6;
			case Line.Material m -> ICON_LINE;
		};
	}

	private static int width(Font font, Line line) {
		return switch (line) {
			case Line.Text t -> (t.key() == null ? 0 : font.width(t.key()) + 10) + font.width(t.text());
			case Line.Bar b -> 0;
			case Line.Material m -> 20 + font.width(m.text());
		};
	}

	private static void draw(GuiGraphicsExtractor g, Font font, List<Line> lines) {
		int w = 0;
		int h = 0;
		for (Line line : lines) {
			w = Math.max(w, width(font, line));
			h += height(line);
		}
		int x = MARGIN + PAD;
		int y = MARGIN + PAD;
		g.fill(MARGIN, MARGIN, x + w + PAD, y + h + PAD - 2, BACKGROUND);
		g.outline(MARGIN, MARGIN, w + 2 * PAD, h + 2 * PAD - 2, BORDER);
		for (Line line : lines) {
			switch (line) {
				case Line.Text t -> {
					if (t.fill() > 0) {
						g.fill(x - 2, y - 1, x - 2 + Math.round((w + 4) * t.fill()), y + LINE - 2, CLEARING);
					}
					int tx = x;
					if (t.key() != null) {
						int kw = font.width(t.key()) + 5;
						g.fill(x, y - 1, x + kw, y + LINE - 2, KEY_BOX);
						g.text(font, t.key(), x + 3, y + 1, WHITE, false);
						tx += kw + 5;
					}
					g.text(font, t.text(), tx, y + 1, t.color());
				}
				case Line.Bar b -> {
					g.fill(x, y, x + w, y + 3, KEY_BOX);
					g.fill(x, y, x + Math.round(w * b.done()), y + 3, BAR);
				}
				case Line.Material m -> {
					g.item(m.stack(), x, y);
					g.text(font, m.text(), x + 20, y + 4, m.color());
				}
			}
			y += height(line);
		}
	}
}
