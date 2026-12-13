import type { Registry } from "./registry.js";
import type { Axis, BlockState, Facing } from "./types.js";

export type Turns = 1 | 2 | 3;

const ORDER = ["north", "east", "south", "west"] as const satisfies readonly Facing[];
const SIDES = ORDER;

/** Properties this module rewrites (the names below are the keys it reads in `BlockState.props`). */
export const HANDLED_PROPS = [
  "facing", // horizontal values rotate/mirror; up/down stay
  "axis", // x <-> z on odd turns; mirror leaves it (an axis line is its own mirror image)
  "rotation", // 0..15 signs/banners/heads
  "north", "east", "south", "west", // side connections (fences, panes, walls, redstone, vines, lichen, mushrooms)
  "orientation", // crafter/jigsaw "<front>_<top>"
  "shape", // rails (direction words) and stairs (left/right swap on mirror)
  "hinge", // doors: left/right swap on mirror
  "type", // chests: left/right swap on mirror (slab top/bottom/double and piston normal/sticky untouched)
  "side_chain", // shelves: left/right swap on mirror
] as const;

/** Properties with direction-like values that are deliberately left alone. */
export const IGNORED_DIRECTIONAL_PROPS = [
  "vertical_direction", // up/down only (dripstone, icicle): vertical, rotation and mirroring never change it
] as const;

const DIRS = new Set<string>(ORDER);

function isFacing(v: string): v is Facing {
  return DIRS.has(v);
}

export function rotateFacing(f: Facing, turns: 0 | 1 | 2 | 3): Facing {
  return ORDER[(ORDER.indexOf(f) + turns) % 4] ?? f;
}

export function oppositeFacing(f: Facing): Facing {
  return rotateFacing(f, 2);
}

export function mirrorFacing(f: Facing, axis: "x" | "z"): Facing {
  const swap: Facing[] = axis === "x" ? ["east", "west"] : ["north", "south"];
  return swap.includes(f) ? oppositeFacing(f) : f;
}

/** Unit step of a facing on the ground plane: +x east, +z south. */
export function facingVector(f: Facing): readonly [dx: number, dz: number] {
  switch (f) {
    case "north":
      return [0, -1];
    case "east":
      return [1, 0];
    case "south":
      return [0, 1];
    case "west":
      return [-1, 0];
  }
}

interface Transform {
  readonly dir: (f: Facing) => Facing;
  readonly axis: (a: string) => string;
  readonly rotation: (r: number) => number;
  readonly flipHand: boolean;
}

function mapTokens(v: string, dir: (f: Facing) => Facing): string {
  return v
    .split("_")
    .map((t) => (isFacing(t) ? dir(t) : t))
    .join("_");
}

function swapHand(v: string): string {
  return v.replace(/left|right/, (m) => (m === "left" ? "right" : "left"));
}

function apply(s: BlockState, t: Transform, reg: Registry): BlockState {
  const def = reg.def(s.id);
  if (!def) return s;
  const props: Record<string, string> = { ...s.props };
  const allowed = (k: string, v: string): boolean => def.properties[k]?.includes(v) ?? false;
  const set = (k: string, v: string | undefined): void => {
    if (v !== undefined && allowed(k, v)) props[k] = v;
  };

  const facing = s.props["facing"];
  if (facing !== undefined && isFacing(facing)) set("facing", t.dir(facing));

  const axis = s.props["axis"];
  if (axis !== undefined) set("axis", t.axis(axis));

  const rotation = s.props["rotation"];
  if (rotation !== undefined && /^\d+$/.test(rotation)) set("rotation", String(t.rotation(Number(rotation))));

  // Side values travel with their direction; skip the whole move unless every target accepts its value.
  if (SIDES.every((k) => s.props[k] !== undefined)) {
    const moved = SIDES.map((k) => [t.dir(k), s.props[k] ?? ""] as const);
    if (moved.every(([k, v]) => allowed(k, v))) for (const [k, v] of moved) props[k] = v;
  }

  const orientation = s.props["orientation"];
  if (orientation !== undefined) set("orientation", mapTokens(orientation, t.dir));

  const shape = s.props["shape"];
  if (shape !== undefined) {
    const mapped = mapTokens(shape, t.dir);
    // Rail corners are written in one canonical word order (south_east, not east_south).
    const [a, b] = mapped.split("_");
    const swapped = a !== undefined && b !== undefined ? `${b}_${a}` : mapped;
    set("shape", allowed("shape", mapped) ? mapped : swapped);
    if (t.flipHand) set("shape", swapHand(props["shape"] ?? shape));
  }

  if (t.flipHand) {
    for (const k of ["hinge", "side_chain", "type"] as const) {
      const v = s.props[k];
      if (v !== undefined) set(k, swapHand(v));
    }
  }

  return { id: s.id, props };
}

/** Rotate `turns` quarter turns clockwise seen from above. */
export function rotateState(s: BlockState, turns: Turns, reg: Registry): BlockState {
  return apply(
    s,
    {
      dir: (f) => rotateFacing(f, turns),
      axis: (a) => (turns % 2 === 1 ? (a === "x" ? "z" : a === "z" ? "x" : a) : a),
      rotation: (r) => (r + 4 * turns) % 16,
      flipHand: false,
    },
    reg,
  );
}

/** Mirror across the plane perpendicular to `axis`: "x" reverses x, "z" reverses z. */
export function mirrorState(s: BlockState, axis: Exclude<Axis, "y">, reg: Registry): BlockState {
  return apply(
    s,
    {
      dir: (f) => mirrorFacing(f, axis),
      axis: (a) => a,
      rotation: (r) => (axis === "x" ? (16 - r) % 16 : (24 - r) % 16),
      flipHand: true,
    },
    reg,
  );
}
