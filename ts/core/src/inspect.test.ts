import { describe, expect, test } from "vitest";
import { FALLING_TYPES } from "./data/falling-types.js";
import { checkpoint, createDraft, setBlock, type Draft } from "./draft.js";
import { diff, slice, stats } from "./inspect.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

const reg = loadRegistry();

function mk(size: Vec3): Draft {
  const r = createDraft("d1", "test", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function put(d: Draft, p: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  setBlock(d, p, s.value);
}

/**
 * 3x2x2 draft (W=3, H=2, L=2):
 *   y=0: z=0 "stone stone oak_planks", z=1 ". . stone"
 *   y=1: z=0 ". oak_planks .",         z=1 ". . ."
 */
function sample(): Draft {
  const d = mk([3, 2, 2]);
  put(d, [0, 0, 0], "minecraft:stone");
  put(d, [1, 0, 0], "minecraft:stone");
  put(d, [2, 0, 0], "minecraft:oak_planks");
  put(d, [2, 0, 1], "minecraft:stone");
  put(d, [1, 1, 0], "minecraft:oak_planks");
  return d;
}

describe("stats", () => {
  test("counts, bbox and airRatio", () => {
    const s = stats(sample(), reg);
    expect(s.size).toEqual([3, 2, 2]);
    expect(s.nonAir).toBe(5);
    expect(s.airRatio).toBe(0.58); // 7/12
    expect(s.bbox).toEqual({ from: [0, 0, 0], to: [2, 1, 1] });
    expect(s.counts).toEqual([
      { id: "minecraft:stone", count: 3 },
      { id: "minecraft:oak_planks", count: 2 },
    ]);
  });

  test("empty draft has a null bbox and airRatio 1", () => {
    expect(stats(mk([2, 2, 2]), reg)).toEqual({
      size: [2, 2, 2],
      bbox: null,
      nonAir: 0,
      airRatio: 1,
      counts: [],
    });
  });

  test("counts merge states of the same id and treat cave_air as air", () => {
    const d = mk([4, 1, 1]);
    put(d, [0, 0, 0], "minecraft:oak_stairs[facing=north]");
    put(d, [1, 0, 0], "minecraft:oak_stairs[facing=south]");
    put(d, [2, 0, 0], "minecraft:cave_air");
    const s = stats(d, reg);
    expect(s.counts).toEqual([{ id: "minecraft:oak_stairs", count: 2 }]);
    expect(s.nonAir).toBe(2);
    expect(s.bbox).toEqual({ from: [0, 0, 0], to: [1, 0, 0] });
  });
});

describe("slice", () => {
  test("axis y: rows are z (north first), cols are x", () => {
    const r = slice(sample(), "y", 0, reg);
    expect(r).toEqual({
      ok: true,
      value: [
        "slice y=0 of 3x2x2 | rows: z (north, z=0, at top) | cols: x (west, x=0, at left)",
        "##@",
        "..#",
        "# = minecraft:stone",
        "@ = minecraft:oak_planks",
      ].join("\n"),
    });
  });

  test("axis x: rows are y top-down, cols are z (ties: alphabetical by key)", () => {
    const r = slice(sample(), "x", 2, reg);
    expect(r).toEqual({
      ok: true,
      value: [
        "slice x=2 of 3x2x2 | rows: y (top = max y) | cols: z (north, z=0, at left)",
        "..",
        "#@",
        "# = minecraft:oak_planks",
        "@ = minecraft:stone",
      ].join("\n"),
    });
  });

  test("axis z: rows are y top-down, cols are x", () => {
    const r = slice(sample(), "z", 0, reg);
    expect(r).toEqual({
      ok: true,
      value: [
        "slice z=0 of 3x2x2 | rows: y (top = max y) | cols: x (west, x=0, at left)",
        ".#.",
        "@@#",
        "# = minecraft:oak_planks",
        "@ = minecraft:stone",
      ].join("\n"),
    });
  });

  test("legend characters follow frequency, with canonical states", () => {
    const d = mk([3, 1, 1]);
    put(d, [0, 0, 0], "minecraft:oak_stairs[facing=south]");
    put(d, [1, 0, 0], "minecraft:stone");
    put(d, [2, 0, 0], "minecraft:stone");
    const r = slice(d, "y", 0, reg);
    expect(r.ok && r.value.split("\n").slice(1, 3)).toEqual(["@##", "# = minecraft:stone"]);
    expect(r.ok && r.value).toContain("@ = minecraft:oak_stairs[");
  });

  test("out of range or non-integer index is out_of_bounds", () => {
    for (const [axis, i] of [
      ["y", 2],
      ["x", 3],
      ["z", -1],
      ["x", 1.5],
    ] as const) {
      const r = slice(sample(), axis, i, reg);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("out_of_bounds");
    }
  });
});

describe("diff", () => {
  test("reports changed count, bbox and from/to samples", () => {
    const d = sample();
    checkpoint(d, "a");
    put(d, [0, 0, 0], "minecraft:air");
    put(d, [1, 1, 0], "minecraft:glass");
    put(d, [2, 1, 1], "minecraft:stone");
    const r = diff(d, "a", reg);
    expect(r).toEqual({
      ok: true,
      value: {
        changed: 3,
        bbox: { from: [0, 0, 0], to: [2, 1, 1] },
        sample: [
          { pos: [0, 0, 0], from: "minecraft:stone", to: "minecraft:air" },
          { pos: [1, 1, 0], from: "minecraft:oak_planks", to: "minecraft:glass" },
          { pos: [2, 1, 1], from: "minecraft:air", to: "minecraft:stone" },
        ],
      },
    });
  });

  test("no changes gives zero and a null bbox", () => {
    const d = sample();
    checkpoint(d, "a");
    expect(diff(d, "a", reg)).toEqual({ ok: true, value: { changed: 0, bbox: null, sample: [] } });
  });

  test("sample is capped at 20 but changed is exact", () => {
    const d = mk([5, 1, 10]);
    checkpoint(d, "empty");
    for (let x = 0; x < 5; x++) for (let z = 0; z < 10; z++) put(d, [x, 0, z], "minecraft:stone");
    const r = diff(d, "empty", reg);
    expect(r.ok && r.value.changed).toBe(50);
    expect(r.ok && r.value.sample).toHaveLength(20);
    expect(r.ok && r.value.sample[0]?.pos).toEqual([0, 0, 0]);
  });

  test("unknown checkpoint is an error", () => {
    const r = diff(sample(), "nope", reg);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("unknown_checkpoint");
  });
});

describe("FALLING_TYPES", () => {
  test("every entry is a block type in the registry", () => {
    const types = new Set(reg.ids().map((id) => reg.def(id)?.type));
    for (const t of FALLING_TYPES) expect(types.has(t), t).toBe(true);
  });
});
