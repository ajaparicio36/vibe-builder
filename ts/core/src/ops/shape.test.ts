import { describe, expect, test } from "vitest";
import { createDraft, getKey, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import type { OpResult, Result, Vec3 } from "../types.js";
import type { ShapeKind, ShapeParams } from "./inputs.js";
import { shape } from "./shape.js";

const reg = loadRegistry();
const STONE = "minecraft:stone";

function mk(size: Vec3 = [9, 9, 9]): Draft {
  const r = createDraft("d1", "t", size, { wall: "spruce_planks" }, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function run(d: Draft, kind: ShapeKind, params: ShapeParams, block = "stone"): Result<OpResult> {
  return shape(d, { kind, block, params }, reg);
}

function value(r: Result<OpResult>): OpResult {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function errorOf(r: Result<OpResult>): { code: string; message: string } {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

function cells(d: Draft, key = STONE): Vec3[] {
  const out: Vec3[] = [];
  for (let y = 0; y < d.size[1]; y++)
    for (let z = 0; z < d.size[2]; z++)
      for (let x = 0; x < d.size[0]; x++) if (getKey(d, [x, y, z]) === key) out.push([x, y, z]);
  return out;
}

/** Independent count of integer offsets with x²+y²+z² <= (r+0.5)², optionally only y >= 0 / interior cells. */
function ball(r: number, keep: (y: number) => boolean = () => true): { all: number; interior: number } {
  const inside = (x: number, y: number, z: number): boolean => keep(y) && x * x + y * y + z * z <= (r + 0.5) ** 2;
  let all = 0;
  let interior = 0;
  for (let x = -r - 1; x <= r + 1; x++)
    for (let y = -r - 1; y <= r + 1; y++)
      for (let z = -r - 1; z <= r + 1; z++) {
        if (!inside(x, y, z)) continue;
        all++;
        if ([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([a = 0, b = 0, c = 0]) => inside(x + a, y + b, z + c))) interior++;
      }
  return { all, interior };
}

describe("shape line", () => {
  test("3D line includes both endpoints and is 26-connected", () => {
    const d = mk();
    const r = value(run(d, "line", { from: [0, 0, 0], to: [5, 2, 3] }));
    expect(r).toEqual({ changed: 6, warnings: [] });
    const c = cells(d);
    expect(c).toContainEqual([0, 0, 0]);
    expect(c).toContainEqual([5, 2, 3]);
    const sorted = [...c].sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < sorted.length; i++) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      if (!a || !b) throw new Error("unreachable");
      expect(Math.max(...b.map((v, k) => Math.abs(v - (a[k] ?? 0))))).toBe(1);
    }
  });

  test("reversed endpoints draw the same cells; a single point is one cell", () => {
    const a = mk();
    const b = mk();
    run(a, "line", { from: [1, 1, 1], to: [6, 3, 2] });
    run(b, "line", { from: [6, 3, 2], to: [1, 1, 1] });
    expect(cells(b)).toHaveLength(6);
    expect(cells(a)).toHaveLength(6);
    const c = mk();
    expect(value(run(c, "line", { from: [2, 2, 2], to: [2, 2, 2] })).changed).toBe(1);
  });
});

describe("shape round solids", () => {
  const center: Vec3 = [4, 4, 4];

  test("solid radius-2 sphere has 81 cells", () => {
    const d = mk();
    expect(value(run(d, "sphere", { center, radius: 2 })).changed).toBe(81);
    expect(cells(d)).toHaveLength(81);
    expect(getKey(d, [4, 4, 4])).toBe(STONE);
    expect(getKey(d, [6, 4, 4])).toBe(STONE);
    expect(getKey(d, [7, 4, 4])).toBe("minecraft:air");
  });

  test("hollow sphere drops exactly the interior", () => {
    const d = mk();
    const { all, interior } = ball(2);
    expect(value(run(d, "sphere", { center, radius: 2, hollow: true })).changed).toBe(all - interior);
    expect(interior).toBeGreaterThan(0);
    expect(getKey(d, [4, 4, 4])).toBe("minecraft:air");
  });

  test("dome is the upper half including the centre layer; hollow variant", () => {
    const d = mk();
    expect(value(run(d, "dome", { center, radius: 2 })).changed).toBe(51);
    expect(cells(d).every(([, y]) => (y ?? 0) >= 4)).toBe(true);
    const h = mk();
    const { all, interior } = ball(2, (y) => y >= 0);
    expect(all).toBe(51);
    expect(value(run(h, "dome", { center, radius: 2, hollow: true })).changed).toBe(all - interior);
  });

  test("cylinder: radius 2, height 3 along y by default; hollow keeps caps and a ring", () => {
    const d = mk();
    expect(value(run(d, "cylinder", { center: [4, 1, 4], radius: 2, height: 3 })).changed).toBe(63);
    expect(cells(d).every(([, y]) => (y ?? 0) >= 1 && (y ?? 0) <= 3)).toBe(true);
    const h = mk();
    expect(value(run(h, "cylinder", { center: [4, 1, 4], radius: 2, height: 3, hollow: true })).changed).toBe(54);
    expect(getKey(h, [4, 2, 4])).toBe("minecraft:air");
    expect(getKey(h, [4, 1, 4])).toBe(STONE);
  });

  test("cylinder along x extends height cells in +x", () => {
    const d = mk();
    run(d, "cylinder", { center: [2, 4, 4], radius: 1, height: 4, axis: "x" });
    const xs = cells(d).map(([x]) => x ?? -1);
    expect(Math.min(...xs)).toBe(2);
    expect(Math.max(...xs)).toBe(5);
  });
});

describe("shape arch", () => {
  test("semi-ellipse with feet at from/to and peak at y + height", () => {
    const d = mk();
    const r = value(run(d, "arch", { from: [1, 0, 2], to: [5, 0, 2], height: 3 }));
    expect(r.changed).toBe(11); // feet, two 4-high flanks, one-cell crown
    expect(getKey(d, [1, 0, 2])).toBe(STONE);
    expect(getKey(d, [5, 0, 2])).toBe(STONE);
    expect(getKey(d, [3, 3, 2])).toBe(STONE);
    expect(getKey(d, [3, 0, 2])).toBe("minecraft:air");
    expect(Math.max(...cells(d).map(([, y]) => y ?? 0))).toBe(3);
  });

  test("runs along z too, and an odd span still peaks at height", () => {
    const d = mk();
    run(d, "arch", { from: [2, 1, 1], to: [2, 1, 6], height: 3 });
    expect(Math.max(...cells(d).map(([, y]) => y ?? 0))).toBe(4);
    expect(cells(d).every(([x]) => x === 2)).toBe(true);
    expect(getKey(d, [2, 1, 1])).toBe(STONE);
    expect(getKey(d, [2, 1, 6])).toBe(STONE);
  });

  test("feet must share y and one horizontal axis", () => {
    const d = mk();
    expect(errorOf(run(d, "arch", { from: [1, 0, 2], to: [5, 1, 2], height: 2 })).code).toBe("bad_params");
    expect(errorOf(run(d, "arch", { from: [1, 0, 1], to: [5, 0, 2], height: 2 })).code).toBe("bad_params");
    expect(errorOf(run(d, "arch", { from: [1, 0, 1], to: [1, 0, 1], height: 2 })).code).toBe("bad_params");
    expect(cells(d)).toHaveLength(0);
  });
});

describe("shape clipping and params", () => {
  test("cells outside the draft are skipped with a warning", () => {
    const d = mk([8, 8, 8]);
    const r = value(run(d, "sphere", { center: [0, 0, 0], radius: 2 }));
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("skipped");
    expect(r.changed).toBe(cells(d).length);
    expect(r.changed).toBeGreaterThan(0);
    expect(r.changed).toBeLessThan(81);
  });

  test("an arch peak above the draft clips", () => {
    const d = mk([8, 3, 8]);
    const r = value(run(d, "arch", { from: [1, 0, 2], to: [5, 0, 2], height: 5 }));
    expect(r.warnings).toHaveLength(1);
    expect(Math.max(...cells(d).map(([, y]) => y ?? 0))).toBe(2);
  });

  test("an explicit point outside the draft is out_of_bounds and writes nothing", () => {
    const d = mk([8, 8, 8]);
    expect(errorOf(run(d, "sphere", { center: [8, 0, 0], radius: 1 })).code).toBe("out_of_bounds");
    expect(errorOf(run(d, "line", { from: [0, 0, 0], to: [0, 0, 9] })).code).toBe("out_of_bounds");
    expect(cells(d)).toHaveLength(0);
  });

  test("missing params name the fields, per kind", () => {
    const d = mk();
    const cases: [ShapeKind, ShapeParams, string[]][] = [
      ["line", { from: [0, 0, 0] }, ["to"]],
      ["cylinder", { center: [4, 0, 4] }, ["radius", "height"]],
      ["sphere", { radius: 2 }, ["center"]],
      ["dome", {}, ["center", "radius"]],
      ["arch", { from: [1, 0, 1], to: [5, 0, 1] }, ["height"]],
    ];
    for (const [kind, params, names] of cases) {
      const e = errorOf(run(d, kind, params));
      expect(e.code).toBe("bad_params");
      for (const n of names) expect(e.message).toContain(n);
    }
    expect(cells(d)).toHaveLength(0);
  });

  test("bad radius, bad block", () => {
    const d = mk();
    expect(errorOf(run(d, "sphere", { center: [4, 4, 4], radius: 0 })).code).toBe("bad_params");
    expect(errorOf(run(d, "sphere", { center: [4, 4, 4], radius: 129 })).code).toBe("bad_params");
    expect(errorOf(run(d, "sphere", { center: [4, 4, 4], radius: 1 }, "nope")).code).toBe("unknown_block");
  });

  test("redrawing the same shape changes nothing", () => {
    const d = mk();
    run(d, "sphere", { center: [4, 4, 4], radius: 2 });
    expect(value(run(d, "sphere", { center: [4, 4, 4], radius: 2 })).changed).toBe(0);
  });
});
