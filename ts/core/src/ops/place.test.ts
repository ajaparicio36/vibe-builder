import { describe, expect, test } from "vitest";
import { createDraft, getKey, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { OpResult, Result, Vec3 } from "../types.js";
import type { PlaceInput } from "./inputs.js";
import { place } from "./place.js";

const reg = loadRegistry();
const AIR = "minecraft:air";

function mk(): Draft {
  const r = createDraft(
    "d1",
    "t",
    [9, 8, 9],
    { wall: "spruce_planks", roof: "spruce_stairs", glass: "glass", light: "lantern", trim: "stripped_spruce_log" },
    reg,
  );
  if (!r.ok) throw new Error(r.error.message);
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

const go = (d: Draft, i: PlaceInput): Result<OpResult> => place(d, i, reg);

describe("door", () => {
  test("outward door on the south wall", () => {
    const d = mk();
    const r = value(go(d, { feature: "door", at: [4, 1, 8], facing: "outward", block: "minecraft:spruce_door", params: { hinge: "left" } }));
    expect(r.changed).toBe(2);
    expect(at(d, [4, 1, 8])).toMatchObject({
      id: "minecraft:spruce_door",
      props: { facing: "north", half: "lower", hinge: "left", open: "false" },
    });
    expect(at(d, [4, 2, 8])).toMatchObject({ props: { facing: "north", half: "upper", hinge: "left" } });
  });

  test("defaults to an outward oak door", () => {
    const d = mk();
    value(go(d, { feature: "door", at: [0, 1, 4] }));
    expect(at(d, [0, 1, 4])).toMatchObject({ id: "minecraft:oak_door", props: { facing: "east", hinge: "left" } });
  });

  test("ties go to the z axis; inward is the opposite; centre is ambiguous", () => {
    const d = mk();
    value(go(d, { feature: "door", at: [0, 1, 0], facing: "outward" }));
    expect(at(d, [0, 1, 0]).props["facing"]).toBe("south");
    value(go(d, { feature: "door", at: [8, 1, 4], facing: "inward" }));
    expect(at(d, [8, 1, 4]).props["facing"]).toBe("east");
    expect(errorOf(go(d, { feature: "door", at: [4, 1, 4], facing: "outward" })).code).toBe("bad_params");
  });
});

describe("window", () => {
  test("two panes seen from outside plus a sill", () => {
    const d = mk();
    const r = value(go(d, { feature: "window", at: [1, 2, 8], facing: "outward", params: { width: 2, height: 1, sill: "@trim" } }));
    expect(r.changed).toBe(4);
    expect(getKey(d, [1, 2, 8])).toBe("minecraft:glass");
    expect(getKey(d, [2, 2, 8])).toBe("minecraft:glass");
    expect(getKey(d, [3, 2, 8])).toBe(AIR);
    expect(getKey(d, [1, 1, 8])).toBe("minecraft:stripped_spruce_log[axis=y]");
    expect(getKey(d, [2, 1, 8])).toBe("minecraft:stripped_spruce_log[axis=y]");
  });

  test("right is counter-clockwise of facing on a north wall", () => {
    const d = mk();
    value(go(d, { feature: "window", at: [5, 2, 0], facing: "outward", params: { width: 2, height: 1 } }));
    expect(getKey(d, [5, 2, 0])).toBe("minecraft:glass");
    expect(getKey(d, [4, 2, 0])).toBe("minecraft:glass");
  });

  test("glass param swaps between full glass and panes; default is full glass", () => {
    const d = mk();
    value(go(d, { feature: "window", at: [1, 2, 8], facing: "outward", block: "minecraft:glass_pane", params: { width: 1, height: 1 } }));
    expect(getKey(d, [1, 2, 8])).toBe("minecraft:glass");
    value(go(d, { feature: "window", at: [4, 2, 8], facing: "outward", params: { width: 1, height: 1, glass: "pane" } }));
    expect(at(d, [4, 2, 8]).id).toBe("minecraft:glass_pane");
    value(go(d, { feature: "window", at: [6, 2, 8], facing: "outward", block: "minecraft:red_stained_glass", params: { width: 1, height: 1, glass: "pane" } }));
    expect(at(d, [6, 2, 8]).id).toBe("minecraft:red_stained_glass_pane");
    const e = errorOf(go(d, { feature: "window", at: [1, 4, 8], facing: "outward", block: "minecraft:tinted_glass", params: { glass: "pane" } }));
    expect(e.code).toBe("bad_params");
  });

  test("sill below the draft leaves it untouched", () => {
    const d = mk();
    const e = errorOf(go(d, { feature: "window", at: [1, 0, 8], facing: "outward", params: { sill: "@trim" } }));
    expect(e.code).toBe("out_of_bounds");
    expect(getKey(d, [1, 0, 8])).toBe(AIR);
  });
});

describe("bed, ladder, stairs_run", () => {
  test("bed foot at, head forward", () => {
    const d = mk();
    value(go(d, { feature: "bed", at: [4, 1, 2], facing: "east" }));
    expect(at(d, [4, 1, 2])).toMatchObject({ id: "minecraft:red_bed", props: { facing: "east", part: "foot" } });
    expect(at(d, [5, 1, 2])).toMatchObject({ props: { facing: "east", part: "head" } });
  });

  test("ladder column", () => {
    const d = mk();
    value(go(d, { feature: "ladder", at: [4, 1, 4], facing: "south", params: { length: 4 } }));
    for (const y of [1, 2, 3, 4]) expect(at(d, [4, y, 4])).toMatchObject({ id: "minecraft:ladder", props: { facing: "south" } });
    expect(getKey(d, [4, 5, 4])).toBe(AIR);
  });

  test("stairs_run climbs one per step", () => {
    const d = mk();
    value(go(d, { feature: "stairs_run", at: [1, 1, 1], facing: "east" }));
    for (const i of [0, 1, 2]) {
      expect(at(d, [1 + i, 1 + i, 1])).toMatchObject({ id: "minecraft:spruce_stairs", props: { facing: "east", half: "bottom" } });
    }
  });

  test("ladder and stairs_run need a facing", () => {
    const d = mk();
    expect(errorOf(go(d, { feature: "ladder", at: [4, 1, 4] })).code).toBe("bad_params");
    expect(errorOf(go(d, { feature: "stairs_run", at: [1, 1, 1] })).code).toBe("bad_params");
  });
});

describe("light", () => {
  test("lantern floor, ceiling", () => {
    const d = mk();
    value(go(d, { feature: "light", at: [1, 1, 1] }));
    expect(at(d, [1, 1, 1])).toMatchObject({ id: "minecraft:lantern", props: { hanging: "false" } });
    value(go(d, { feature: "light", at: [2, 6, 2], params: { mount: "ceiling" } }));
    expect(at(d, [2, 6, 2]).props["hanging"]).toBe("true");
  });

  test("torch on a wall becomes a wall torch", () => {
    const d = mk();
    value(go(d, { feature: "light", at: [1, 3, 1], facing: "east", block: "minecraft:torch", params: { mount: "wall" } }));
    expect(at(d, [1, 3, 1])).toMatchObject({ id: "minecraft:wall_torch", props: { facing: "east" } });
  });

  test("wall mount without facing, torch on ceiling, lantern on wall are errors", () => {
    const d = mk();
    expect(errorOf(go(d, { feature: "light", at: [1, 3, 1], block: "minecraft:torch", params: { mount: "wall" } })).code).toBe("bad_params");
    expect(errorOf(go(d, { feature: "light", at: [1, 3, 1], block: "minecraft:torch", params: { mount: "ceiling" } })).code).toBe("bad_params");
    expect(errorOf(go(d, { feature: "light", at: [1, 3, 1], facing: "east", params: { mount: "wall" } })).code).toBe("bad_params");
  });
});

describe("bounds", () => {
  test("feature poking out of the draft changes nothing", () => {
    const d = mk();
    expect(errorOf(go(d, { feature: "door", at: [4, 7, 8], facing: "outward" })).code).toBe("out_of_bounds");
    expect(getKey(d, [4, 7, 8])).toBe(AIR);
    expect(errorOf(go(d, { feature: "ladder", at: [4, 1, 4], facing: "south", params: { length: 10 } })).code).toBe("out_of_bounds");
    expect(getKey(d, [4, 1, 4])).toBe(AIR);
  });

  test("explicit coordinates", () => {
    const d = mk();
    expect(errorOf(go(d, { feature: "bed", at: [9, 1, 1] })).code).toBe("out_of_bounds");
    expect(errorOf(go(d, { feature: "bed", at: [1.5, 1, 1] })).code).toBe("bad_params");
  });
});
