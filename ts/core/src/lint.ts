import { FALLING_TYPES } from "./data/falling-types.js";
import { forEachCell, getKey, type Draft } from "./draft.js";
import { isAirKey, keyId } from "./inspect.js";
import type { Registry } from "./registry.js";
import { facingVector } from "./rotate.js";
import { parseState } from "./state.js";
import type { Facing, Vec3 } from "./types.js";

export type LintRule =
  | "gravity"
  | "unsupported"
  | "half_block"
  | "soil"
  | "loose_fluid"
  | "detached"
  | "no_entrance"
  | "blocked_door";

export interface LintIssue {
  severity: "error" | "warning";
  rule: LintRule;
  pos: Vec3;
  message: string;
}

export interface LintReport {
  errors: number;
  warnings: number;
  issues: LintIssue[];
}

const MAX_ISSUES = 100;
/** Enclosed standing cells below this count are voids (a chimney flue, a wall gap), not a room. */
const ROOM_MIN = 4;

function isDoor(id: string): boolean {
  return id.endsWith("_door");
}

/** Blocks that need a non-air cell directly below (registry `type` values). */
const FLOOR_TYPES: ReadonlySet<string> = new Set([
  "minecraft:torch",
  "minecraft:redstone_torch",
  "minecraft:standing_sign",
  "minecraft:redstone_wire",
  "minecraft:rail",
  "minecraft:powered_rail",
  "minecraft:detector_rail",
  "minecraft:wool_carpet",
  "minecraft:carpet",
  "minecraft:mossy_carpet",
  "minecraft:pressure_plate",
  "minecraft:weighted_pressure_plate",
]);

/** Plants that also need soil (warning) and a non-air cell below (error). */
const VEGETATION_TYPES: ReadonlySet<string> = new Set([
  "minecraft:sapling",
  "minecraft:flower",
  "minecraft:tall_grass", // short_grass and fern
  "minecraft:bush",
  "minecraft:double_plant",
  "minecraft:tall_flower",
]);

/** Blocks attached to the wall opposite their `facing`. */
const WALL_TYPES: ReadonlySet<string> = new Set([
  "minecraft:wall_torch",
  "minecraft:redstone_wall_torch",
  "minecraft:wall_sign",
  "minecraft:ladder",
]);

type SoilKind = "vegetation" | "crops" | "cactus" | "sugar_cane";

/** Registry tags listing valid soil per plant kind (the `dirt` tag lacks grass_block, so it is not used). */
const SOIL_TAG = {
  vegetation: "supports_vegetation",
  crops: "supports_crops",
  cactus: "supports_cactus",
  sugar_cane: "supports_sugar_cane",
} as const satisfies Record<SoilKind, string>;

const SOIL_NAME = {
  vegetation: "dirt, grass_block, podzol, moss or similar",
  crops: "farmland",
  cactus: "sand or red_sand",
  sugar_cane: "dirt, grass_block, sand or similar",
} as const satisfies Record<SoilKind, string>;

const FACINGS: readonly Facing[] = ["north", "east", "south", "west"];

interface Info {
  readonly air: boolean;
  readonly id: string;
  readonly props: Readonly<Record<string, string>>;
  readonly falling: boolean;
  readonly floor: boolean;
  readonly wall: boolean;
  readonly mount: boolean; // button or lever
  readonly lantern: boolean;
  readonly fluid: boolean;
  readonly soil: SoilKind | null;
  readonly interesting: boolean;
}

function soilKind(type: string, id: string, tags: readonly string[]): SoilKind | null {
  if (VEGETATION_TYPES.has(type)) return "vegetation";
  if (tags.includes("minecraft:crops")) return "crops";
  if (id === "minecraft:cactus") return "cactus";
  if (id === "minecraft:sugar_cane") return "sugar_cane";
  return null;
}

