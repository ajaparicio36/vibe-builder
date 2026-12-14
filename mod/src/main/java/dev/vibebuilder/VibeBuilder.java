package dev.vibebuilder;

import dev.vibebuilder.paste.PasteServer;
import net.fabricmc.api.ModInitializer;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public class VibeBuilder implements ModInitializer {
	public static final String MOD_ID = "vibebuilder";

	public static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

	@Override
	public void onInitialize() {
		PasteServer.register();
		LOGGER.info("Vibe Builder loaded");
	}
}
