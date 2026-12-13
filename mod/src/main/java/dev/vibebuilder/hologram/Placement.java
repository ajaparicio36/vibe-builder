package dev.vibebuilder.hologram;

import java.util.Optional;
import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.Mirror;
import net.minecraft.world.level.block.Rotation;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.levelgen.structure.BoundingBox;

/**
 * Where a schematic of size width x height x length sits in the world. Like vanilla's StructureTemplate.transform:
 * mirror first inside the footprint, then rotate clockwise (seen from above); the transformed box's minimum corner
 * is {@code origin}.
 */
public record Placement(BlockPos origin, Rotation rotation, Mirror mirror, int width, int height, int length) {
	public BlockPos toWorld(int x, int y, int z) {
		int mx = mirror == Mirror.FRONT_BACK ? width - 1 - x : x;
		int mz = mirror == Mirror.LEFT_RIGHT ? length - 1 - z : z;
		return switch (rotation) {
			case NONE -> origin.offset(mx, y, mz);
			case CLOCKWISE_90 -> origin.offset(length - 1 - mz, y, mx);
			case CLOCKWISE_180 -> origin.offset(width - 1 - mx, y, length - 1 - mz);
			case COUNTERCLOCKWISE_90 -> origin.offset(mz, y, width - 1 - mx);
		};
	}

	/** Inverse of {@link #toWorld}; empty when {@code world} is outside the placed box. */
	public Optional<int[]> toLocal(BlockPos world) {
		int dx = world.getX() - origin.getX();
		int dy = world.getY() - origin.getY();
		int dz = world.getZ() - origin.getZ();
		int mx;
		int mz;
		switch (rotation) {
			case NONE -> { mx = dx; mz = dz; }
			case CLOCKWISE_90 -> { mx = dz; mz = length - 1 - dx; }
			case CLOCKWISE_180 -> { mx = width - 1 - dx; mz = length - 1 - dz; }
			default -> { mx = width - 1 - dz; mz = dx; }
		}
		if (mx < 0 || mx >= width || mz < 0 || mz >= length || dy < 0 || dy >= height) {
			return Optional.empty();
		}
		int x = mirror == Mirror.FRONT_BACK ? width - 1 - mx : mx;
		int z = mirror == Mirror.LEFT_RIGHT ? length - 1 - mz : mz;
		return Optional.of(new int[] {x, dy, z});
	}

	public BlockState transform(BlockState s) {
		return s.mirror(mirror).rotate(rotation);
	}

	public BoundingBox worldBox() {
		boolean swapped = rotation == Rotation.CLOCKWISE_90 || rotation == Rotation.COUNTERCLOCKWISE_90;
		int w = swapped ? length : width;
		int l = swapped ? width : length;
		return new BoundingBox(origin.getX(), origin.getY(), origin.getZ(),
			origin.getX() + w - 1, origin.getY() + height - 1, origin.getZ() + l - 1);
	}

	public Placement withOrigin(BlockPos newOrigin) {
		return new Placement(newOrigin, rotation, mirror, width, height, length);
	}

	public Placement rotatedClockwise() {
		return new Placement(origin, rotation.getRotated(Rotation.CLOCKWISE_90), mirror, width, height, length);
	}

	/** NONE -> LEFT_RIGHT -> FRONT_BACK -> NONE. */
	public Placement cycledMirror() {
		Mirror next = switch (mirror) {
			case NONE -> Mirror.LEFT_RIGHT;
			case LEFT_RIGHT -> Mirror.FRONT_BACK;
			case FRONT_BACK -> Mirror.NONE;
		};
		return new Placement(origin, rotation, next, width, height, length);
	}

	public Placement nudged(int dx, int dy, int dz) {
		return withOrigin(origin.offset(dx, dy, dz));
	}
}
