import { getKey, setBlock, inBounds, transact, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { formatState } from "../state.js";
import { fail, ok, type Axis, type OpResult, type Result, type Vec3 } from "../types.js";
import { checkPoint, resolveBlock, type ShapeInput, type ShapeKind, type ShapeParams } from "./inputs.js";

/** Params each kind needs (tools.json: checked at run time). */
const REQUIRED = {
  line: ["from", "to"],
  cylinder: ["center", "radius", "height"],
  sphere: ["center", "radius"],
  dome: ["center", "radius"],
  arch: ["from", "to", "height"],
} as const satisfies Record<ShapeKind, readonly (keyof ShapeParams)[]>;

const MAX_RADIUS = 128;
const MAX_HEIGHT = 192;

/** Cell list of a shape; may extend outside the draft (the caller clips). */
type Cells = readonly Vec3[];

/** 3D line from a to b inclusive: n = longest axis, each step rounds half up. */
function lineCells(a: Vec3, b: Vec3): Cells {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const n = Math.max(Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2]));
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const at = (k: 0 | 1 | 2): number => a[k] + (n === 0 ? 0 : Math.floor((2 * d[k] * i + n) / (2 * n)));
    out.push([at(0), at(1), at(2)]);
  }
  return out;
}

/**
 * Round solids around `center`: `along` runs on `axis`, (b, c) are the two other axes.
 * sphere |p-c| <= r + 0.5; dome is the along >= 0 half; cylinder is a disc extruded 0..height-1 along `axis`.
 */
function roundCells(kind: "cylinder" | "sphere" | "dome", p: Required<Pick<ShapeParams, "center" | "radius">> & ShapeParams): Cells {
  const { center, radius: r } = p;
  const axis: Axis = p.axis ?? "y";
  const h = p.height ?? 0;
  const R2 = (r + 0.5) * (r + 0.5);
  const solid = (a: number, b: number, c: number): boolean => {
    const rad2 = b * b + c * c;
    switch (kind) {
      case "sphere":
        return a * a + rad2 <= R2;
      case "dome":
        return a >= 0 && a * a + rad2 <= R2;
      case "cylinder":
        return a >= 0 && a < h && rad2 <= R2;
    }
  };
  const lo = kind === "sphere" ? -r : 0;
  const hi = kind === "cylinder" ? h - 1 : r;
  const world = (a: number, b: number, c: number): Vec3 =>
    axis === "y"
      ? [center[0] + b, center[1] + a, center[2] + c]
      : axis === "x"
        ? [center[0] + a, center[1] + b, center[2] + c]
        : [center[0] + b, center[1] + c, center[2] + a];
  const hollow = p.hollow === true;
  const out: Vec3[] = [];
  for (let a = lo; a <= hi; a++) {
    for (let b = -r; b <= r; b++) {
      for (let c = -r; c <= r; c++) {
        if (!solid(a, b, c)) continue;
        // Closed 1-block shell: keep cells with a face neighbour outside the solid.
        if (hollow && solid(a - 1, b, c) && solid(a + 1, b, c) && solid(a, b - 1, c) && solid(a, b + 1, c) && solid(a, b, c - 1) && solid(a, b, c + 1)) continue;
        out.push(world(a, b, c));
      }
    }
  }
  return out;
}

/** Semi-ellipse in the vertical plane through the feet (same y, same x or z); one cell thick, face-connected. */
function archCells(from: Vec3, to: Vec3, height: number): Cells {
  const alongX = from[2] === to[2];
  const start = alongX ? Math.min(from[0], to[0]) : Math.min(from[2], to[2]);
  const span = Math.abs(alongX ? to[0] - from[0] : to[2] - from[2]);
  // Odd span: the two middle columns are the peak, so the ellipse is shrunk by half a cell.
  const shift = (span % 2) / 2;
  const half = span / 2 - shift;
  const top = (t: number): number => {
    const u = Math.max(0, Math.abs(t - span / 2) - shift);
    return half === 0 ? height : Math.round(height * Math.sqrt(Math.max(0, 1 - (u / half) ** 2)));
  };
  const out: Vec3[] = [];
  for (let t = 0; t <= span; t++) {
    const lo = t === 0 || t === span ? 0 : top(t * 2 <= span ? t - 1 : t + 1);
    for (let dy = lo; dy <= top(t); dy++) {
      out.push(alongX ? [start + t, from[1] + dy, from[2]] : [from[0], from[1] + dy, start + t]);
    }
  }
  return out;
}

function badInt(v: number | undefined, name: string, max: number): string | undefined {
  if (v === undefined) return undefined;
  return Number.isInteger(v) && v >= 1 && v <= max ? undefined : `${name} must be an integer 1..${max} (got ${v}).`;
}

export function shape(d: Draft, input: ShapeInput, reg: Registry): Result<OpResult> {
  const { kind, params: p } = input;
  if (!Object.hasOwn(REQUIRED, kind)) return fail("bad_params", `Unknown shape kind "${String(kind)}".`);
  const missing = REQUIRED[kind].filter((k) => p[k] === undefined);
  if (missing.length > 0) {
    return fail("bad_params", `shape ${kind} needs ${REQUIRED[kind].join(", ")}; missing: ${missing.join(", ")}.`);
  }
  const bad = badInt(p.radius, "radius", MAX_RADIUS) ?? badInt(p.height, "height", MAX_HEIGHT);
  if (bad) return fail("bad_params", `shape ${kind}: ${bad}`);

  for (const k of ["from", "to", "center"] as const) {
    const v = p[k];
    if (v) {
      const c = checkPoint(d, v, `params.${k}`);
      if (!c.ok) return c;
    }
  }
  const block = resolveBlock(d, input.block, reg, "block");
  if (!block.ok) return block;

  const { from, to, center, radius, height } = p;
  let cells: Cells;
  if (kind === "line" && from && to) cells = lineCells(from, to);
  else if (kind === "arch" && from && to && height !== undefined) {
    if (from[1] !== to[1]) return fail("bad_params", `shape arch: from and to must have the same y (got ${from[1]} and ${to[1]}).`);
    if ((from[0] === to[0]) === (from[2] === to[2])) {
      return fail("bad_params", "shape arch: from and to must differ and share x or z (axis-aligned span).");
    }
    cells = archCells(from, to, height);
  } else if ((kind === "cylinder" || kind === "sphere" || kind === "dome") && center && radius !== undefined) {
    cells = roundCells(kind, { ...p, center, radius });
  } else return fail("bad_params", `shape ${kind}: missing params.`);

  const key = formatState(block.value, reg);
  return transact(d, (work) => {
    let changed = 0;
    let clipped = 0;
    for (const c of cells) {
      if (!inBounds(work, c)) {
        clipped++;
        continue;
      }
      if (getKey(work, c) === key) continue;
      setBlock(work, c, block.value);
      changed++;
    }
    const [W, H, L] = work.size;
    const warnings = clipped > 0 ? [`${clipped} of ${cells.length} cells fall outside the draft (size ${W}x${H}x${L}) and were skipped.`] : [];
    return ok({ changed, warnings });
  });
}
