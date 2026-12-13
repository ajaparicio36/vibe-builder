import { describe, expect, test } from "vitest";
import { createDraft, getKey, setBlock, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { OpResult, Result, Vec3 } from "../types.js";
import type { RoofInput } from "./inputs.js";
import { roof } from "./roof.js";

const reg = loadRegistry();
const STAIRS = "minecraft:spruce_stairs";
const SLAB = "minecraft:spruce_slab";

function mk(): Draft {
  const r = createDraft("d1", "t", [9, 8, 9], { wall: "spruce_planks", roof: "spruce_stairs" }, reg);
  if (!r.ok) throw new Error(r.error.message);
  const planks = parseState("spruce_planks", reg);
  if (!planks.ok) throw new Error(planks.error.message);
  for (let y = 1; y <= 2; y++)
    for (let z = 0; z < 9; z++) for (let x = 0; x < 9; x++) setBlock(r.value, [x, y, z], planks.value);
  return r.value;
}

function at(d: Draft, p: Vec3): { id: string; props: Readonly<Record<string, string>> } {
  const s = parseState(getKey(d, p), reg);
  if (!s.ok) throw new Error(s.error.message);
  return s.value;
}

function value(r: Result<OpResult>): OpResult {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function errorOf(r: Result<OpResult>): { code: string; message: string } {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
}

function input(over: Partial<RoofInput> & Pick<RoofInput, "style">): RoofInput {
  return { region: { from: [0, 3, 0], to: [8, 7, 8] }, stairs: "@roof", slab: SLAB, ...over };
}

function noSlab(i: RoofInput): RoofInput {
  return { region: i.region, style: i.style, stairs: i.stairs };
}

describe("roof gable", () => {
  test("stairs face the ridge, slab ridge, gable ends filled", () => {
    const d = mk();
    value(roof(d, input({ style: "gable", axis: "x" }), reg));
    expect(at(d, [0, 3, 0])).toMatchObject({ id: STAIRS, props: { facing: "south", half: "bottom" } });
    expect(at(d, [0, 3, 8])).toMatchObject({ id: STAIRS, props: { facing: "north", half: "bottom" } });
    expect(at(d, [4, 6, 3])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(at(d, [4, 7, 4])).toMatchObject({ id: SLAB, props: { type: "bottom" } });
    expect(getKey(d, [0, 3, 1])).toBe("minecraft:spruce_planks");
    expect(getKey(d, [8, 3, 7])).toBe("minecraft:spruce_planks");
    expect(getKey(d, [4, 3, 1])).toBe("minecraft:air");
  });

  test("axis z flips the facing names", () => {
    const d = mk();
    value(roof(d, input({ style: "gable", axis: "z" }), reg));
    expect(at(d, [0, 3, 0])).toMatchObject({ props: { facing: "east" } });
    expect(at(d, [8, 3, 0])).toMatchObject({ props: { facing: "west" } });
    expect(at(d, [4, 7, 4]).id).toBe(SLAB);
  });

  test("even span meets in two stair rows", () => {
    const d = mk();
    value(roof(d, input({ style: "gable", axis: "x", region: { from: [0, 3, 0], to: [8, 7, 7] } }), reg));
    expect(at(d, [4, 6, 3])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(at(d, [4, 6, 4])).toMatchObject({ id: STAIRS, props: { facing: "north" } });
    expect(getKey(d, [4, 7, 3])).toBe("minecraft:air");
  });

  test("region too short names the needed y", () => {
    const d = mk();
    const e = errorOf(roof(d, input({ style: "gable", axis: "x", region: { from: [0, 3, 0], to: [8, 6, 8] } }), reg));
    expect(e.code).toBe("bad_params");
    expect(e.message).toMatch(/y up to 7/);
    expect(getKey(d, [0, 3, 0])).toBe("minecraft:air");
  });

  test("odd span without slab is bad_params", () => {
    const d = mk();
    const e = errorOf(roof(d, noSlab(input({ style: "gable", axis: "x" })), reg));
    expect(e).toMatchObject({ code: "bad_params" });
    expect(e.message).toMatch(/odd span needs slab/);
  });

  test("walls are never overwritten", () => {
    const d = mk();
    const stone = parseState("stone", reg);
    if (!stone.ok) throw new Error("stone");
    setBlock(d, [0, 3, 0], stone.value);
    const r = value(roof(d, input({ style: "gable", axis: "x" }), reg));
    expect(getKey(d, [0, 3, 0])).toBe("minecraft:stone");
    expect(r.warnings.join(" ")).toMatch(/skipped/);
  });

  test("re-running changes nothing", () => {
    const d = mk();
    value(roof(d, input({ style: "gable", axis: "x" }), reg));
    expect(value(roof(d, input({ style: "gable", axis: "x" }), reg)).changed).toBe(0);
  });
});

describe("roof hip", () => {
  test("corners take the cross-axis facing; centre is a slab", () => {
    const d = mk();
    value(roof(d, input({ style: "hip", axis: "x" }), reg));
    expect(at(d, [0, 3, 0])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(at(d, [8, 3, 0])).toMatchObject({ props: { facing: "south" } });
    expect(at(d, [0, 3, 8])).toMatchObject({ props: { facing: "north" } });
    expect(at(d, [8, 3, 8])).toMatchObject({ props: { facing: "north" } });
    expect(at(d, [0, 3, 4])).toMatchObject({ props: { facing: "east" } });
    expect(at(d, [8, 3, 4])).toMatchObject({ props: { facing: "west" } });
    expect(at(d, [1, 4, 1])).toMatchObject({ props: { facing: "south" } });
    expect(at(d, [4, 7, 4])).toMatchObject({ id: SLAB, props: { type: "bottom" } });
    expect(getKey(d, [4, 3, 4])).toBe("minecraft:air");
  });
});

describe("roof flat and shed", () => {
  test("flat is one slab layer", () => {
    const d = mk();
    const r = value(roof(d, input({ style: "flat", region: { from: [0, 3, 0], to: [8, 3, 8] } }), reg));
    expect(r.changed).toBe(81);
    expect(at(d, [3, 3, 5])).toMatchObject({ id: SLAB, props: { type: "bottom" } });
  });

  test("flat without slab is bad_params", () => {
    const d = mk();
    const e = errorOf(roof(d, noSlab(input({ style: "flat" })), reg));
    expect(e.code).toBe("bad_params");
  });

  test("shed rises towards the far side with filled ends", () => {
    const d = mk();
    value(roof(d, input({ style: "shed", axis: "x", region: { from: [0, 3, 0], to: [8, 5, 2] } }), reg));
    expect(at(d, [0, 3, 0])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(at(d, [5, 5, 2])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(getKey(d, [0, 3, 1])).toBe("minecraft:spruce_planks");
    expect(getKey(d, [0, 4, 2])).toBe("minecraft:spruce_planks");
  });
});

describe("roof overhang", () => {
  test("steps down one block and one block out", () => {
    const d = mk();
    const r = value(roof(d, input({ style: "gable", axis: "x", overhang: 1, region: { from: [1, 4, 1], to: [7, 7, 7] } }), reg));
    expect(r.warnings).toEqual([]);
    expect(at(d, [4, 3, 0])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
    expect(at(d, [4, 3, 8])).toMatchObject({ props: { facing: "north" } });
    expect(at(d, [4, 4, 1])).toMatchObject({ props: { facing: "south" } });
    expect(at(d, [0, 3, 0]).id).toBe(STAIRS);
    expect(at(d, [4, 7, 4])).toMatchObject({ id: SLAB });
  });

  test("clips at the draft edge with a warning", () => {
    const d = mk();
    const r = value(roof(d, input({ style: "gable", axis: "x", overhang: 1 }), reg));
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/outside the draft/);
    expect(at(d, [0, 3, 0])).toMatchObject({ id: STAIRS, props: { facing: "south" } });
  });

  test("rejects bad overhang", () => {
    expect(errorOf(roof(mk(), input({ style: "gable", overhang: 4 }), reg)).code).toBe("bad_params");
  });
});

describe("roof input errors", () => {
  test("region outside the draft", () => {
    const d = mk();
    expect(errorOf(roof(d, input({ style: "gable", region: { from: [0, 3, 0], to: [9, 7, 8] } }), reg)).code).toBe(
      "out_of_bounds",
    );
  });

  test("stairs must be a stair block", () => {
    const d = mk();
    expect(errorOf(roof(d, input({ style: "gable", stairs: "stone" }), reg)).code).toBe("bad_params");
  });
});
