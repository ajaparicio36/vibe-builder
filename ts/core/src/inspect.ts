import { checkpointDraft, forEachCell, getKey, type Draft } from "./draft.js";
import type { Registry } from "./registry.js";
import { fail, ok, type Axis, type Region, type Result, type Vec3 } from "./types.js";

/** Block id of a canonical state key (`minecraft:oak_stairs[...]` -> `minecraft:oak_stairs`). */
export function keyId(key: string): string {
  const i = key.indexOf("[");
  return i < 0 ? key : key.slice(0, i);
}

/** True for air, cave_air and void_air (every block whose registry type is `minecraft:air`). */
export function isAirKey(key: string, reg: Registry): boolean {
  return reg.def(keyId(key))?.type === "minecraft:air";
}

interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

function grow(b: Bounds | null, x: number, y: number, z: number): Bounds {
  if (!b) return { min: [x, y, z], max: [x, y, z] };
  b.min = [Math.min(b.min[0], x), Math.min(b.min[1], y), Math.min(b.min[2], z)];
  b.max = [Math.max(b.max[0], x), Math.max(b.max[1], y), Math.max(b.max[2], z)];
  return b;
}

function toRegion(b: Bounds | null): Region | null {
  return b ? { from: b.min, to: b.max } : null;
}

export interface Stats {
  size: Vec3;
  bbox: Region | null;
  nonAir: number;
  airRatio: number;
  counts: { id: string; count: number }[];
}

export function stats(d: Draft, reg: Registry): Stats {
  const total = d.size[0] * d.size[1] * d.size[2];
  const byId = new Map<string, number>();
  const air = new Map<string, boolean>();
  let nonAir = 0;
  let bounds: Bounds | null = null;
  forEachCell(d, (x, y, z, key) => {
    let isAir = air.get(key);
    if (isAir === undefined) {
      isAir = isAirKey(key, reg);
      air.set(key, isAir);
    }
    if (isAir) return;
    nonAir++;
    const id = keyId(key);
    byId.set(id, (byId.get(id) ?? 0) + 1);
    bounds = grow(bounds, x, y, z);
  });
  const counts = [...byId].map(([id, count]) => ({ id, count }));
  counts.sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1));
  return {
    size: d.size,
    bbox: toRegion(bounds),
    nonAir,
    airRatio: Math.round(((total - nonAir) / total) * 100) / 100,
    counts,
  };
}

const SLICE_CHARS = "#@%&*+=OXABCDEFGHIJKLMNPQRSTUVWYZabcdefghijklmnopqrstuvwxyz0123456789";

const ORIENTATION = {
  y: "rows: z (north, z=0, at top) | cols: x (west, x=0, at left)",
  x: "rows: y (top = max y) | cols: z (north, z=0, at left)",
  z: "rows: y (top = max y) | cols: x (west, x=0, at left)",
} as const satisfies Record<Axis, string>;

/** ASCII view of one plane; `.` is air, other cells get a legend character by frequency. */
export function slice(d: Draft, axis: Axis, index: number, reg: Registry): Result<string> {
  const [W, H, L] = d.size;
  const len = axis === "x" ? W : axis === "y" ? H : L;
  if (!Number.isInteger(index) || index < 0 || index >= len) {
    return fail(
      "out_of_bounds",
      `slice ${axis}=${index} is outside the draft (size ${W}x${H}x${L}); ${axis} must be an integer from 0 to ${len - 1}.`,
    );
  }
  const rowCount = axis === "y" ? L : H;
  const colCount = axis === "z" ? W : axis === "x" ? L : W;
  const grid: string[][] = [];
  const freq = new Map<string, number>();
  for (let r = 0; r < rowCount; r++) {
    const row: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const key =
        axis === "y"
          ? getKey(d, [c, index, r])
          : axis === "x"
            ? getKey(d, [index, H - 1 - r, c])
            : getKey(d, [c, H - 1 - r, index]);
      row.push(key);
      if (!isAirKey(key, reg)) freq.set(key, (freq.get(key) ?? 0) + 1);
    }
    grid.push(row);
  }
  const ranked = [...freq].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const charOf = new Map<string, string>();
  ranked.forEach(([key], i) => charOf.set(key, SLICE_CHARS[i] ?? "?"));
  const overflow = ranked.length - SLICE_CHARS.length;
  const lines = [
    `slice ${axis}=${index} of ${W}x${H}x${L} | ${ORIENTATION[axis]}`,
    ...grid.map((row) => row.map((key) => charOf.get(key) ?? ".").join("")),
    ...ranked.slice(0, SLICE_CHARS.length).map(([key], i) => `${SLICE_CHARS[i]} = ${key}`),
    ...(overflow > 0 ? [`? = ${overflow} more states (slice the draft smaller)`] : []),
  ];
  return ok(lines.join("\n"));
}

export interface DiffReport {
  changed: number;
  bbox: Region | null;
  sample: { pos: Vec3; from: string; to: string }[];
}

const DIFF_SAMPLE_CAP = 20;

/** Cells that differ from a checkpoint (air variants count as equal), in x + z*W + y*W*L order. */
export function diff(d: Draft, checkpointName: string, reg: Registry): Result<DiffReport> {
  const cp = checkpointDraft(d, checkpointName);
  if (!cp.ok) return cp;
  let changed = 0;
  let bounds: Bounds | null = null;
  const sample: DiffReport["sample"] = [];
  forEachCell(d, (x, y, z, to) => {
    const from = getKey(cp.value, [x, y, z]);
    if (from === to || (isAirKey(from, reg) && isAirKey(to, reg))) return;
    changed++;
    bounds = grow(bounds, x, y, z);
    if (sample.length < DIFF_SAMPLE_CAP) sample.push({ pos: [x, y, z], from, to });
  });
  return ok({ changed, bbox: toRegion(bounds), sample });
}
