package dev.vibebuilder.client.hologram;

import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;

/**
 * A flat grid under a build and an arrow out of its front, so you can tell size and direction. Drawn at y = 0 in
 * schematic-local coordinates; the front is the south side (+z), as in Claude's "front" render.
 */
public final class GroundGrid {
	public static final int COLOR = 0x80AAB4C8;
	public static final int ARROW = 0xFFFAC775;
	private static final int MAX_SQUARES = 16;

	private GroundGrid() {}

	/** Blocks per square: 1, 2, 4... so that the longest side has at most 16 squares. */
	public static int step(int width, int length) {
		int step = 1;
		while (Math.max(width, length) > MAX_SQUARES * step) {
			step *= 2;
		}
		return step;
	}

	/** One square of margin all round; for a lines render type. */
	public static void lines(VertexConsumer buf, PoseStack.Pose pose, float width, float length, float step, int color, float lineWidth) {
		int nx = (int) Math.ceil(width / step) + 1;
		int nz = (int) Math.ceil(length / step) + 1;
		for (int i = -1; i <= nx; i++) {
			line(buf, pose, i * step, -step, i * step, nz * step, color, lineWidth);
		}
		for (int i = -1; i <= nz; i++) {
			line(buf, pose, -step, i * step, nx * step, i * step, color, lineWidth);
		}
	}

	private static void line(VertexConsumer buf, PoseStack.Pose pose, float x0, float z0, float x1, float z1, int color, float lineWidth) {
		float nx = x1 > x0 ? 1 : 0;
		float nz = z1 > z0 ? 1 : 0;
		buf.addVertex(pose, x0, 0, z0).setColor(color).setNormal(pose, nx, 0, nz).setLineWidth(lineWidth);
		buf.addVertex(pose, x1, 0, z1).setColor(color).setNormal(pose, nx, 0, nz).setLineWidth(lineWidth);
	}

	/** Points away from the middle of the south side, starting past the margin; for a position-colour quads render type. */
	public static void arrow(VertexConsumer buf, PoseStack.Pose pose, float width, float length, float step, int color) {
		float x = width / 2;
		float z = length + step * 0.5f;
		quad(buf, pose, color, x - step * 0.3f, z, x + step * 0.3f, z, x + step * 0.3f, z + step * 1.2f, x - step * 0.3f, z + step * 1.2f);
		quad(buf, pose, color, x - step, z + step * 1.2f, x + step, z + step * 1.2f, x, z + step * 2.4f, x, z + step * 2.4f);
	}

	/** Both sides, as it can be looked at from below. */
	private static void quad(VertexConsumer buf, PoseStack.Pose pose, int c, float ax, float az, float bx, float bz, float cx, float cz,
		float dx, float dz) {
		buf.addVertex(pose, ax, 0, az).setColor(c);
		buf.addVertex(pose, bx, 0, bz).setColor(c);
		buf.addVertex(pose, cx, 0, cz).setColor(c);
		buf.addVertex(pose, dx, 0, dz).setColor(c);
		buf.addVertex(pose, dx, 0, dz).setColor(c);
		buf.addVertex(pose, cx, 0, cz).setColor(c);
		buf.addVertex(pose, bx, 0, bz).setColor(c);
		buf.addVertex(pose, ax, 0, az).setColor(c);
	}
}
