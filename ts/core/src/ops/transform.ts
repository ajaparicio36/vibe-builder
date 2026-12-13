import { getBlock, getKey, setBlock, transact, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { mirrorState, rotateState } from "../rotate.js";
import { fail, ok, type BlockState, type OpResult, type Result, type Vec3 } from "../types.js";
import { checkPoint, checkRegion, forBox, type TransformInput } from "./inputs.js";

const AIR: BlockState = { id: "minecraft:air", props: {} };

interface Cell {
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  readonly state: BlockState;
}

export function transform(d: Draft, input: TransformInput, reg: Registry): Result<OpResult> {
  const { action } = input;
  const r = checkRegion(d, input.region, "region");
  if (!r.ok) return r;
  const { min, max } = r.value;
  const W = max[0] - min[0] + 1;
  const H = max[1] - min[1] + 1;
  const L = max[2] - min[2] + 1;

  // Where each source offset lands (state mapped alongside), and the corner of the new footprint.
  let place: (c: Cell) => Cell;
  let origin: Vec3 = min;
  let size: Vec3 = [W, H, L];
  let clearSource = true;

  switch (action) {
    case "copy":
    case "move": {
      if (!input.to) return fail("bad_params", `transform ${action} needs "to" (the new min corner).`);
      origin = input.to;
      clearSource = action === "move";
      place = (c): Cell => c;
      break;
    }
    case "mirror": {
      const { axis } = input;
      if (axis !== "x" && axis !== "z") return fail("bad_params", `transform mirror needs "axis" ("x" or "z").`);
      const memo = new Map<string, BlockState>();
      const mirror = (s: BlockState): BlockState => {
        const k = JSON.stringify(s);
        let m = memo.get(k);
        if (!m) memo.set(k, (m = mirrorState(s, axis, reg)));
        return m;
      };
      place = (c): Cell => ({
        ...c,
        dx: axis === "x" ? W - 1 - c.dx : c.dx,
        dz: axis === "z" ? L - 1 - c.dz : c.dz,
        state: mirror(c.state),
      });
      break;
    }
    case "rotate": {
      const { turns } = input;
      if (turns !== 1 && turns !== 2 && turns !== 3) return fail("bad_params", `transform rotate needs "turns" (1, 2 or 3 clockwise quarter turns).`);
      if (turns !== 2) size = [L, H, W];
      const memo = new Map<string, BlockState>();
      const rot = (s: BlockState): BlockState => {
        const k = JSON.stringify(s);
        let m = memo.get(k);
        if (!m) memo.set(k, (m = rotateState(s, turns, reg)));
        return m;
      };
      place = (c): Cell => {
        const [dx, dz] = turns === 1 ? [L - 1 - c.dz, c.dx] : turns === 2 ? [W - 1 - c.dx, L - 1 - c.dz] : [c.dz, W - 1 - c.dx];
        return { dx, dy: c.dy, dz, state: rot(c.state) };
      };
      break;
    }
    default:
      return fail("bad_params", `Unknown transform action "${String(action)}".`);
  }

  // The destination box must fit the draft: nothing is clipped (out_of_bounds, nothing written).
  const a = checkPoint(d, origin, action === "rotate" ? "region" : "to");
  if (!a.ok) return a;
  const far: Vec3 = [origin[0] + size[0] - 1, origin[1] + size[1] - 1, origin[2] + size[2] - 1];
  const b = checkPoint(d, far, `${action} destination corner`);
  if (!b.ok) return b;

  return transact(d, (work) => {
    const cells: Cell[] = [];
    forBox(min, max, (x, y, z) => cells.push({ dx: x - min[0], dy: y - min[1], dz: z - min[2], state: getBlock(work, [x, y, z]) }));

    const before = new Map<string, { p: Vec3; key: string }>();
    const write = (p: Vec3, s: BlockState): void => {
      const k = p.join(",");
      if (!before.has(k)) before.set(k, { p, key: getKey(work, p) });
      setBlock(work, p, s);
    };

    if (clearSource) forBox(min, max, (x, y, z) => write([x, y, z], AIR));
    for (const c of cells) {
      const t = place(c);
      write([origin[0] + t.dx, origin[1] + t.dy, origin[2] + t.dz], t.state);
    }

    let changed = 0;
    for (const { p, key } of before.values()) if (getKey(work, p) !== key) changed++;
    return ok({ changed, warnings: [] });
  });
}
