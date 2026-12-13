import { describe, expect, test } from "vitest";
import { createDraft, getKey, setBlock, type Draft } from "../draft.js";
import { gridHash } from "../hash.js";
import { loadRegistry } from "../registry.js";
import { formatState, parseState } from "../state.js";
import type { OpResult, Result, Vec3 } from "../types.js";
import type { TransformInput } from "./inputs.js";
import { transform } from "./transform.js";

const reg = loadRegistry();
const AIR = "minecraft:air";
const STONE = "minecraft:stone";

function mk(size: Vec3 = [8, 8, 8]): Draft {
  const r = createDraft("d1", "t", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

/** Canonical key of a state written in command syntax. */
function key(text: string): string {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  return formatState(s.value, reg);
}

function put(d: Draft, p: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  setBlock(d, p, s.value);
}

function run(d: Draft, input: TransformInput): Result<OpResult> {
  return transform(d, input, reg);
}

function value(r: Result<OpResult>): OpResult {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function errorOf(r: Result<OpResult>): { code: string; message: string } {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

const stairs = (facing: string): string => `oak_stairs[facing=${facing}]`;

describe("transform copy and move", () => {
  test("copy keeps the source and treats `to` as the new min corner", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [1, 0, 0], "glass");
    const r = value(run(d, { region: { from: [1, 0, 0], to: [0, 0, 0] }, action: "copy", to: [4, 0, 4] }));
    expect(r.changed).toBe(2);
    expect(getKey(d, [4, 0, 4])).toBe(STONE);
    expect(getKey(d, [5, 0, 4])).toBe("minecraft:glass");
    expect(getKey(d, [0, 0, 0])).toBe(STONE);
  });

  test("copy overwrites with air from the source", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [3, 0, 0], "stone");
    run(d, { region: { from: [0, 0, 0], to: [1, 0, 0] }, action: "copy", to: [2, 0, 0] });
    expect(getKey(d, [2, 0, 0])).toBe(STONE);
    expect(getKey(d, [3, 0, 0])).toBe(AIR);
  });

  test("overlapping move clears the source first", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [1, 0, 0], "glass");
    put(d, [2, 0, 0], "dirt");
    const r = value(run(d, { region: { from: [0, 0, 0], to: [2, 0, 0] }, action: "move", to: [1, 0, 0] }));
    expect(r.changed).toBe(4);
    expect([0, 1, 2, 3].map((x) => getKey(d, [x, 0, 0]))).toEqual([
      AIR,
      STONE,
      "minecraft:glass",
      "minecraft:dirt",
    ]);
  });

  test("a destination that does not fit is out_of_bounds and nothing changes", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [1, 0, 0], "stone");
    const h = gridHash(d, reg);
    const e = errorOf(run(d, { region: { from: [0, 0, 0], to: [1, 0, 0] }, action: "move", to: [7, 0, 0] }));
    expect(e.code).toBe("out_of_bounds");
    expect(errorOf(run(d, { region: { from: [0, 0, 0], to: [1, 0, 0] }, action: "copy", to: [0, 8, 0] })).code).toBe("out_of_bounds");
    expect(gridHash(d, reg)).toBe(h);
  });

  test("missing and bad fields are bad_params naming the field", () => {
    const d = mk();
    const region = { from: [0, 0, 0] as Vec3, to: [1, 1, 1] as Vec3 };
    expect(errorOf(run(d, { region, action: "copy" })).message).toContain("to");
    expect(errorOf(run(d, { region, action: "move" })).code).toBe("bad_params");
    expect(errorOf(run(d, { region, action: "mirror" })).message).toContain("axis");
    expect(errorOf(run(d, { region, action: "rotate" })).message).toContain("turns");
    expect(errorOf(run(d, { region: { from: [0, 0, 0], to: [9, 0, 0] }, action: "copy", to: [0, 0, 0] })).code).toBe("out_of_bounds");
  });
});

