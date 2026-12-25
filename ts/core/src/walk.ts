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

const CLIMB_RE = /:(ladder|vine|scaffolding|water|twisting_vines(_plant)?|weeping_vines(_plant)?|cave_vines(_plant)?)$/;
const OPEN_RE =
  /(_door|trapdoor|_fence_gate|torch|lantern|_chain|:chain|_sign|_button|:lever|_banner|candle|flower_pot|:potted_\w+|tripwire(_hook)?|cobweb|lightning_rod|end_rod|:light|:structure_void)$/;
const TALL_RE = /(_fence|_wall)$/;

function kindOf(key: string, reg: Registry): number {
  const id = keyId(key);
  if (isAirKey(key, reg)) return OPEN;
  if (CLIMB_RE.test(id)) return CLIMB;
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
  /** Two open cells to stand in, on something solid or on a climbable. */
  stand(x: number, y: number, z: number): boolean;
  /** Something solid (leaves excepted) is overhead. */
  covered(x: number, y: number, z: number): boolean;
}

export function walkMap(d: Draft, reg: Registry): WalkMap {
  const [W, H, L] = d.size;
  const kinds = new Uint8Array(W * H * L);
  const roof = new Int16Array(W * L).fill(-1); // topmost solid, non-leaf cell per column
  const byKey = new Map<string, { kind: number; roof: boolean; door: { facing: string; id: string } | undefined }>();
  const doors: Door[] = [];
  let i = 0;
  forEachCell(d, (x, y, z, key) => {
    let info = byKey.get(key);
    if (!info) {
      const kind = kindOf(key, reg);
      const id = keyId(key);
      const s = id.endsWith("_door") ? parseState(key, reg) : undefined;
      const lower = s?.ok === true && s.value.props["half"] === "lower" ? { facing: s.value.props["facing"] ?? "north", id } : undefined;
      info = { kind, roof: kind === SOLID && !id.endsWith("_leaves"), door: lower };
      byKey.set(key, info);
    }
    kinds[i++] = info.kind;
    if (info.roof) roof[x + z * W] = y; // y only grows
    if (info.door) doors.push({ pos: [x, y, z], ...info.door });
  });
  const kind = (x: number, y: number, z: number): number =>
    y < 0 ? SOLID : x < 0 || z < 0 || x >= W || z >= L || y >= H ? OPEN : (kinds[x + z * W + y * W * L] ?? OPEN);
  const free = (k: number): boolean => k === OPEN || k === CLIMB;
  return {
    size: d.size,
    doors,
    stand: (x, y, z) =>
      free(kind(x, y, z)) && free(kind(x, y + 1, z)) && (kind(x, y - 1, z) === SOLID || kind(x, y, z) === CLIMB),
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
