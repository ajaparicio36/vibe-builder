package dev.vibebuilder.hologram;

import net.minecraft.util.Mth;

/** Which way to turn to face a point, as one of eight arrows (up = straight ahead). */
public final class Compass {
	private static final String ARROWS = "\u2191\u2197\u2192\u2198\u2193\u2199\u2190\u2196";

	private Compass() {}

	/** @param yaw the player's yaw in degrees (0 = south, 90 = west); {@code dx}, {@code dz} point from player to target */
	public static char arrow(float yaw, double dx, double dz) {
		double target = Math.toDegrees(Math.atan2(-dx, dz));
		double turn = Mth.wrapDegrees(target - yaw);
		return ARROWS.charAt((int) Math.round(turn / 45) & 7);
	}
}