describe("transform mirror", () => {
  test("across x: a north stair at x=0 keeps facing and moves to x=W-1", () => {
    const d = mk();
    put(d, [0, 0, 3], stairs("north"));
    put(d, [1, 0, 3], stairs("east"));
    const r = value(run(d, { region: { from: [0, 0, 0], to: [7, 0, 7] }, action: "mirror", axis: "x" }));
    expect(r.changed).toBe(4);
    expect(getKey(d, [7, 0, 3])).toBe(key(stairs("north")));
    expect(getKey(d, [6, 0, 3])).toBe(key(stairs("west")));
    expect(getKey(d, [0, 0, 3])).toBe(AIR);
  });

  test("across z: a north stair faces south and moves to z=L-1", () => {
    const d = mk();
    put(d, [2, 0, 0], stairs("north"));
    put(d, [3, 0, 0], stairs("east"));
    value(run(d, { region: { from: [0, 0, 0], to: [7, 0, 7] }, action: "mirror", axis: "z" }));
    expect(getKey(d, [2, 0, 7])).toBe(key(stairs("south")));
    expect(getKey(d, [3, 0, 7])).toBe(key(stairs("east")));
    expect(getKey(d, [2, 0, 0])).toBe(AIR);
  });

  test("mirrors inside a sub-region (odd width keeps the centre) and twice is identity", () => {
    const d = mk();
    put(d, [1, 0, 0], "stone");
    put(d, [2, 0, 0], "glass");
    put(d, [3, 0, 0], "dirt");
    const before = gridHash(d, reg);
    value(run(d, { region: { from: [1, 0, 0], to: [3, 0, 0] }, action: "mirror", axis: "x" }));
    expect([1, 2, 3].map((x) => getKey(d, [x, 0, 0]))).toEqual(["minecraft:dirt", "minecraft:glass", STONE]);
    value(run(d, { region: { from: [1, 0, 0], to: [3, 0, 0] }, action: "mirror", axis: "x" }));
    expect(gridHash(d, reg)).toBe(before);
  });
});

describe("transform rotate", () => {
  // Region x 1..3, z 1..2 (W=3, L=2); stone at offset (2,0), north stair at offset (0,1).
  function setup(): Draft {
    const d = mk();
    put(d, [3, 0, 1], "stone");
    put(d, [1, 0, 2], stairs("north"));
    return d;
  }
  const region = { from: [1, 0, 1] as Vec3, to: [3, 0, 2] as Vec3 };

  test("1 turn maps (dx,dz) -> (L-1-dz, dx) from the min corner and clears the source", () => {
    const d = setup();
    value(run(d, { region, action: "rotate", turns: 1 }));
    expect(getKey(d, [2, 0, 3])).toBe(STONE); // offset (1,2)
    expect(getKey(d, [1, 0, 1])).toBe(key(stairs("east"))); // offset (0,0)
    expect(getKey(d, [3, 0, 1])).toBe(AIR);
    expect(getKey(d, [1, 0, 2])).toBe(AIR);
  });

  test("2 turns", () => {
    const d = setup();
    value(run(d, { region, action: "rotate", turns: 2 }));
    expect(getKey(d, [1, 0, 2])).toBe(STONE); // offset (0,1)
    expect(getKey(d, [3, 0, 1])).toBe(key(stairs("south"))); // offset (2,0)
  });

  test("3 turns", () => {
    const d = setup();
    value(run(d, { region, action: "rotate", turns: 3 }));
    expect(getKey(d, [1, 0, 1])).toBe(STONE); // offset (0,0)
    expect(getKey(d, [2, 0, 3])).toBe(key(stairs("west"))); // offset (1,2)
    expect(getKey(d, [3, 0, 1])).toBe(AIR);
  });

  test("1 turn then 3 turns restores the original", () => {
    const d = setup();
    const before = gridHash(d, reg);
    value(run(d, { region, action: "rotate", turns: 1 }));
    value(run(d, { region: { from: [1, 0, 1], to: [2, 0, 3] }, action: "rotate", turns: 3 }));
    expect(gridHash(d, reg)).toBe(before);
  });

  test("a rotation whose footprint does not fit is out_of_bounds and leaves the draft unchanged", () => {
    const d = mk([6, 3, 3]);
    put(d, [0, 0, 0], "stone");
    put(d, [5, 0, 0], stairs("north"));
    const h = gridHash(d, reg);
    const e = errorOf(run(d, { region: { from: [0, 0, 0], to: [5, 0, 0] }, action: "rotate", turns: 1 }));
    expect(e.code).toBe("out_of_bounds");
    expect(gridHash(d, reg)).toBe(h);
    // 2 turns keeps the footprint, so it fits.
    value(run(d, { region: { from: [0, 0, 0], to: [5, 0, 0] }, action: "rotate", turns: 2 }));
    expect(getKey(d, [5, 0, 0])).toBe(STONE);
    expect(getKey(d, [0, 0, 0])).toBe(key(stairs("south")));
  });
});
