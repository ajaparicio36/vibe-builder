package dev.vibebuilder.paste;

import net.minecraft.core.BlockPos;
import net.minecraft.world.level.block.state.BlockState;
import org.jspecify.annotations.Nullable;

/**
 * The slice of a level the paste engine touches, so the engine runs (and is tested) without a world.
 * The real adapter wraps a ServerLevel; the block entity snapshot is opaque to the engine.
 */
public interface BlockSink {
	/** Dimension key of the level behind this sink, e.g. {@code minecraft:overworld}. */
	String dimension();

	BlockState get(BlockPos p);

	/** Places {@code s}, first removing any block entity at {@code p}. */
	void set(BlockPos p, BlockState s);

	/** Saved block entity data at {@code p}, or null when there is none. */
	@Nullable Object saveBlockEntity(BlockPos p);

	/** Puts {@code saved} back at {@code p}; null removes any block entity there. */
	void restoreBlockEntity(BlockPos p, @Nullable Object saved);

	/** Whether the chunk containing {@code p} is loaded. */
	boolean isLoaded(BlockPos p);

	/** Lowest buildable y. */
	int minY();

	/** First y above the build height. */
	int maxYExclusive();
}
