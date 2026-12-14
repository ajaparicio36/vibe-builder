package dev.vibebuilder.client.library;

import dev.vibebuilder.library.SchematicLoader.Failed;
import dev.vibebuilder.library.SchematicLoader.LoadResult;
import dev.vibebuilder.library.SchematicLoader.Loaded;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;

/** Lists every .schem under schematics/, newest first. Clicking one loads it and starts placing. */
public final class LibraryScreen extends Screen {
	private static final int ROW_HEIGHT = 12;
	private static final int TOP = 30;
	private static final int FOOTER = 56;
	private static final int MARGIN = 20;
	private static final int MAX_STATUS_LINES = 5;
	private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm").withZone(ZoneId.systemDefault());

	private final List<Library.Entry> entries = Library.list();
	private final List<String> status = new ArrayList<>();
	private int scroll;

	public LibraryScreen() {
		super(Component.translatable("vibebuilder.library.title"));
	}

	private int visibleRows() {
		return Math.max(1, (height - TOP - FOOTER) / ROW_HEIGHT);
	}

	@Override
	public void extractRenderState(GuiGraphicsExtractor g) {
		super.extractRenderState(g);
		g.centeredText(font, title, width / 2, 12, 0xFFFFFFFF);
		int sizeX = width - MARGIN - 190;
		int dateX = width - MARGIN - 110;
		g.text(font, Component.translatable("vibebuilder.library.column_size").getString(), sizeX, TOP - 12, 0xFFAAAAAA);
		g.text(font, Component.translatable("vibebuilder.library.column_modified").getString(), dateX, TOP - 12, 0xFFAAAAAA);
		if (entries.isEmpty()) {
			g.text(font, Component.translatable("vibebuilder.library.empty", Library.root().toString()).getString(), MARGIN, TOP, 0xFFFFFFFF);
		}
		int rows = Math.min(visibleRows(), entries.size() - scroll);
		for (int i = 0; i < rows; i++) {
			Library.Entry e = entries.get(scroll + i);
			int y = TOP + i * ROW_HEIGHT;
			if (g.mouseX() >= MARGIN && g.mouseX() < width - MARGIN && g.mouseY() >= y && g.mouseY() < y + ROW_HEIGHT) {
				g.fill(MARGIN, y, width - MARGIN, y + ROW_HEIGHT, 0x40FFFFFF);
			}
			g.text(font, fit(e.name(), sizeX - MARGIN - 8), MARGIN + 2, y + 2, 0xFFFFFFFF);
			g.text(font, size(e.size()), sizeX, y + 2, 0xFFCCCCCC);
			g.text(font, DATE.format(e.modified().toInstant()), dateX, y + 2, 0xFFCCCCCC);
		}
		for (int i = 0; i < status.size(); i++) {
			g.text(font, status.get(i), MARGIN, height - FOOTER + 8 + i * ROW_HEIGHT, 0xFFFFDD66);
		}
	}

	@Override
	public boolean mouseClicked(MouseButtonEvent event, boolean doubleClick) {
		if (event.isLeftMouse() && event.x() >= MARGIN && event.x() < width - MARGIN && event.y() >= TOP) {
			int row = (int) ((event.y() - TOP) / ROW_HEIGHT);
			int index = scroll + row;
			if (row < visibleRows() && index < entries.size()) {
				load(entries.get(index));
				return true;
			}
		}
		return super.mouseClicked(event, doubleClick);
	}

	@Override
	public boolean mouseScrolled(double mouseX, double mouseY, double scrollX, double scrollY) {
		int maxScroll = Math.max(0, entries.size() - visibleRows());
		scroll = Math.max(0, Math.min(maxScroll, scroll - (int) Math.signum(scrollY)));
		return true;
	}

	private void load(Library.Entry entry) {
		status.clear();
		status.add(Component.translatable("vibebuilder.library.loading", entry.name()).getString());
		Library.activate(entry.file(), result -> showResult(entry, result));
	}

	private void showResult(Library.Entry entry, LoadResult result) {
		status.clear();
		if (result instanceof Failed failed) {
			status.add(Component.translatable("vibebuilder.library.failed", failed.reason()).getString());
		} else if (result instanceof Loaded loaded && loaded.warnings().isEmpty()) {
			if (minecraft.gui.screen() == this) {
				onClose();
			}
		} else if (result instanceof Loaded loaded) {
			var s = loaded.schematic();
			status.add(Component.translatable("vibebuilder.library.warnings", entry.name(), s.width(), s.height(), s.length(),
				loaded.warnings().size()).getString());
			for (String w : loaded.warnings().subList(0, Math.min(loaded.warnings().size(), MAX_STATUS_LINES - 1))) {
				status.add(w);
			}
			if (loaded.warnings().size() > MAX_STATUS_LINES - 1) {
				status.add(Component.translatable("vibebuilder.library.warnings_more", loaded.warnings().size() - (MAX_STATUS_LINES - 1)).getString());
			}
		}
	}

	private String fit(String text, int maxWidth) {
		String t = text;
		while (t.length() > 1 && font.width(t) > maxWidth) {
			t = t.substring(0, t.length() - 1);
		}
		return t.length() == text.length() ? t : t + "...";
	}

	private static String size(long bytes) {
		if (bytes < 1024) {
			return bytes + " B";
		}
		return bytes < 1024 * 1024 ? bytes / 1024 + " KB" : String.format("%.1f MB", bytes / 1048576.0);
	}
}
