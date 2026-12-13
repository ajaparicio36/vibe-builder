import { getBlock, getKey, inBounds, resolveRef, setBlock, transact, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { oppositeFacing } from "../rotate.js";
import { formatState, withProps } from "../state.js";
import { fail, ok, type BlockState, type Facing, type OpResult, type Result, type Vec3 } from "../types.js";
import { checkRegion, resolveBlock, type RoofInput } from "./inputs.js";

type RoofCell =
  | { readonly p: Vec3; readonly kind: "stair"; readonly facing: Facing }
  | { readonly p: Vec3; readonly kind: "slab" | "wall" };

const AIR = "minecraft:air";

function stairState(b: BlockState, facing: Facing, reg: Registry): Result<BlockState> {
  const props = reg.def(b.id)?.properties ?? {};
  if (!("facing" in props) || !("half" in props) || !("shape" in props)) {
    return fail("bad_params", `stairs must be a stair block (got ${b.id}); try minecraft:oak_stairs or a stair @role.`);
  }
  return withProps(b, { facing, half: "bottom", shape: "straight" }, reg);
}

function slabState(b: BlockState, reg: Registry): Result<BlockState> {
  if (!("type" in (reg.def(b.id)?.properties ?? {}))) {
    return fail("bad_params", `slab must be a slab block (got ${b.id}); try minecraft:oak_slab or a slab @role.`);
  }
  return withProps(b, { type: "bottom" }, reg);
}

/** Builds a gable, hip, shed or flat roof over a region; stair facing, ridge and gable ends are computed. */
export function roof(d: Draft, input: RoofInput, reg: Registry): Result<OpResult> {
  const box = checkRegion(d, input.region, "region");
  if (!box.ok) return box;
  const { min, max } = box.value;
  const o = input.overhang ?? 0;
  if (!Number.isInteger(o) || o < 0 || o > 3) return fail("bad_params", `overhang must be an integer 0..3 (got ${o}).`);
  if (input.axis !== undefined && input.axis !== "x" && input.axis !== "z") {
    return fail("bad_params", `axis must be "x" or "z" (got ${String(input.axis)}).`);
  }
  const axis = input.axis ?? (max[0] - min[0] >= max[2] - min[2] ? "x" : "z");
  const y0 = min[1];
  const [rLo, rHi] = axis === "x" ? [min[0], max[0]] : [min[2], max[2]];
  const [cLo, cHi] = axis === "x" ? [min[2], max[2]] : [min[0], max[0]];
  const sc = cHi - cLo + 1;
  const sr = rHi - rLo + 1;
  const pos = (r: number, c: number, y: number): Vec3 => (axis === "x" ? [r, y, c] : [c, y, r]);
  const crossPos: Facing = axis === "x" ? "south" : "east";
  const ridgePos: Facing = axis === "x" ? "east" : "south";
  const { style } = input;

  const stairs = style === "flat" ? undefined : resolveBlock(d, input.stairs, reg, "stairs");
  if (stairs && !stairs.ok) return stairs;
  const slabRes = input.slab === undefined ? undefined : resolveBlock(d, input.slab, reg, "slab");
  if (slabRes && !slabRes.ok) return slabRes;
  const slab = slabRes?.ok ? slabState(slabRes.value, reg) : undefined;
  if (slab && !slab.ok) return slab;

  const needY = { gable: y0 + Math.floor((sc - 1) / 2), hip: y0 + Math.floor((Math.min(sc, sr) - 1) / 2), shed: y0 + sc - 1, flat: y0 }[style];
  if (needY > max[1]) {
    return fail(
      "bad_params",
      `roof needs y up to ${needY}: the ${style} ridge reaches y ${needY} but the region ends at y ${max[1]}. Raise region.to y to ${needY}, or use a narrower span.`,
    );
  }
  const oddSpan = style === "gable" ? (sc + 2 * o) % 2 === 1 : style === "hip" ? (Math.min(sc, sr) + 2 * o) % 2 === 1 : style === "flat";
  if (oddSpan && !slab) {
    return fail("bad_params", `odd span needs slab: pass slab (a slab block or @role) so the ${style} roof can close its ${style === "flat" ? "layer" : "ridge"}.`);
  }

  const cells: RoofCell[] = [];
  const stair = (r: number, c: number, y: number, facing: Facing): void => void cells.push({ p: pos(r, c, y), kind: "stair", facing });
  const slabAt = (r: number, c: number, y: number): void => void cells.push({ p: pos(r, c, y), kind: "slab" });

  if (style === "gable" || style === "shed") {
    const cFrom = cLo - o;
    const cTo = style === "gable" ? cHi + o : cHi;
    const span = cTo - cFrom + 1;
    for (let c = cFrom; c <= cTo; c++) {
      const i = c - cFrom;
      const k = style === "gable" ? Math.min(i, span - 1 - i) : i;
      for (let r = rLo - o; r <= rHi + o; r++) {
        if (style === "gable" && i === span - 1 - i) slabAt(r, c, y0 - o + k);
        else stair(r, c, y0 - o + k, style === "shed" || i < span - 1 - i ? crossPos : oppositeFacing(crossPos));
      }
    }
    for (const r of [rLo, rHi]) {
      for (let c = cLo; c <= cHi; c++) {
        const h = y0 + (style === "gable" ? Math.min(c - cLo, cHi - c) : c - cLo);
        for (let y = y0; y < h; y++) cells.push({ p: pos(r, c, y), kind: "wall" });
      }
    }
  } else if (style === "hip") {
    const [cl, ch, rl, rh] = [cLo - o, cHi + o, rLo - o, rHi + o];
    const m = Math.min(ch - cl, rh - rl) + 1;
    for (let c = cl; c <= ch; c++) {
      for (let r = rl; r <= rh; r++) {
        const k = Math.min(c - cl, ch - c, r - rl, rh - r);
        const y = y0 - o + k;
        if (m % 2 === 1 && 2 * k === m - 1) slabAt(r, c, y);
        // Corners take the cross-axis slope (§4.14); auto-shape turns them into outer_* shapes.
        else if (c - cl === k) stair(r, c, y, crossPos);
        else if (ch - c === k) stair(r, c, y, oppositeFacing(crossPos));
        else if (r - rl === k) stair(r, c, y, ridgePos);
        else stair(r, c, y, oppositeFacing(ridgePos));
      }
    }
  } else {
    for (let c = cLo - o; c <= cHi + o; c++) for (let r = rLo - o; r <= rHi + o; r++) slabAt(r, c, y0);
  }

  const wall = resolveRef(d, "@wall", reg);
  const roofRole = resolveRef(d, "@roof", reg);
  const mine = new Set<string>([AIR]);
  for (const b of [stairs, slabRes, roofRole]) if (b?.ok) mine.add(b.value.id);

  return transact(d, (work) => {
    let changed = 0;
    let outside = 0;
    let blocked = 0;
    for (const cell of cells) {
      if (cell.kind === "wall" && !wall.ok) continue;
      if (!inBounds(work, cell.p)) {
        outside++;
        continue;
      }
      if (!mine.has(getBlock(work, cell.p).id)) {
        if (cell.kind !== "wall") blocked++;
        continue;
      }
      const s = cell.kind === "slab" ? slab : cell.kind === "wall" ? wall : stairs;
      const state = s?.ok ? (cell.kind === "stair" ? stairState(s.value, cell.facing, reg) : ok(s.value)) : undefined;
      if (!state) continue;
      if (!state.ok) return state;
      if (getKey(work, cell.p) === formatState(state.value, reg)) continue;
      setBlock(work, cell.p, state.value);
      changed++;
    }
    const [W, H, L] = work.size;
    const warnings: string[] = [];
    if (outside > 0) warnings.push(`${outside} overhang cells fall outside the draft (size ${W}x${H}x${L}) and were skipped.`);
    if (blocked > 0) warnings.push(`${blocked} roof cells were skipped because the cell holds a non-roof block (walls are never overwritten).`);
    return ok({ changed, warnings });
  });
}
