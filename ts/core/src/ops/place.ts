import { getKey, inBounds, setBlock, transact, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { facingVector, oppositeFacing, rotateFacing } from "../rotate.js";
import { formatState, withProps } from "../state.js";
import { fail, ok, type BlockState, type Facing, type OpResult, type Result, type Vec3 } from "../types.js";
import { checkPoint, resolveBlock, type PlaceInput } from "./inputs.js";

interface Cell {
  readonly p: Vec3;
  readonly s: BlockState;
}

const DEFAULT_BLOCK = {
  door: "minecraft:oak_door",
  bed: "minecraft:red_bed",
  window: "@glass",
  ladder: "minecraft:ladder",
  stairs_run: "@roof",
  light: "@light",
} as const satisfies Record<PlaceInput["feature"], string>;

/** Facing for a feature: outward/inward point away from / towards the draft centre along the dominant axis. */
function resolveFacing(d: Draft, input: PlaceInput): Result<Facing | undefined> {
  const raw = input.facing;
  if (raw === undefined) {
    if (input.feature === "door" || input.feature === "window") return resolveFacing(d, { ...input, facing: "outward" });
    return ok(input.feature === "bed" ? "north" : undefined);
  }
  if (raw !== "outward" && raw !== "inward") return ok(raw);
  const dx = input.at[0] - (d.size[0] - 1) / 2;
  const dz = input.at[2] - (d.size[2] - 1) / 2;
  if (dx === 0 && dz === 0) {
    return fail("bad_params", `facing "${raw}" is ambiguous at the draft centre; pass north, east, south or west.`);
  }
  const out: Facing = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? "east" : "west") : dz > 0 ? "south" : "north";
  return ok(raw === "outward" ? out : oppositeFacing(out));
}

function intParam(name: string, v: number | undefined, dflt: number, max: number): Result<number> {
  const n = v ?? dflt;
  return Number.isInteger(n) && n >= 1 && n <= max
    ? ok(n)
    : fail("bad_params", `params.${name} must be an integer 1..${max} (got ${String(n)}).`);
}

function lightState(b: BlockState, mount: "floor" | "wall" | "ceiling", facing: Facing | undefined, reg: Registry): Result<BlockState> {
  const def = reg.def(b.id);
  const type = def?.type ?? "";
  const wallNeedsFacing = (): Result<Facing> =>
    facing ? ok(facing) : fail("bad_params", "A wall-mounted light needs facing (north, east, south, west, outward or inward).");
  if (type === "minecraft:torch" || type === "minecraft:redstone_torch") {
    if (mount === "ceiling") return fail("bad_params", `${b.id} cannot hang from a ceiling; use mount floor or wall, or a lantern.`);
    if (mount === "floor") return ok(b);
    const f = wallNeedsFacing();
    if (!f.ok) return f;
    const wall = b.id.replace(/torch$/, "wall_torch");
    const lit = b.props["lit"];
    return withProps({ id: wall, props: {} }, { facing: f.value, ...(lit === undefined ? {} : { lit }) }, reg);
  }
  if (type === "minecraft:wall_torch" || type === "minecraft:redstone_wall_torch") {
    if (mount !== "wall") return fail("bad_params", `${b.id} is a wall torch; use mount wall or the floor variant.`);
    const f = wallNeedsFacing();
    return f.ok ? withProps(b, { facing: f.value }, reg) : f;
  }
  if (type === "minecraft:lantern") {
    if (mount === "wall") return fail("bad_params", `${b.id} cannot mount on a wall; use mount floor or ceiling.`);
    return withProps(b, { hanging: mount === "ceiling" ? "true" : "false" }, reg);
  }
  if (mount === "wall") {
    const f = wallNeedsFacing();
    if (!f.ok) return f;
  }
  return ok(b);
}

/** Swaps window glass for its full-block or pane counterpart (glass <-> glass_pane, X_stained_glass <-> X_stained_glass_pane). */
function windowGlass(d: Draft, b: BlockState, want: "block" | "pane", reg: Registry): Result<BlockState> {
  const isPane = b.id.endsWith("glass_pane");
  const isBlock = b.id === "minecraft:glass" || b.id.endsWith("_stained_glass");
  if (want === "block" && isPane) return resolveBlock(d, b.id.slice(0, -"_pane".length), reg, "block");
  if (want === "pane" && isBlock) return resolveBlock(d, `${b.id}_pane`, reg, "block");
  if (want === "pane" && !isPane) {
    return fail("bad_params", `params.glass "pane" needs glass or stained glass, but the window block is ${b.id}.`);
  }
  return ok(b);
}

