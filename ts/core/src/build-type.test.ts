import { describe, expect, test } from "vitest";
import type { BuildType } from "./build-type.js";
import { createDraft, setBlock, type Draft } from "./draft.js";
import { lint } from "./lint.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

const reg = loadRegistry();

function mk(size: Vec3): Draft {
  const r = createDraft("d", "d", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
function box(d: Draft, a: Vec3, b: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) setBlock(d, [x, y, z], s.value);
}
function door(d: Draft, [x, y, z]: Vec3): void {
  box(d, [x, y, z], [x, y, z], "minecraft:oak_door[facing=east,half=lower]");
  box(d, [x, y + 1, z], [x, y + 1, z], "minecraft:oak_door[facing=east,half=upper]");
}
/** A sealed 9x6x9 stone room with a lantern in it. */
function hut(): Draft {
  const d = mk([9, 6, 9]);
  box(d, [0, 0, 0], [8, 5, 8], "minecraft:stone");
  box(d, [1, 1, 1], [7, 4, 7], "minecraft:air");
  box(d, [4, 1, 6], [4, 1, 6], "minecraft:lantern");
  return d;
}
const found = (d: Draft, type: BuildType): string[] => lint(d, reg, type).issues.map((i) => `${i.severity} ${i.rule}`);

describe("house", () => {
  test("a door at ground level is a way in", () => {
    const d = hut();
    door(d, [0, 1, 4]);
    expect(found(d, "house")).toEqual([]);
  });

  test.each([
    ["a hole in the roof", (d: Draft): void => box(d, [4, 5, 4], [4, 5, 4], "minecraft:air")],
    ["a window hole 1 block high", (d: Draft): void => box(d, [0, 2, 4], [0, 2, 4], "minecraft:air")],
    ["a door 2 blocks up", (d: Draft): void => door(d, [0, 3, 4])],
  ])("%s is not a way in", (_name, open) => {
    const d = hut();
    open(d);
    expect(found(d, "house")).toContain("error no_entrance");
    expect(found(d, "other")).toEqual([]);
  });

  test("a door blocked by a pillar is an error, a carpet is not in the way", () => {
    const d = hut();
    door(d, [0, 1, 4]);
    box(d, [1, 1, 4], [1, 1, 4], "minecraft:white_carpet");
    expect(found(d, "house")).toEqual([]);
    box(d, [1, 2, 4], [1, 2, 4], "minecraft:oak_log");
    expect(found(d, "house")).toContain("error blocked_door");
    expect(found(d, "decoration")).toContain("warning blocked_door");
  });

  test("a sealed second storey is an error until a ladder leads up", () => {
    const d = mk([9, 10, 9]);
    box(d, [0, 0, 0], [8, 9, 8], "minecraft:stone");
    box(d, [1, 1, 1], [7, 4, 7], "minecraft:air");
    box(d, [1, 6, 1], [7, 8, 7], "minecraft:air");
    door(d, [0, 1, 4]);
    expect(found(d, "house")).toContain("error unreachable_room");
    box(d, [1, 1, 7], [1, 4, 7], "minecraft:ladder[facing=east]");
    box(d, [1, 5, 7], [1, 5, 7], "minecraft:oak_trapdoor[half=top]");
    expect(found(d, "house").filter((i) => i.startsWith("error"))).toEqual([]);
  });

  test("an unlit storey is a warning; a solid block has no interior", () => {
    const d = hut();
    door(d, [0, 1, 4]);
    box(d, [4, 1, 6], [4, 1, 6], "minecraft:air");
    expect(found(d, "house")).toEqual(["warning dark_storey"]);
    const solid = mk([5, 5, 5]);
    box(solid, [0, 0, 0], [4, 4, 4], "minecraft:stone");
    expect(found(solid, "house")).toEqual(["error no_interior"]);
    expect(found(solid, "decoration")).toEqual([]);
  });
});

describe("tower", () => {
  test("needs a way to the top", () => {
    const d = mk([7, 30, 7]);
    box(d, [0, 0, 0], [6, 29, 6], "minecraft:stone");
    box(d, [1, 1, 1], [5, 24, 5], "minecraft:air");
    door(d, [0, 1, 3]);
    expect(found(d, "tower")).toContain("error no_way_up");
    expect(found(d, "house")).not.toContain("error no_way_up");
    box(d, [1, 1, 5], [1, 24, 5], "minecraft:ladder[facing=east]");
    expect(found(d, "tower")).not.toContain("error no_way_up");
  });
});

describe("bridge", () => {
  test("the deck must be walkable end to end, along either axis", () => {
    for (const size of [[30, 6, 5], [5, 6, 30]] as const) {
      const d = mk(size);
      box(d, [0, 3, 0], [size[0] - 1, 3, size[2] - 1], "minecraft:stone");
      expect(found(d, "bridge")).toEqual([]);
      const [a, b]: [Vec3, Vec3] = size[0] > size[2] ? [[14, 4, 0], [14, 5, 4]] : [[0, 4, 14], [4, 5, 14]];
      box(d, a, b, "minecraft:stone");
      expect(found(d, "bridge")).toEqual(["error broken_deck"]);
    }
  });
});
