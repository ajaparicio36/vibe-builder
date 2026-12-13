package dev.vibebuilder.hologram;

import java.util.Set;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.MultifaceBlock;
import net.minecraft.world.level.block.TrapDoorBlock;
import net.minecraft.world.level.block.VineBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.block.state.properties.SlabType;

/**
 * Compares a transformed schematic block with the world block. Properties are classified by NAME: the player's
 * choices are compared, properties the game derives from neighbours or interaction are ignored. Names whose meaning
 * depends on the block are in {@link #CONTEXTUAL}. Known limit: copper oxidation and waxing are not handled.
 */
public final class Matcher {
	public enum Status { CORRECT, MISSING, WRONG, IGNORED }

	public static final Set<String> COMPARED = Set.of(
		"facing", "half", "type", "axis", "rotation", "hinge", "part", "attachment", "face", "orientation",
		"hanging", "vertical_direction", "delay", "mode", "layers", "candles", "pickles", "eggs",
		"flower_amount", "segment_amount", "bites");

	public static final Set<String> IGNORED_PROPS = Set.of(
		"shape", "powered", "power", "distance", "persistent", "snowy", "waterlogged", "triggered", "lit", "age",
		"in_wall", "enabled", "extended", "occupied", "note", "instrument",
		// Found by the registry-wide test: growth, container contents and machine state, never player-chosen shape.
		"attached", "berries", "bloom", "bottom", "can_summon", "charges", "conditional", "copper_golem_pose",
		"cracked", "crafting", "creaking_heart_state", "disarmed", "drag", "dusted", "eye", "has_book",
		"has_bottle_0", "has_bottle_1", "has_bottle_2", "has_record", "hatch", "honey_level", "hydration",
		"inverted", "leaves", "level", "locked", "moisture", "natural", "ominous", "playlist_mode",
		"potent_sulfur_state", "sculk_sensor_phase", "short", "shrieking", "side_chain", "signal_fire",
		"slot_0_occupied", "slot_1_occupied", "slot_2_occupied", "slot_3_occupied", "slot_4_occupied",
		"slot_5_occupied", "stage", "thickness", "tilt", "tip", "trial_spawner_state", "unstable", "vault_state");

	/** Meaning depends on the block: {@code open} counts for trapdoors only, face booleans for multiface blocks only. */
	public static final Set<String> CONTEXTUAL = Set.of("open", "north", "east", "south", "west", "up", "down");

	private static final Set<String> COUNT_LIKE =
		Set.of("layers", "candles", "pickles", "eggs", "flower_amount", "segment_amount");

	private Matcher() {}

	/** @param target the schematic state, already transformed by the placement */
	public static Status match(BlockState target, BlockState world) {
		if (target.isAir()) {
			return Status.IGNORED;
		}
		if (equivalent(target.getBlock(), world.getBlock())) {
			return Status.CORRECT;
		}
		if (target.getBlock() == world.getBlock()) {
			return sameBlock(target, world);
		}
		return world.isAir() || world.canBeReplaced() ? Status.MISSING : Status.WRONG;
	}

	private static Status sameBlock(BlockState target, BlockState world) {
		boolean differs = false;
		for (Property<?> p : target.getProperties()) {
			if (!compared(target.getBlock(), p.getName())) {
				continue;
			}
			Verdict v = compare(p, target, world);
			if (v == Verdict.WRONG) {
				return Status.WRONG;
			}
			differs |= v == Verdict.LOWER;
		}
		return differs ? Status.MISSING : Status.CORRECT;
	}

	private enum Verdict { SAME, LOWER, WRONG }

	private static <T extends Comparable<T>> Verdict compare(Property<T> p, BlockState target, BlockState world) {
		T t = target.getValue(p);
		T w = world.getValue(p);
		if (t.equals(w)) {
			return Verdict.SAME;
		}
		boolean lower = (COUNT_LIKE.contains(p.getName()) && w.compareTo(t) < 0)
			|| (t == SlabType.DOUBLE && w != SlabType.DOUBLE && p.getValueClass() == SlabType.class);
		return lower ? Verdict.LOWER : Verdict.WRONG;
	}

	private static boolean compared(Block block, String name) {
		if (COMPARED.contains(name)) {
			return true;
		}
		if (name.equals("open")) {
			return block instanceof TrapDoorBlock;
		}
		return CONTEXTUAL.contains(name) && (block instanceof MultifaceBlock || block instanceof VineBlock);
	}

	/** Grass, dirt and its variants are interchangeable in the directions the game itself converts them. */
	private static boolean equivalent(Block target, Block world) {
		if (world == Blocks.DIRT) {
			return target == Blocks.GRASS_BLOCK || target == Blocks.MYCELIUM || target == Blocks.DIRT_PATH
				|| target == Blocks.FARMLAND || target == Blocks.PODZOL;
		}
		return world == Blocks.GRASS_BLOCK && target == Blocks.DIRT;
	}
}