/** Places a door, bed, window, ladder, stair run or light with correct states; all-or-nothing. */
export function place(d: Draft, input: PlaceInput, reg: Registry): Result<OpResult> {
  const { feature, at } = input;
  const params = input.params ?? {};
  const pt = checkPoint(d, at, "at");
  if (!pt.ok) return pt;
  const f = resolveFacing(d, input);
  if (!f.ok) return f;
  const facing = f.value;
  const needFacing = (): Result<Facing> =>
    facing ? ok(facing) : fail("bad_params", `${feature} needs facing (north, east, south, west, outward or inward).`);

  const resolved = resolveBlock(d, input.block ?? DEFAULT_BLOCK[feature], reg, "block");
  if (!resolved.ok) return resolved;
  const block = feature === "window" ? windowGlass(d, resolved.value, params.glass ?? "block", reg) : resolved;
  if (!block.ok) return block;
  const b = block.value;
  const [x, y, z] = at;
  const cells: Cell[] = [];
  const add = (p: Vec3, s: Result<BlockState>): Result<void> => {
    if (!s.ok) return s;
    cells.push({ p, s: s.value });
    return ok(undefined);
  };

  const done = ((): Result<void> => {
    if (feature === "door") {
      const fc = needFacing();
      if (!fc.ok) return fc;
      const base = { facing: oppositeFacing(fc.value), hinge: params.hinge ?? "left", open: "false", powered: "false" };
      const lower = add(at, withProps(b, { ...base, half: "lower" }, reg));
      return lower.ok ? add([x, y + 1, z], withProps(b, { ...base, half: "upper" }, reg)) : lower;
    }
    if (feature === "bed") {
      const fc = needFacing();
      if (!fc.ok) return fc;
      const [dx, dz] = facingVector(fc.value);
      const foot = add(at, withProps(b, { facing: fc.value, part: "foot" }, reg));
      return foot.ok ? add([x + dx, y, z + dz], withProps(b, { facing: fc.value, part: "head" }, reg)) : foot;
    }
    if (feature === "window") {
      const fc = needFacing();
      const w = intParam("width", params.width, 2, 9);
      const h = intParam("height", params.height, 2, 9);
      if (!fc.ok) return fc;
      if (!w.ok) return w;
      if (!h.ok) return h;
      const [rx, rz] = facingVector(rotateFacing(fc.value, 3));
      for (let u = 0; u < w.value; u++) {
        for (let v = 0; v < h.value; v++) cells.push({ p: [x + u * rx, y + v, z + u * rz], s: b });
      }
      if (params.sill === undefined) return ok(undefined);
      const sill = resolveBlock(d, params.sill, reg, "params.sill");
      if (!sill.ok) return sill;
      for (let u = 0; u < w.value; u++) cells.push({ p: [x + u * rx, y - 1, z + u * rz], s: sill.value });
      return ok(undefined);
    }
    if (feature === "ladder") {
      const fc = needFacing();
      const n = intParam("length", params.length, 3, 192);
      if (!fc.ok) return fc;
      if (!n.ok) return n;
      for (let i = 0; i < n.value; i++) {
        const c = add([x, y + i, z], withProps(b, { facing: fc.value }, reg));
        if (!c.ok) return c;
      }
      return ok(undefined);
    }
    if (feature === "stairs_run") {
      const fc = needFacing();
      const n = intParam("length", params.length, 3, 192);
      if (!fc.ok) return fc;
      if (!n.ok) return n;
      const [dx, dz] = facingVector(fc.value);
      for (let i = 0; i < n.value; i++) {
        const c = add([x + i * dx, y + i, z + i * dz], withProps(b, { facing: fc.value, half: "bottom" }, reg));
        if (!c.ok) return c;
      }
      return ok(undefined);
    }
    return add(at, lightState(b, params.mount ?? "floor", facing, reg));
  })();
  if (!done.ok) return done;

  for (const c of cells) {
    const inside = checkPoint(d, c.p, `${feature} cell`);
    if (!inside.ok) {
      return fail("out_of_bounds", `${inside.error.message} The ${feature} would extend outside the draft; nothing was placed. Move "at" or shorten it.`);
    }
  }
  return transact(d, (work) => {
    let changed = 0;
    for (const c of cells) {
      if (!inBounds(work, c.p) || getKey(work, c.p) === formatState(c.s, reg)) continue;
      setBlock(work, c.p, c.s);
      changed++;
    }
    return ok({ changed, warnings: [] });
  });
}
