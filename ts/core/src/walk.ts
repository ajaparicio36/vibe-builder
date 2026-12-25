import { forEachCell, type Draft } from "./draft.js";
import { isAirKey, keyId } from "./inspect.js";
import type { Registry } from "./registry.js";
import { loadShapes, shapeBoxes } from "./render/scene.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

/** How a cell behaves for a player on foot. Climb cells are open and can be moved through vertically. */
const OPEN = 0;
const SOLID = 1;
const CLIMB = 2;
/** Fences and walls: they block, but nobody steps up onto them. */
const TALL = 3;
/** Trapdoors: open, and part of the ladder when they sit on top of one. */
const HATCH = 4;
/** Flag on SOLID: natural ground, so its surface at the edge of a draft counts as outside. */
const SOIL = 8;

const CLIMB_RE = /:(ladder|vine|scaffolding|water|twisting_vines(_plant)?|weeping_vines(_plant)?|cave_vines(_plant)?)$/;
const OPEN_RE =
  /(_door|_fence_gate|torch|lantern|_chain|:chain|_sign|_button|:lever|_banner|candle|flower_pot|:potted_\w+|tripwire(_hook)?|cobweb|lightning_rod|end_rod|:light|:structure_void)$/;
const HATCH_RE = /_trapdoor$/;
const SOIL_RE =
  /:(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|dirt_path|farmland|sand|red_sand|gravel|mud|moss_block|snow_block)$/;
const LIGHT_RE =
  /(torch|lantern|glowstone|shroomlight|froglight|campfire|end_rod|:light|:lava|:fire|:beacon|glow_lichen)$/;
const TALL_RE = /(_fence|_wall)$/;

function kindOf(key: string, reg: Registry): number {
  const id = keyId(key);
  if (isAirKey(key, reg)) return OPEN;
  if (CLIMB_RE.test(id)) return CLIMB;
  if (HATCH_RE.test(id)) return HATCH;
  if (SOIL_RE.test(id)) return SOLID | SOIL;
  if (OPEN_RE.test(id)) return OPEN;
  if (TALL_RE.test(id)) return TALL;
  const boxes = shapeBoxes(key, reg, loadShapes());
  if (boxes === "cross") return OPEN;
  // carpets, plates, rails and thin snow do not block a walker
  return boxes !== "cube" && boxes.every((b) => b[4] <= 3) ? OPEN : SOLID;
}

export interface Door {
  /** Lower half. */
  readonly pos: Vec3;
  readonly facing: string;
  readonly id: string;
}

/** Where a player can stand in a draft. The ground outside and under the draft is at y=0. */
export interface WalkMap {
  readonly size: Vec3;
  readonly doors: readonly Door[];
  readonly lights: readonly Vec3[];
  /** Blocks a walker. */
  solid(x: number, y: number, z: number): boolean;
  /** Open to a walker: air, doors, ladders, small decorations. */
  free(x: number, y: number, z: number): boolean;
  climb(x: number, y: number, z: number): boolean;
  /** Natural ground such as grass or sand. */
  soil(x: number, y: number, z: number): boolean;
  /** One above the topmost solid block of the draft. */
  readonly top: number;
  /** Two open cells to stand in, on something solid or on a climbable. */
  stand(x: number, y: number, z: number): boolean;
  /** Something solid (leaves excepted) is overhead. */
  covered(x: number, y: number, z: number): boolean;
}

export function walkMap(d: Draft, reg: Registry): WalkMap {
  const [W, H, L] = d.size;
  const kinds = new Uint8Array(W * H * L);
  const roof = new Int16Array(W * L).fill(-1); // topmost solid, non-leaf cell per column
  const byKey = new Map<string, { kind: number; roof: boolean; light: boolean; door: { facing: string; id: string } | undefined }>();
  const doors: Door[] = [];
  const lights: Vec3[] = [];
  let top = 0;
  let i = 0;
  forEachCell(d, (x, y, z, key) => {
    let info = byKey.get(key);
    if (!info) {
      const kind = kindOf(key, reg);
      const id = keyId(key);
      const s = parseState(key, reg);
      const props = s.ok ? s.value.props : {};
      const lower = id.endsWith("_door") && props["half"] === "lower" ? { facing: props["facing"] ?? "north", id } : undefined;
      const light = LIGHT_RE.test(id) ? props["lit"] !== "false" : props["lit"] === "true" && /(candle|redstone_lamp|copper_bulb)$/.test(id);
      info = { kind, roof: (kind & SOLID) === SOLID && kind !== TALL && !id.endsWith("_leaves"), light, door: lower };
      byKey.set(key, info);
    }
    kinds[i++] = info.kind;
    if (info.roof) {
      roof[x + z * W] = y; // y only grows
      top = y + 1;
    }
    if (info.light) lights.push([x, y, z]);
    if (info.door) doors.push({ pos: [x, y, z], ...info.door });
  });
  const kind = (x: number, y: number, z: number): number =>
    y < 0 ? SOLID : x < 0 || z < 0 || x >= W || z >= L || y >= H ? OPEN : (kinds[x + z * W + y * W * L] ?? OPEN);
  const free = (x: number, y: number, z: number): boolean => {
    const k = kind(x, y, z);
    return k === OPEN || k === CLIMB || k === HATCH;
  };
  const climb = (x: number, y: number, z: number): boolean => {
    const k = kind(x, y, z);
    return k === CLIMB || (k === HATCH && kind(x, y - 1, z) === CLIMB);
  };
  return {
    size: d.size,
    doors,
    lights,
    top,
    free,
    climb,
    solid: (x, y, z) => !free(x, y, z),
    soil: (x, y, z) => (kind(x, y, z) & SOIL) !== 0,
    stand: (x, y, z) =>
      free(x, y, z) && free(x, y + 1, z) && ((kind(x, y - 1, z) & ~SOIL) === SOLID || climb(x, y, z)),
    covered: (x, y, z) => x >= 0 && z >= 0 && x < W && z < L && (roof[x + z * W] ?? -1) > y,
  };
}

const MAX_STOREYS = 4;

/**
 * Floor levels (the y a player's feet are at) with the most covered standing room, lowest first, at most 4.
 * Counts only cells inside `from..to` (inclusive) but still sees roofs above it.
 */
export function storeys(m: WalkMap, from: Vec3 = [0, 0, 0], to: Vec3 = [m.size[0] - 1, m.size[1] - 1, m.size[2] - 1]): number[] {
  const levels: { y: number; n: number }[] = [];
  for (let y = from[1]; y <= to[1]; y++) {
    let n = 0;
    for (let z = from[2]; z <= to[2]; z++) for (let x = from[0]; x <= to[0]; x++) if (m.covered(x, y, z) && m.stand(x, y, z)) n++;
    if (n > 0) levels.push({ y, n });
  }
  levels.sort((a, b) => b.n - a.n || a.y - b.y);
  const enough = Math.max(6, (levels[0]?.n ?? 0) * 0.2);
  const out: number[] = [];
  for (const { y, n } of levels) {
    if (n >= enough && out.length < MAX_STOREYS && out.every((o) => Math.abs(o - y) >= 3)) out.push(y);
  }
  return out.sort((a, b) => a - b);
}
