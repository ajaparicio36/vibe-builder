package dev.vibebuilder;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class VibeBuilderTest {
	@Test
	void modIdMatchesFabricModJson() {
		assertEquals("vibebuilder", VibeBuilder.MOD_ID);
	}
}
