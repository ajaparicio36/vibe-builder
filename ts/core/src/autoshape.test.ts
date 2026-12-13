import { describe, expect, test } from "vitest";
import { autoShape, loadConnectRules } from "./autoshape.js";
import { createDraft, getBlock, setBlock, type Draft } from "./draft.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

const reg = loadRegistry();

function mk(size: Vec3 = [5, 4, 5]): Draft {
  const r = createDraft("d1", "test", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function put(d: Draft, p: Vec3, text: string): void {
  const r = parseState(text, reg);
  if (!r.ok) throw new Error(r.error.message);
  setBlock(d, p, r.value);
}

/** Runs autoShape and asserts a second run changes nothing. */
function shape(d: Draft): number {
  const first = autoShape(d, reg);
  expect(autoShape(d, reg).changed).toBe(0);
  return first.changed;
}

function at(d: Draft, p: Vec3, ...keys: string[]): Record<string, string | undefined> {
  const s = getBlock(d, p);
  return Object.fromEntries(keys.map((k) => [k, s.props[k]]));
}

describe("loadConnectRules", () => {
  test("is cached and covers every kind", () => {
    const r = loadConnectRules();
    expect(loadConnectRules()).toBe(r);
    expect(r.rules.map((x) => x.kind).sort()).toEqual(["fence", "leaves", "pane", "redstone", "stairs", "wall"]);
  });
});

describe("fence", () => {
  test("L shape connects only to the neighbouring fences", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_fence");
    put(d, [2, 0, 1], "oak_fence");
    put(d, [1, 0, 2], "oak_fence");
    expect(shape(d)).toBe(3);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west")).toEqual({
      north: "false",
      east: "true",
      south: "true",
      west: "false",
    });
    expect(at(d, [2, 0, 1], "east", "west", "south")).toEqual({ east: "false", west: "true", south: "false" });
    expect(at(d, [1, 0, 2], "north", "east")).toEqual({ north: "true", east: "false" });
  });

  test("connects to a solid block face but not to leaves", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_fence");
    put(d, [2, 0, 1], "stone");
    put(d, [0, 0, 1], "oak_leaves");
    shape(d);
    expect(at(d, [1, 0, 1], "east", "west")).toEqual({ east: "true", west: "false" });
  });

  test("families: wooden fences join each other, nether brick does not join wood", () => {
    const d = mk();
    put(d, [0, 0, 1], "oak_fence");
    put(d, [1, 0, 1], "spruce_fence");
    put(d, [2, 0, 1], "nether_brick_fence");
    put(d, [3, 0, 1], "nether_brick_fence");
    shape(d);
    expect(at(d, [0, 0, 1], "east")).toEqual({ east: "true" });
    expect(at(d, [1, 0, 1], "west", "east")).toEqual({ west: "true", east: "false" });
    expect(at(d, [2, 0, 1], "west", "east")).toEqual({ west: "false", east: "true" });
  });

  test("fence gate connects only across its facing axis", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_fence");
    put(d, [2, 0, 1], "oak_fence_gate[facing=north]");
    put(d, [1, 0, 2], "oak_fence_gate[facing=north]");
    shape(d);
    expect(at(d, [1, 0, 1], "east", "south")).toEqual({ east: "true", south: "false" });
  });
});

describe("pane", () => {
  test("a pane line meets a wall and glass", () => {
    const d = mk();
    put(d, [0, 0, 1], "cobblestone_wall");
    put(d, [1, 0, 1], "glass_pane");
    put(d, [2, 0, 1], "glass_pane");
    put(d, [3, 0, 1], "glass");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west")).toEqual({
      north: "false",
      east: "true",
      south: "false",
      west: "true",
    });
    expect(at(d, [2, 0, 1], "east", "west")).toEqual({ east: "true", west: "true" });
    expect(at(d, [0, 0, 1], "east", "west")).toEqual({ east: "low", west: "none" });
  });
});

describe("stairs", () => {
  const cases = [
    // [front/behind stair facing, expected shape of the east-facing stair at [1,0,1]]
    ["behind", "north", "outer_left"],
    ["behind", "south", "outer_right"],
    ["front", "north", "inner_left"],
    ["front", "south", "inner_right"],
  ] as const;

  for (const half of ["bottom", "top"]) {
    for (const [side, other, shape_] of cases) {
      test(`${half} ${side} neighbour facing ${other} gives ${shape_}`, () => {
        const d = mk();
        put(d, [1, 0, 1], `oak_stairs[facing=east,half=${half}]`);
        put(d, side === "behind" ? [2, 0, 1] : [0, 0, 1], `oak_stairs[facing=${other},half=${half}]`);
        shape(d);
        expect(at(d, [1, 0, 1], "shape")).toEqual({ shape: shape_ });
        expect(at(d, side === "behind" ? [2, 0, 1] : [0, 0, 1], "shape")).toEqual({ shape: "straight" });
      });
    }
  }

  test("a different half does not form a corner", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_stairs[facing=east,half=bottom]");
    put(d, [2, 0, 1], "oak_stairs[facing=north,half=top]");
    shape(d);
    expect(at(d, [1, 0, 1], "shape")).toEqual({ shape: "straight" });
  });

  test("a lone stair resets a stale corner shape to straight", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_stairs[facing=east,half=bottom,shape=inner_left]");
    shape(d);
    expect(at(d, [1, 0, 1], "shape")).toEqual({ shape: "straight" });
  });
});

