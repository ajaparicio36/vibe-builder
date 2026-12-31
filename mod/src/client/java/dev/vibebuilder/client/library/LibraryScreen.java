package dev.vibebuilder.client.library;

import dev.vibebuilder.VibeBuilder;
import dev.vibebuilder.client.hologram.BlockModels;
import dev.vibebuilder.client.hologram.GroundGrid;
import dev.vibebuilder.client.hologram.PlacementStore;
import dev.vibebuilder.hologram.HologramState;
import dev.vibebuilder.library.Schematic;
import dev.vibebuilder.library.SchematicLoader.Failed;
import dev.vibebuilder.library.SchematicLoader.Loaded;
import dev.vibebuilder.library.SchematicShape;
import dev.vibebuilder.library.SchematicShape.Cells;
import dev.vibebuilder.library.SchematicShape.Fitted;
import dev.vibebuilder.materials.MaterialCounter;
import java.nio.file.Path;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.AbstractSliderButton;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.CharacterEvent;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import org.jspecify.annotations.Nullable;

/** Every .schem under schematics/ on the left, the selected one in 3D on the right. Only Place, Enter or a double click places it. */
public final class LibraryScreen extends Screen {
	private static final int MARGIN = 8;
	private static final int GAP = 4;
	private static final int BUTTON_HEIGHT = 20;
	private static final int SORT_WIDTH = 60;
	private static final int ROW_HEIGHT = 24;
	private static final int LIST_TOP = MARGIN + BUTTON_HEIGHT + GAP;
	private static final int INFO_HEIGHT = 32;
	private static final int TOP_ITEMS = 8;
	private static final int MAX_WARNINGS = 8;
	private static final int WHITE = 0xFFFFFFFF;
	private static final int GREY = 0xFFAAAAAA;
	private static final int YELLOW = 0xFFFFDD66;
	private static final int RED = 0xFFF09595;
	private static final int GREEN = 0xFF9FE1CB;
	/** Every turn of the view uploads all visible faces again; more than this makes dragging choppy. */
	private static final int MAX_CELLS = 100_000;
	/** Bigger files take seconds and hundreds of megabytes: those load only when clicked. */
	private static final long AUTO_LOAD_BYTES = 256 * 1024;
	private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.systemDefault());

	private enum Sort {
		NEWEST(Comparator.comparing(Library.Entry::modified).reversed()),
		NAME(Comparator.comparing(Library.Entry::name, String.CASE_INSENSITIVE_ORDER)),
		SIZE(Comparator.comparingLong(Library.Entry::size).reversed());

		private final Comparator<Library.Entry> order;

		Sort(Comparator<Library.Entry> order) {
			this.order = order;
		}

		private Component label() {
			return Component.translatable("vibebuilder.library.sort." + name().toLowerCase(Locale.ROOT));
		}
	}

	/** The right side. */
	private sealed interface Detail {
		record Nothing() implements Detail {}

		record Loading() implements Detail {}

		record Broken(String reason) implements Detail {}

		record Ready(Loaded loaded, int blocks, List<Map.Entry<Item, Integer>> top, Fitted fitted, Cells cells) implements Detail {}
	}

	private static Sort sort = Sort.NEWEST;

	private final PreviewWidget preview = new PreviewWidget();
	private final long seenBefore = PlacementStore.touchLibrarySeen();
	private List<Library.Entry> all = List.of();
	private List<Library.Entry> shown = List.of();
	private String query = "";
	private int scroll;
	private Library.@Nullable Entry selected;
	private Detail detail = new Detail.Nothing();
	private boolean placeWhenLoaded;
	/** How many of the lowest real layers the preview shows; 0 means all. */
	private int layers;
	private @Nullable Component problem;
	private @Nullable EditBox search;
	private @Nullable Button place;
	private @Nullable Button rename;
	private @Nullable Button delete;
	private @Nullable LayerSlider slider;

	public LibraryScreen() {
		super(Component.translatable("vibebuilder.library.title"));
		BlockModels.clearCache();
		refresh();
		Path active = HologramState.file();
		Library.Entry first = all.stream().filter(e -> e.file().equals(active)).findFirst().orElse(all.isEmpty() ? null : all.getFirst());
		if (first != null && first.size() <= AUTO_LOAD_BYTES) {
			select(first);
		}
	}

	private void refresh() {
		all = Library.list();
		filter();
	}

	private void filter() {
		String q = query.strip().toLowerCase(Locale.ROOT);
		shown = all.stream().filter(e -> e.name().toLowerCase(Locale.ROOT).contains(q)).sorted(sort.order).toList();
		scroll = Math.max(0, Math.min(scroll, shown.size() - 1));
	}

	private int listWidth() {
		return Math.clamp(width * 2L / 5, 130, 240);
	}

	private int rightX() {
		return MARGIN + listWidth() + 2 * GAP;
	}

	private int rightWidth() {
		return width - MARGIN - rightX();
	}

	private int visibleRows() {
		return Math.max(1, (height - MARGIN - LIST_TOP) / ROW_HEIGHT);
	}

	private int maxScroll() {
		return Math.max(0, shown.size() - visibleRows());
	}

	@Override
	protected void init() {
		search = new EditBox(font, MARGIN, MARGIN, listWidth() - SORT_WIDTH - GAP, BUTTON_HEIGHT,
			Component.translatable("vibebuilder.library.search"));
		search.setHint(Component.translatable("vibebuilder.library.search"));
		search.setValue(query);
		search.setResponder(value -> {
			query = value;
			scroll = 0;
			filter();
		});
		addRenderableWidget(search);
		setInitialFocus(search);
		addRenderableWidget(Button.builder(sort.label(), b -> {
			sort = Sort.values()[(sort.ordinal() + 1) % Sort.values().length];
			b.setMessage(sort.label());
			scroll = 0;
			filter();
		}).bounds(MARGIN + listWidth() - SORT_WIDTH, MARGIN, SORT_WIDTH, BUTTON_HEIGHT).build());

		int x = rightX();
		int w = rightWidth();
		int buttonsY = height - MARGIN - BUTTON_HEIGHT;
		int sliderY = buttonsY - GAP - BUTTON_HEIGHT;
		preview.setX(x);
		preview.setY(LIST_TOP);
		preview.setWidth(w);
		preview.setHeight(Math.max(1, sliderY - INFO_HEIGHT - GAP - LIST_TOP));
		addRenderableWidget(preview);
		slider = addRenderableWidget(new LayerSlider(x, sliderY, w));
		int bw = (w - 2 * GAP) / 3;
		place = addRenderableWidget(Button.builder(Component.translatable("vibebuilder.library.place"), b -> place())
			.bounds(x, buttonsY, bw, BUTTON_HEIGHT).build());
		rename = addRenderableWidget(Button.builder(Component.translatable("vibebuilder.library.rename"), b -> rename())
			.bounds(x + bw + GAP, buttonsY, bw, BUTTON_HEIGHT).build());
		delete = addRenderableWidget(Button.builder(Component.translatable("vibebuilder.library.delete"), b -> delete())
			.bounds(x + 2 * (bw + GAP), buttonsY, bw, BUTTON_HEIGHT).build());
		scroll = Math.min(scroll, maxScroll());
		updateWidgets();
	}

	private void updateWidgets() {
		if (place == null || rename == null || delete == null || slider == null) {
			return; // still in the constructor
		}
		place.active = selected != null && !(detail instanceof Detail.Broken);
		rename.active = selected != null;
		delete.active = selected != null;
		slider.active = detail instanceof Detail.Ready r && r.loaded().schematic().height() > 1;
		slider.refresh();
	}

	private void select(Library.Entry entry) {
		selected = entry;
		placeWhenLoaded = false;
		problem = null;
		layers = 0;
		preview.resetView();
		setDetail(new Detail.Loading()); // lets go of the old schematic before the next one needs the memory
		SchematicLoads.previewAsync(() -> describe(entry.file()), this::setDetail);
	}

	private void setDetail(Detail d) {
		detail = d;
		if (d instanceof Detail.Ready r) {
			preview.show(r.cells(), gridStep(r) / (float) r.fitted().scale());
		} else {
			preview.show(null, 1);
		}
		updateWidgets();
		if (placeWhenLoaded && !(d instanceof Detail.Loading)) {
			place();
		}
	}

	/** Runs on the loading thread. */
	private static Detail describe(Path file) {
		try {
			return switch (SchematicLoads.load(file)) {
				case Failed failed -> new Detail.Broken(failed.reason());
				case Loaded loaded -> {
					Schematic s = loaded.schematic();
					List<Map.Entry<Item, Integer>> top = MaterialCounter.countAll(s).items().entrySet().stream()
						.sorted(Map.Entry.<Item, Integer>comparingByValue().reversed()).limit(TOP_ITEMS).toList();
					Fitted fitted = SchematicShape.fit(s, MAX_CELLS);
					yield new Detail.Ready(loaded, s.nonAirCount(), top, fitted, cut(fitted, 0));
				}
			};
		} catch (OutOfMemoryError e) {
			return new Detail.Broken(Component.translatable("vibebuilder.library.no_memory").getString());
		} catch (RuntimeException e) {
			VibeBuilder.LOGGER.warn("Could not preview {}", file, e);
			return new Detail.Broken(e.toString());
		}
	}

	/** @param layers real layers from the bottom, 0 for all */
	private static Cells cut(Fitted fitted, int layers) {
		Schematic s = fitted.schematic();
		int h = layers == 0 ? s.height() : Math.ceilDiv(layers, fitted.scale());
		Cells cells = SchematicShape.visible(s, h, Integer.MAX_VALUE);
		if (cells == null) {
			throw new IllegalStateException("no cap, yet over it");
		}
		return cells;
	}

	private void showLayers(int n) {
		if (n == layers || !(detail instanceof Detail.Ready r)) {
			return;
		}
		layers = n;
		SchematicLoads.previewAsync(() -> cut(r.fitted(), n),
			cells -> preview.show(cells, gridStep(r) / (float) r.fitted().scale()));
	}

	/** Real blocks per square of the preview's grid. */
	private static int gridStep(Detail.Ready r) {
		return Math.max(r.fitted().scale(), GroundGrid.step(r.loaded().schematic().width(), r.loaded().schematic().length()));
	}

	private void place() {
		Library.Entry entry = selected;
		if (entry == null) {
			return;
		}
		switch (detail) {
			case Detail.Ready r -> {
				Library.place(entry.file(), r.loaded().schematic());
				minecraft.gui.setScreen(null);
			}
			case Detail.Loading l -> placeWhenLoaded = true;
			case Detail.Broken b -> placeWhenLoaded = false;
			case Detail.Nothing n -> { }
		}
	}

	private void rename() {
		Library.Entry entry = selected;
		if (entry == null) {
			return;
		}
		String file = entry.file().getFileName().toString();
		minecraft.gui.setScreen(new RenameScreen(this, file.substring(0, file.length() - ".schem".length()), name -> {
			String error = Library.rename(entry, name);
			if (error == null) {
				Path renamed = entry.file().resolveSibling(name + ".schem");
				refresh();
				selected = all.stream().filter(e -> e.file().equals(renamed)).findFirst().orElse(null);
			}
			return error;
		}));
	}

	private void delete() {
		Library.Entry entry = selected;
		if (entry == null) {
			return;
		}
		minecraft.gui.setScreen(new ConfirmScreen(yes -> {
			if (yes) {
				if (Library.delete(entry)) {
					SchematicLoads.cancelPreviews();
					selected = null;
					setDetail(new Detail.Nothing());
				} else {
					problem = Component.translatable("vibebuilder.library.delete_failed");
				}
				refresh();
			}
			minecraft.gui.setScreen(this);
		}, Component.translatable("vibebuilder.confirm.delete", entry.name()), Component.translatable("vibebuilder.confirm.delete.body")));
	}

	@Override
	public void onClose() {
		SchematicLoads.cancelPreviews();
		super.onClose();
	}

	@Override
	public void extractRenderState(GuiGraphicsExtractor g) {
		super.extractRenderState(g);
		extractList(g);
		extractDetail(g);
	}

	private void extractList(GuiGraphicsExtractor g) {
		int w = listWidth();
		if (shown.isEmpty()) {
			Component text = all.isEmpty() ? Component.translatable("vibebuilder.library.empty", Library.root().toString())
				: Component.translatable("vibebuilder.library.no_match");
			g.textWithWordWrap(font, text, MARGIN, LIST_TOP + GAP, w, GREY);
			return;
		}
		int hovered = rowAt(g.mouseX(), g.mouseY());
		int rows = Math.min(visibleRows(), shown.size() - scroll);
		for (int i = 0; i < rows; i++) {
			Library.Entry e = shown.get(scroll + i);
			int y = LIST_TOP + i * ROW_HEIGHT;
			boolean current = selected != null && e.file().equals(selected.file());
			if (current || scroll + i == hovered) {
				g.fill(MARGIN, y, MARGIN + w, y + ROW_HEIGHT - 1, current ? 0x60FFFFFF : 0x30FFFFFF);
			}
			int nameWidth = w - 10;
			if (seenBefore > 0 && e.modified().toMillis() > seenBefore) {
				Component tag = Component.translatable("vibebuilder.library.new");
				nameWidth -= font.width(tag) + GAP;
				g.text(font, tag, MARGIN + w - 6 - font.width(tag), y + 3, GREEN);
			}
			String name = e.name().substring(0, e.name().length() - ".schem".length());
			g.text(font, fit(name, nameWidth), MARGIN + 3, y + 3, WHITE);
			g.text(font, fit(DATE.format(e.modified().toInstant()) + "  " + size(e.size()), w - 10), MARGIN + 3, y + 13, GREY);
		}
		if (maxScroll() > 0) {
			int track = visibleRows() * ROW_HEIGHT;
			int thumb = Math.max(8, track * visibleRows() / shown.size());
			int y = LIST_TOP + (track - thumb) * scroll / maxScroll();
			g.fill(MARGIN + w - 2, y, MARGIN + w, y + thumb, 0x80FFFFFF);
		}
	}

	private void extractDetail(GuiGraphicsExtractor g) {
		int x = rightX();
		int w = rightWidth();
		if (selected != null) {
			g.text(font, fit(selected.name(), w), x, MARGIN + 6, WHITE);
		}
		int middle = preview.getY() + preview.getHeight() / 2 - 4;
		if (problem != null) {
			g.centeredText(font, problem, x + w / 2, middle, RED);
			return;
		}
		switch (detail) {
			case Detail.Nothing n -> g.centeredText(font, Component.translatable("vibebuilder.library.pick"), x + w / 2, middle, GREY);
			case Detail.Loading l -> g.centeredText(font,
				Component.translatable(placeWhenLoaded ? "vibebuilder.library.placing" : "vibebuilder.library.loading"), x + w / 2, middle, GREY);
			case Detail.Broken b -> g.textWithWordWrap(font, Component.translatable("vibebuilder.library.failed", b.reason()),
				x + 6, preview.getY() + 6, w - 12, RED);
			case Detail.Ready r -> extractReady(g, r, x, w);
		}
	}

	private void extractReady(GuiGraphicsExtractor g, Detail.Ready r, int x, int w) {
		Schematic s = r.loaded().schematic();
		int bottom = preview.getY() + preview.getHeight();
		if (r.fitted().scale() > 1) {
			g.text(font, Component.translatable("vibebuilder.library.simplified"), x + 5, bottom - 12, GREY);
		}
		Component front = Component.translatable("vibebuilder.library.front");
		g.text(font, front, x + w - 5 - font.width(front), preview.getY() + 5, PreviewRenderer.ARROW);
		int step = gridStep(r);
		Component square = Component.translatable(step == 1 ? "vibebuilder.library.square_one" : "vibebuilder.library.square", step);
		g.text(font, square, x + w - 5 - font.width(square), preview.getY() + 15, GREY);
		List<String> warnings = r.loaded().warnings();
		if (!warnings.isEmpty()) {
			Component text = Component.translatable("vibebuilder.library.warnings", warnings.size());
			g.text(font, text, x + 5, preview.getY() + 5, YELLOW);
			if (over(g, x + 5, preview.getY() + 5, font.width(text), 9)) {
				List<Component> lines = new ArrayList<>();
				warnings.stream().limit(MAX_WARNINGS).forEach(line -> lines.add(Component.literal(line)));
				if (warnings.size() > MAX_WARNINGS) {
					lines.add(Component.translatable("vibebuilder.library.warnings_more", warnings.size() - MAX_WARNINGS));
				}
				g.setComponentTooltipForNextFrame(font, lines, g.mouseX(), g.mouseY());
			}
		}
		g.text(font, Component.translatable("vibebuilder.library.info", s.width(), s.height(), s.length(), String.format("%,d", r.blocks())),
			x, bottom + 3, WHITE);
		int ix = x;
		int iy = bottom + 14;
		for (Map.Entry<Item, Integer> e : r.top()) {
			String count = count(e.getValue());
			int iw = 18 + font.width(count);
			if (ix + iw > x + w) {
				break;
			}
			g.item(new ItemStack(e.getKey()), ix, iy);
			g.text(font, count, ix + 18, iy + 4, GREY);
			if (over(g, ix, iy, iw, 16)) {
				g.setTooltipForNextFrame(font, Component.translatable("vibebuilder.library.material", new ItemStack(e.getKey()).getHoverName(),
					String.format("%,d", e.getValue())), g.mouseX(), g.mouseY());
			}
			ix += iw + 6;
		}
	}

	private static boolean over(GuiGraphicsExtractor g, int x, int y, int w, int h) {
		return g.mouseX() >= x && g.mouseX() < x + w && g.mouseY() >= y && g.mouseY() < y + h;
	}

	/** Index into {@link #shown} of the row under the mouse, or -1. */
	private int rowAt(double x, double y) {
		int row = (int) Math.floor((y - LIST_TOP) / ROW_HEIGHT);
		int index = scroll + row;
		return x >= MARGIN && x < MARGIN + listWidth() && row >= 0 && row < visibleRows() && index < shown.size() ? index : -1;
	}

	@Override
	public boolean mouseClicked(MouseButtonEvent event, boolean doubleClick) {
		int row = event.isLeftMouse() ? rowAt(event.x(), event.y()) : -1;
		if (row < 0) {
			return super.mouseClicked(event, doubleClick);
		}
		Library.Entry entry = shown.get(row);
		if (selected == null || !entry.file().equals(selected.file())) {
			select(entry);
		} else if (doubleClick) {
			place();
		}
		return true;
	}

	@Override
	public boolean mouseDragged(MouseButtonEvent event, double dx, double dy) {
		if (event.isRightMouse() && preview.isMouseOver(event.x(), event.y())) {
			preview.pan(dx, dy);
			return true;
		}
		return super.mouseDragged(event, dx, dy);
	}

	@Override
	public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
		if (mouseX < rightX()) {
			scroll = Math.clamp(scroll - (int) Math.signum(scrollY), 0, maxScroll());
			return true;
		}
		return super.mouseScrolled(mouseX, mouseY, scrollX, scrollY);
	}

	/** Up and down walk the list; Enter places, unless a button has the focus. */
	@Override
	public boolean keyPressed(KeyEvent event) {
		if ((event.isUp() || event.isDown()) && !shown.isEmpty()) {
			int now = -1;
			for (int i = 0; i < shown.size(); i++) {
				if (selected != null && shown.get(i).file().equals(selected.file())) {
					now = i;
				}
			}
			int next = Math.clamp(now + (event.isDown() ? 1 : -1), 0, shown.size() - 1);
			if (next != now) {
				select(shown.get(next));
			}
			scroll = Math.clamp(scroll, Math.max(0, next - visibleRows() + 1), next);
			return true;
		}
		if (event.isConfirmation() && !(getFocused() instanceof Button)) {
			place();
			return true;
		}
		return super.keyPressed(event);
	}

	/** Typing always searches, whatever was clicked last. */
	@Override
	public boolean charTyped(CharacterEvent event) {
		if (search != null) {
			setFocused(search);
		}
		return super.charTyped(event);
	}

	private String fit(String text, int maxWidth) {
		return font.width(text) <= maxWidth ? text : font.plainSubstrByWidth(text, maxWidth - font.width("...")) + "...";
	}

	private static String size(long bytes) {
		if (bytes < 1024) {
			return bytes + " B";
		}
		return bytes < 1024 * 1024 ? bytes / 1024 + " KB" : String.format("%.1f MB", bytes / 1048576.0);
	}

	private static String count(int n) {
		return n < 10_000 ? String.valueOf(n) : n < 1_000_000 ? n / 1000 + "k" : String.format("%.1fM", n / 1e6);
	}

	private final class LayerSlider extends AbstractSliderButton {
		private LayerSlider(int x, int y, int w) {
			super(x, y, w, BUTTON_HEIGHT, Component.empty(), 1);
		}

		private int height() {
			return detail instanceof Detail.Ready r ? r.loaded().schematic().height() : 1;
		}

		private int chosen() {
			return 1 + (int) Math.round(value * (height() - 1));
		}

		/** Back to what the screen shows, after a new selection or a resize. */
		private void refresh() {
			value = layers == 0 || height() == 1 ? 1 : (layers - 1) / (double) (height() - 1);
			updateMessage();
		}

		@Override
		protected void updateMessage() {
			int n = chosen();
			setMessage(!(detail instanceof Detail.Ready) ? Component.translatable("vibebuilder.library.layers")
				: n == height() ? Component.translatable("vibebuilder.layers.all", height())
				: Component.translatable(n == 1 ? "vibebuilder.layers.single" : "vibebuilder.layers.up_to", n, height()));
		}

		@Override
		protected void applyValue() {
			int n = chosen();
			showLayers(n == height() ? 0 : n);
		}
	}
}
