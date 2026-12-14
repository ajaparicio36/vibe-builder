package dev.vibebuilder.paste;

import net.minecraft.core.BlockPos;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.entity.BlockEntity;
import net.minecraft.world.level.block.state.BlockState;
import org.jspecify.annotations.Nullable;

/** {@link BlockSink} over a real level. Server thread only; never unit-tested (needs a world). */
final class ServerLevelSink implements BlockSink {
	/** Updates clients but skips neighbour updates, drops, shape updates and block entity side effects. */
	private static final int FLAGS = Block.UPDATE_CLIENTS | Block.UPDATE_SKIP_ALL_SIDEEFFECTS;

	private final ServerLevel level;

	ServerLevelSink(ServerLevel level) {
		this.level = level;
	}

	@Override
	public String dimension() {
		return level.dimension().identifier().toString();
	}

	@Override
	public BlockState get(BlockPos p) {
		return level.getBlockState(p);
	}

	@Override
	public void set(BlockPos p, BlockState s) {
		if (level.getBlockEntity(p) != null) {
			level.removeBlockEntity(p);
		}
		level.setBlock(p, s, FLAGS);
	}

	@Override
	public @Nullable Object saveBlockEntity(BlockPos p) {
		BlockEntity be = level.getBlockEntity(p);
		return be == null ? null : be.saveWithFullMetadata(level.registryAccess());
	}

	@Override
	public void restoreBlockEntity(BlockPos p, @Nullable Object saved) {
		if (!(saved instanceof CompoundTag tag)) {
			level.removeBlockEntity(p);
			return;
		}
		BlockEntity be = BlockEntity.loadStatic(p, level.getBlockState(p), tag, level.registryAccess());
		if (be == null) {
			level.removeBlockEntity(p);
			return;
		}
		level.setBlockEntity(be);
		be.setChanged();
	}

	@Override
	public boolean isLoaded(BlockPos p) {
		return level.isLoaded(p);
	}

	@Override
	public int minY() {
		return level.getMinY();
	}

	@Override
	public int maxYExclusive() {
		return level.getMinY() + level.getHeight();
	}
}