function classify(key: string, reg: Registry): Info {
  const id = keyId(key);
  const def = reg.def(id);
  const type = def?.type ?? "";
  const parsed = parseState(key, reg);
  const props = parsed.ok ? parsed.value.props : {};
  const air = isAirKey(key, reg);
  const soil = air ? null : soilKind(type, id, def?.tags ?? []);
  const falling = (FALLING_TYPES as readonly string[]).includes(type);
  const floor = FLOOR_TYPES.has(type) || soil !== null;
  const wall = WALL_TYPES.has(type);
  const mount = type === "minecraft:button" || type === "minecraft:lever";
  const lantern = type.endsWith("lantern");
  const fluid = type === "minecraft:liquid" && props["level"] === "0";
  const paired = props["half"] === "lower" || props["half"] === "upper" || props["part"] !== undefined;
  return {
    air,
    id,
    props,
    falling,
    floor,
    wall,
    mount,
    lantern,
    fluid,
    soil,
    interesting: !air && (falling || floor || wall || mount || lantern || fluid || paired),
  };
}

const tagCache = new WeakMap<Registry, Map<string, ReadonlySet<string>>>();

function tagSet(reg: Registry, tag: string): ReadonlySet<string> {
  let perReg = tagCache.get(reg);
  if (!perReg) {
    perReg = new Map();
    tagCache.set(reg, perReg);
  }
  let set = perReg.get(tag);
  if (!set) {
    set = new Set(reg.byTag(tag));
    perReg.set(tag, set);
  }
  return set;
}

function asFacing(v: string | undefined): Facing | undefined {
  return FACINGS.find((f) => f === v);
}

