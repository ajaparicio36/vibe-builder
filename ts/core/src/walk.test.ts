import { describe, expect, test } from "vitest";
import { createDraft, setBlock, type Draft } from "./draft.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";
import { storeys, walkMap } from "./walk.js";

const reg = loadRegistry();

function box(d: Draft, a: Vec3, b: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) setBlock(d, [x, y, z], s.value);
}
function mk(size: Vec3): Draft {
  const r = createDraft("d", "d", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe("walkMap", () => {
  test("a carpet can be stood on, a slab blocks, a fence cannot be stood on, a ladder can be climbed", () => {
    const d = mk([5, 4, 1]);
    box(d, [0, 0, 0], [4, 0, 0], "minecraft:stone");
    box(d, [0, 1, 0], [0, 1, 0], "minecraft:white_carpet");
    box(d, [1, 1, 0], [1, 1, 0], "minecraft:stone_slab[type=bottom]");
    box(d, [2, 1, 0], [2, 1, 0], "minecraft:oak_fence");
    box(d, [3, 1, 0], [3, 2, 0], "minecraft:ladder[facing=south]");
    const m = walkMap(d, reg);
    expect(m.stand(0, 1, 0)).toBe(true);
    expect([m.stand(1, 1, 0), m.stand(1, 2, 0)]).toEqual([false, true]);
    expect([m.stand(2, 1, 0), m.stand(2, 2, 0)]).toEqual([false, false]);
    expect(m.stand(3, 2, 0)).toBe(true);
  });

  test("finds each storey once, and doors by their lower half", () => {
    const d = mk([9, 11, 9]);
    box(d, [0, 0, 0], [8, 10, 8], "minecraft:stone");
    box(d, [1, 1, 1], [7, 4, 7], "minecraft:air");
    box(d, [1, 6, 1], [7, 9, 7], "minecraft:air");
    box(d, [4, 1, 0], [4, 1, 0], "minecraft:oak_door[facing=south,half=lower]");
    box(d, [4, 2, 0], [4, 2, 0], "minecraft:oak_door[facing=south,half=upper]");
    const m = walkMap(d, reg);
    expect(storeys(m)).toEqual([1, 6]);
    expect(storeys(m, [0, 5, 0], [8, 10, 8])).toEqual([6]);
    expect(m.doors).toEqual([{ pos: [4, 1, 0], facing: "south", id: "minecraft:oak_door" }]);
  });
});
