import { describe, expect, test } from "vitest";
import { createDraft, getKey, setBlock, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { OpResult, Result, Vec3 } from "../types.js";
import { clear, fill, replace, setBlocks } from "./basic.js";

const reg = loadRegistry();

function mk(size: Vec3 = [8, 8, 8]): Draft {
  const r = createDraft("d1", "t", size, { wall: "spruce_planks", roof: "oak_stairs" }, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function put(d: Draft, p: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  setBlock(d, p, s.value);
}

function count(d: Draft, key: string, min: Vec3 = [0, 0, 0], max: Vec3 = [7, 7, 7]): number {
  let n = 0;
  for (let y = min[1]; y <= max[1]; y++)
    for (let z = min[2]; z <= max[2]; z++)
      for (let x = min[0]; x <= max[0]; x++) if (getKey(d, [x, y, z]) === key) n++;
  return n;
}

function value(r: Result<OpResult>): OpResult {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function errorOf(r: Result<OpResult>): { code: string; message: string } {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

const STONE = "minecraft:stone";
const AIR = "minecraft:air";

describe("setBlocks", () => {
  test("places entries and counts changed cells", () => {
    const d = mk();
    const r = value(
      setBlocks(d, { entries: [{ x: 0, y: 0, z: 0, state: "stone" }, { x: 1, y: 0, z: 0, state: "@wall" }] }, reg),
    );
    expect(r).toEqual({ changed: 2, warnings: [] });
    expect(getKey(d, [0, 0, 0])).toBe(STONE);
    expect(getKey(d, [1, 0, 0])).toBe("minecraft:spruce_planks");
  });

  test("same-state and duplicate entries do not count", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    const r = value(
      setBlocks(
        d,
        {
          entries: [
            { x: 0, y: 0, z: 0, state: "stone" },
            { x: 1, y: 0, z: 0, state: "stone" },
            { x: 1, y: 0, z: 0, state: "stone" },
          ],
        },
        reg,
      ),
    );
    expect(r.changed).toBe(1);
  });

  test("a cell set to B then back to A counts as unchanged", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    const r = value(
      setBlocks(
        d,
        { entries: [{ x: 0, y: 0, z: 0, state: "glass" }, { x: 0, y: 0, z: 0, state: "stone" }] },
        reg,
      ),
    );
    expect(r.changed).toBe(0);
    expect(getKey(d, [0, 0, 0])).toBe(STONE);
  });

  test("partial failure applies the good entries and warns", () => {
    const d = mk();
    const r = value(
      setBlocks(
        d,
        {
          entries: [
            { x: 0, y: 0, z: 0, state: "stone" },
            { x: 99, y: 0, z: 0, state: "stone" },
            { x: 1, y: 0, z: 0, state: "not_a_block" },
          ],
        },
        reg,
      ),
    );
    expect(r.changed).toBe(1);
    expect(r.warnings).toHaveLength(3);
    expect(r.warnings[0]).toContain("#1 (99,0,0)");
    expect(r.warnings[0]).toContain("8x8x8");
    expect(r.warnings[2]).toBe("applied 1 of 3 entries.");
  });

  test("all entries failing returns the first error and commits nothing", () => {
    const d = mk();
    const e = errorOf(setBlocks(d, { entries: [{ x: -1, y: 0, z: 0, state: "stone" }, { x: 0, y: 0, z: 0, state: "zzz" }] }, reg));
    expect(e.code).toBe("out_of_bounds");
    expect(count(d, STONE)).toBe(0);
  });

  test("empty entries and unknown role", () => {
    const d = mk();
    expect(errorOf(setBlocks(d, { entries: [] }, reg)).code).toBe("bad_params");
    const e = errorOf(setBlocks(d, { entries: [{ x: 0, y: 0, z: 0, state: "@nope" }] }, reg));
    expect(e.message).toContain("state:");
  });

  test("non-integer coordinate is bad_params", () => {
    const e = errorOf(setBlocks(mk(), { entries: [{ x: 0.5, y: 0, z: 0, state: "stone" }] }, reg));
    expect(e.code).toBe("bad_params");
  });
});

describe("fill", () => {
  const box = { from: [1, 1, 1] as Vec3, to: [5, 5, 5] as Vec3 };

  test("solid counts every cell; reversed corners work", () => {
    const d = mk();
    const r = value(fill(d, { from: [3, 2, 1], to: [1, 0, 2], block: "stone", mode: "solid" }, reg));
    expect(r.changed).toBe(3 * 3 * 2);
    expect(count(d, STONE)).toBe(18);
    expect(value(fill(d, { from: [1, 0, 1], to: [3, 2, 2], block: "stone", mode: "solid" }, reg)).changed).toBe(0);
  });

  test("hollow: shell filled, inside cleared", () => {
    const d = mk();
    put(d, [3, 3, 3], "glass");
    const r = value(fill(d, { ...box, block: "stone", mode: "hollow" }, reg));
    expect(count(d, STONE)).toBe(98);
    expect(getKey(d, [3, 3, 3])).toBe(AIR);
    expect(r.changed).toBe(98 + 1);
  });

  test("outline leaves the inside untouched", () => {
    const d = mk();
    put(d, [3, 3, 3], "glass");
    value(fill(d, { ...box, block: "stone", mode: "outline" }, reg));
    expect(count(d, STONE)).toBe(98);
    expect(getKey(d, [3, 3, 3])).toBe("minecraft:glass");
  });

  test("walls: four sides, no floor or ceiling", () => {
    const d = mk();
    value(fill(d, { ...box, block: "@wall", mode: "walls" }, reg));
    const key = "minecraft:spruce_planks";
    expect(count(d, key)).toBe(80); // 16 perimeter cells x 5 layers
    expect(getKey(d, [3, 1, 3])).toBe(AIR);
    expect(getKey(d, [1, 3, 3])).toBe(key);
  });

  test("errors: out_of_bounds names the size, bad_params, unknown role", () => {
    const d = mk();
    const oob = errorOf(fill(d, { from: [0, 0, 0], to: [8, 0, 0], block: "stone", mode: "solid" }, reg));
    expect(oob.code).toBe("out_of_bounds");
    expect(oob.message).toContain("8x8x8");
    expect(errorOf(fill(d, { from: [0, 0.5, 0], to: [1, 1, 1], block: "stone", mode: "solid" }, reg)).code).toBe(
      "bad_params",
    );
    expect(errorOf(fill(d, { ...box, block: "@missing", mode: "solid" }, reg)).message).toContain("block:");
    expect(count(d, STONE)).toBe(0);
  });
});

describe("replace", () => {
  test("bare id and role match every state", () => {
    const d = mk();
    put(d, [0, 0, 0], "oak_stairs[facing=north]");
    put(d, [1, 0, 0], "oak_stairs[facing=south,half=top]");
    put(d, [2, 0, 0], "stone");
    expect(value(replace(d, { from: "oak_stairs", to: "glass" }, reg)).changed).toBe(2);
    expect(count(d, "minecraft:glass")).toBe(2);
    put(d, [3, 0, 0], "oak_stairs");
    expect(value(replace(d, { from: "@roof", to: "stone" }, reg)).changed).toBe(1);
  });

  test("literal with properties is a subset match", () => {
    const d = mk();
    put(d, [0, 0, 0], "oak_stairs[facing=north]");
    put(d, [1, 0, 0], "oak_stairs[facing=south]");
    expect(value(replace(d, { from: "oak_stairs[facing=north]", to: "glass" }, reg)).changed).toBe(1);
    expect(getKey(d, [1, 0, 0])).toContain("oak_stairs");
  });

  test("keeps shared properties when the block family changes", () => {
    const d = mk();
    put(d, [0, 0, 0], "oak_stairs[facing=east,half=top,shape=inner_left,waterlogged=true]");
    value(replace(d, { from: "oak_stairs", to: "spruce_stairs" }, reg));
    expect(getKey(d, [0, 0, 0])).toBe(
      "minecraft:spruce_stairs[facing=east,half=top,shape=inner_left,waterlogged=true]",
    );
  });

  test("properties written in `to` win; role to keeps source props", () => {
    const d = mk();
    put(d, [0, 0, 0], "oak_stairs[facing=east,half=top]");
    value(replace(d, { from: "oak_stairs", to: "spruce_stairs[half=bottom]" }, reg));
    expect(getKey(d, [0, 0, 0])).toContain("facing=east");
    expect(getKey(d, [0, 0, 0])).toContain("half=bottom");
    value(replace(d, { from: "spruce_stairs", to: "@roof" }, reg));
    expect(getKey(d, [0, 0, 0])).toContain("oak_stairs");
    expect(getKey(d, [0, 0, 0])).toContain("facing=east");
  });

  test("properties the target lacks are dropped", () => {
    const d = mk();
    put(d, [0, 0, 0], "oak_stairs[facing=east]");
    value(replace(d, { from: "oak_stairs", to: "stone" }, reg));
    expect(getKey(d, [0, 0, 0])).toBe(STONE);
  });

  test("region limits the scope; omitted region is the whole draft", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [7, 7, 7], "stone");
    const r = value(replace(d, { region: { from: [0, 0, 0], to: [3, 3, 3] }, from: "stone", to: "glass" }, reg));
    expect(r.changed).toBe(1);
    expect(getKey(d, [7, 7, 7])).toBe(STONE);
    expect(value(replace(d, { from: "stone", to: "glass" }, reg)).changed).toBe(1);
  });

  test("no match changes nothing; same block counts 0", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    expect(value(replace(d, { from: "glass", to: "dirt" }, reg)).changed).toBe(0);
    expect(value(replace(d, { from: "stone", to: "stone" }, reg)).changed).toBe(0);
  });

  test("errors name the field", () => {
    const d = mk();
    expect(errorOf(replace(d, { from: "@nope", to: "stone" }, reg)).message).toContain("from:");
    expect(errorOf(replace(d, { from: "stone", to: "nope_block" }, reg)).message).toContain("to:");
    const oob = errorOf(replace(d, { region: { from: [0, 0, 0], to: [8, 0, 0] }, from: "stone", to: "dirt" }, reg));
    expect(oob.code).toBe("out_of_bounds");
  });
});

describe("clear", () => {
  test("clears the region and counts only changed cells", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    put(d, [1, 1, 1], "stone");
    put(d, [7, 7, 7], "stone");
    const r = value(clear(d, { region: { from: [0, 0, 0], to: [3, 3, 3] } }, reg));
    expect(r.changed).toBe(2);
    expect(getKey(d, [7, 7, 7])).toBe(STONE);
  });

  test("out_of_bounds names the size and leaves the draft untouched", () => {
    const d = mk();
    put(d, [0, 0, 0], "stone");
    const e = errorOf(clear(d, { region: { from: [0, 0, 0], to: [0, 8, 0] } }, reg));
    expect(e.code).toBe("out_of_bounds");
    expect(e.message).toContain("8x8x8");
    expect(getKey(d, [0, 0, 0])).toBe(STONE);
  });
});