function posText(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function lint(d: Draft, reg: Registry): LintReport {
  const [W, H, L] = d.size;
  const n = W * H * L;
  const occ = new Uint8Array(n);
  const doorAt = new Uint8Array(n);
  const infos = new Map<string, Info>();
  const infoOf = (key: string): Info => {
    let info = infos.get(key);
    if (!info) {
      info = classify(key, reg);
      infos.set(key, info);
    }
    return info;
  };

  // Pass 1: occupancy plus the cells that some rule cares about.
  const cells: { x: number; y: number; z: number; info: Info }[] = [];
  let idx = 0;
  forEachCell(d, (x, y, z, key) => {
    const info = infoOf(key);
    if (!info.air) occ[idx] = 1;
    if (isDoor(info.id)) doorAt[idx] = 1;
    if (info.interesting) cells.push({ x, y, z, info });
    idx++;
  });

  /** Non-air or ground. Below y=0 is solid ground; every other cell outside the draft is air. */
  const solidAt = (x: number, y: number, z: number): boolean => {
    if (x < 0 || x >= W || z < 0 || z >= L || y >= H) return false;
    if (y < 0) return true;
    return occ[x + z * W + y * W * L] === 1;
  };

  const errors: LintIssue[] = [];
  const warnings: LintIssue[] = [];
  const error = (rule: LintRule, x: number, y: number, z: number, message: string): void => {
    errors.push({ severity: "error", rule, pos: [x, y, z], message });
  };

  for (const { x, y, z, info } of cells) {
    const at = posText(x, y, z);
    const name = info.id;

    if (info.falling && !solidAt(x, y - 1, z)) {
      error(
        "gravity",
        x,
        y,
        z,
        `${name} at ${at} will fall: nothing below it. Place a solid block at ${posText(x, y - 1, z)} or replace it with a non-falling block.`,
      );
    }

    // Unsupported: where must the supporting block be?
    const half = info.props["half"];
    let support: { cell: readonly [number, number, number]; where: string } | null = null;
    if (info.floor && half !== "upper") support = { cell: [x, y - 1, z], where: "below" };
    else if (info.lantern) {
      support =
        info.props["hanging"] === "true"
          ? { cell: [x, y + 1, z], where: "above (hanging)" }
          : { cell: [x, y - 1, z], where: "below" };
    } else if (info.wall || info.mount) {
      const facing = asFacing(info.props["facing"]);
      const face = info.props["face"];
      if (info.mount && face === "floor") support = { cell: [x, y - 1, z], where: "below" };
      else if (info.mount && face === "ceiling") support = { cell: [x, y + 1, z], where: "above" };
      else if (facing) {
        const [dx, dz] = facingVector(facing);
        support = { cell: [x - dx, y, z - dz], where: `behind (opposite of facing=${facing})` };
      }
    }
    if (support && !solidAt(...support.cell)) {
      error(
        "unsupported",
        x,
        y,
        z,
        `${name} at ${at} has no supporting block ${support.where} at ${posText(...support.cell)}. Add a block there or move it.`,
      );
    }

    // Half blocks: doors and tall plants (half lower/upper), beds (part foot/head).
    if (half === "lower" || half === "upper") {
      const other = getKey(d, [x, y + (half === "lower" ? 1 : -1), z]);
      const o = infoOf(other);
      const want = half === "lower" ? "upper" : "lower";
      if (o.id !== name || o.props["half"] !== want) {
        error(
          "half_block",
          x,
          y,
          z,
          `${name} ${half} half at ${at} is missing its ${want} half at ${posText(x, y + (half === "lower" ? 1 : -1), z)}. Place the matching ${want} half there or remove this block.`,
        );
      }
    }
    const part = info.props["part"];
    const facing = asFacing(info.props["facing"]);
    if ((part === "foot" || part === "head") && facing) {
      const [dx, dz] = facingVector(facing);
      const s = part === "foot" ? 1 : -1;
      const ox = x + s * dx;
      const oz = z + s * dz;
      const o = infoOf(getKey(d, [ox, y, oz]));
      const want = part === "foot" ? "head" : "foot";
      if (o.id !== name || o.props["part"] !== want || o.props["facing"] !== facing) {
        error(
          "half_block",
          x,
          y,
          z,
          `${name} ${part} at ${at} is missing its ${want} at ${posText(ox, y, oz)} (same facing=${facing}). Place the ${want} there or remove this block.`,
        );
      }
    }

    // Soil: only when something is below (an empty cell below is already an unsupported error).
    if (info.soil && half !== "upper" && y > 0 && solidAt(x, y - 1, z)) {
      const below = keyId(getKey(d, [x, y - 1, z]));
      const ok = tagSet(reg, SOIL_TAG[info.soil]).has(below) || below === name;
      if (!ok) {
        warnings.push({
          severity: "warning",
          rule: "soil",
          pos: [x, y, z],
          message: `${name} at ${at} is on ${below}, which cannot grow it. Put ${SOIL_NAME[info.soil]} at ${posText(x, y - 1, z)} (or accept it as decoration).`,
        });
      }
    }

    // Blocked door: a solid block right in front of or behind the lower half.
    if (isDoor(name) && half === "lower" && facing) {
      const [dx, dz] = facingVector(facing);
      const sides = [
        [x + dx, z + dz],
        [x - dx, z - dz],
      ] as const;
      for (const [sx, sz] of sides) {
        if (solidAt(sx, y, sz) && doorAt[sx + sz * W + y * W * L] !== 1) {
          warnings.push({
            severity: "warning",
            rule: "blocked_door",
            pos: [x, y, z],
            message: `${name} at ${at} is blocked by a block at ${posText(sx, y, sz)}. Clear that cell so the door can be walked through.`,
          });
        }
      }
    }

    // Loose fluid: source level 0 with air to the sides or below.
    if (info.fluid) {
      const leaks: string[] = [];
      if (!solidAt(x, y - 1, z)) leaks.push("below");
      for (const f of FACINGS) {
        const [dx, dz] = facingVector(f);
        if (!solidAt(x + dx, y, z + dz)) leaks.push(f);
      }
      if (leaks.length > 0) {
        error(
          "loose_fluid",
          x,
          y,
          z,
          `${name} source at ${at} is open to air (${leaks.join(", ")}) and will flow. Wall it in with solid blocks or remove it.`,
        );
      }
    }
  }

  // Detached: 26-connected components of non-air cells; all but the largest are floating pieces.
  const visited = new Uint8Array(n);
  const stack = new Int32Array(n);
  const comps: { count: number; min: [number, number, number]; max: [number, number, number] }[] = [];
  const LW = W * L;
  for (let start = 0; start < n; start++) {
    if (occ[start] !== 1 || visited[start] === 1) continue;
    visited[start] = 1;
    let sp = 0;
    stack[sp++] = start;
    const comp = { count: 0, min: [W, H, L] as [number, number, number], max: [-1, -1, -1] as [number, number, number] };
    while (sp > 0) {
      const i = stack[--sp] ?? 0;
      const x = i % W;
      const z = Math.floor(i / W) % L;
      const y = Math.floor(i / LW);
      comp.count++;
      comp.min = [Math.min(comp.min[0], x), Math.min(comp.min[1], y), Math.min(comp.min[2], z)];
      comp.max = [Math.max(comp.max[0], x), Math.max(comp.max[1], y), Math.max(comp.max[2], z)];
      for (let ny = Math.max(0, y - 1); ny <= Math.min(H - 1, y + 1); ny++) {
        for (let nz = Math.max(0, z - 1); nz <= Math.min(L - 1, z + 1); nz++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(W - 1, x + 1); nx++) {
            const j = nx + nz * W + ny * LW;
            if (occ[j] === 1 && visited[j] === 0) {
              visited[j] = 1;
              stack[sp++] = j;
            }
          }
        }
      }
    }
    comps.push(comp);
  }
  let largest = 0;
  comps.forEach((c, i) => {
    if (c.count > (comps[largest]?.count ?? 0)) largest = i;
  });
  comps.forEach((c, i) => {
    if (i === largest) return;
    error(
      "detached",
      c.min[0],
      c.min[1],
      c.min[2],
      `${c.count} block${c.count === 1 ? "" : "s"} at ${posText(...c.min)}..${posText(...c.max)} are not connected to the main structure (even diagonally). Connect them or remove them.`,
    );
  });

  // No entrance: flood the outside through air and doors from every open face of the box (not the ground);
  // standing cells (floor below, headroom above) the flood never reaches form a room nobody can walk into.
  const reached = new Uint8Array(n);
  let qp = 0;
  const passable = (i: number): boolean => occ[i] !== 1 || doorAt[i] === 1;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        const edge = x === 0 || x === W - 1 || z === 0 || z === L - 1 || y === H - 1;
        const i = x + z * W + y * LW;
        if (edge && passable(i)) {
          reached[i] = 1;
          stack[qp++] = i;
        }
      }
    }
  }
  while (qp > 0) {
    const i = stack[--qp] ?? 0;
    const x = i % W;
    const z = Math.floor(i / W) % L;
    const y = Math.floor(i / LW);
    const next = [
      x > 0 ? i - 1 : -1,
      x < W - 1 ? i + 1 : -1,
      z > 0 ? i - W : -1,
      z < L - 1 ? i + W : -1,
      y > 0 ? i - LW : -1,
      y < H - 1 ? i + LW : -1,
    ];
    for (const j of next) {
      if (j >= 0 && reached[j] === 0 && passable(j)) {
        reached[j] = 1;
        stack[qp++] = j;
      }
    }
  }
  let room = 0;
  const rmin: [number, number, number] = [W, H, L];
  const rmax: [number, number, number] = [-1, -1, -1];
  for (let i = 0; i < n; i++) {
    if (occ[i] === 1 || reached[i] === 1) continue;
    const x = i % W;
    const z = Math.floor(i / W) % L;
    const y = Math.floor(i / LW);
    const headroom = y + 1 < H && occ[i + LW] !== 1 && reached[i + LW] === 0;
    if (!headroom || !solidAt(x, y - 1, z)) continue;
    room++;
    rmin[0] = Math.min(rmin[0], x);
    rmin[1] = Math.min(rmin[1], y);
    rmin[2] = Math.min(rmin[2], z);
    rmax[0] = Math.max(rmax[0], x);
    rmax[1] = Math.max(rmax[1], y);
    rmax[2] = Math.max(rmax[2], z);
  }
  if (room >= ROOM_MIN) {
    error(
      "no_entrance",
      rmin[0],
      rmin[1],
      rmin[2],
      `The enclosed space at ${posText(...rmin)}..${posText(...rmax)} (${room} floor cells) has no way in: no door or opening connects it to the outside. Place a door in an outer wall at floor level (place feature door).`,
    );
  }

  return {
    errors: errors.length,
    warnings: warnings.length,
    issues: [...errors, ...warnings].slice(0, MAX_ISSUES),
  };
}