describe("wall", () => {
  test("T with a block above has tall arms; open ends stay low", () => {
    const d = mk();
    put(d, [1, 0, 1], "cobblestone_wall");
    put(d, [0, 0, 1], "cobblestone_wall");
    put(d, [2, 0, 1], "cobblestone_wall");
    put(d, [1, 0, 2], "cobblestone_wall");
    put(d, [1, 1, 1], "stone");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west", "up")).toEqual({
      north: "none",
      east: "tall",
      south: "tall",
      west: "tall",
      up: "true",
    });
    expect(at(d, [0, 0, 1], "east", "up")).toEqual({ east: "low", up: "true" });
  });

  test("a straight low run has no post, a lone wall has one", () => {
    const d = mk();
    for (const x of [0, 1, 2]) put(d, [x, 0, 1], "cobblestone_wall");
    put(d, [4, 0, 4], "cobblestone_wall");
    shape(d);
    expect(at(d, [1, 0, 1], "up")).toEqual({ up: "false" });
    expect(at(d, [4, 0, 4], "up", "north")).toEqual({ up: "true", north: "none" });
  });

  test("a full cross under a block has no post; a low run under a perpendicular wall does", () => {
    const d = mk();
    for (const p of [[1, 0, 1], [0, 0, 1], [2, 0, 1], [1, 0, 0], [1, 0, 2]] as const) put(d, p, "cobblestone_wall");
    put(d, [1, 1, 1], "stone");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west", "up")).toEqual({
      north: "tall",
      east: "tall",
      south: "tall",
      west: "tall",
      up: "false",
    });
  });

  test("a wall above covers the post of a run beneath it", () => {
    const d = mk();
    for (const x of [0, 1, 2]) put(d, [x, 0, 1], "cobblestone_wall");
    for (const z of [0, 1, 2]) put(d, [1, 1, z], "cobblestone_wall");
    shape(d);
    expect(at(d, [1, 1, 1], "up")).toEqual({ up: "false" });
    expect(at(d, [1, 0, 1], "up", "east", "north")).toEqual({ up: "true", east: "low", north: "none" });
  });

  test("3-high column: up propagates from the top down and is stable", () => {
    const d = mk();
    for (const x of [0, 1, 2]) for (const y of [0, 1]) put(d, [x, y, 1], "cobblestone_wall[up=false]");
    put(d, [1, 2, 1], "cobblestone_wall[up=false]");
    shape(d);
    // top wall is alone: post. Below it the post carries down through the straight run.
    expect(at(d, [1, 2, 1], "up")).toEqual({ up: "true" });
    expect(at(d, [1, 1, 1], "up", "east", "west")).toEqual({ up: "true", east: "low", west: "low" });
    expect(at(d, [1, 0, 1], "up", "east", "west")).toEqual({ up: "true", east: "tall", west: "tall" });
  });
});

describe("redstone", () => {
  test("wire runs to a repeater along its axis and extends into a line", () => {
    const d = mk();
    put(d, [1, 0, 1], "redstone_wire");
    put(d, [2, 0, 1], "repeater[facing=east]");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west")).toEqual({
      north: "none",
      east: "side",
      south: "none",
      west: "side",
    });
  });

  test("a repeater across the axis does not connect; a lone wire is a cross", () => {
    const d = mk();
    put(d, [1, 0, 1], "redstone_wire[east=side]");
    put(d, [2, 0, 1], "repeater[facing=north]");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "east", "south", "west")).toEqual({
      north: "side",
      east: "side",
      south: "side",
      west: "side",
    });
  });

  test("lever on one side with a gap elsewhere", () => {
    const d = mk();
    put(d, [1, 0, 1], "redstone_wire");
    put(d, [1, 0, 2], "lever[face=floor,facing=north]");
    shape(d);
    expect(at(d, [1, 0, 1], "north", "south")).toEqual({ north: "side", south: "side" });
    expect(at(d, [1, 0, 1], "east", "west")).toEqual({ east: "none", west: "none" });
  });

  test("climbs a solid block to the wire on top", () => {
    const d = mk();
    put(d, [1, 0, 1], "redstone_wire");
    put(d, [2, 0, 1], "stone");
    put(d, [2, 1, 1], "redstone_wire");
    shape(d);
    expect(at(d, [1, 0, 1], "east")).toEqual({ east: "up" });
    expect(at(d, [2, 1, 1], "west")).toEqual({ west: "side" });
  });
});

describe("leaves", () => {
  test("placed leaves become persistent", () => {
    const d = mk();
    put(d, [1, 0, 1], "oak_leaves");
    put(d, [2, 0, 1], "oak_log");
    expect(shape(d)).toBe(1);
    expect(at(d, [1, 0, 1], "persistent")).toEqual({ persistent: "true" });
  });
});
