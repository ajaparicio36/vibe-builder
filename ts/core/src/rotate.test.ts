import { describe, expect, test } from "vitest";
import { loadRegistry } from "./registry.js";
import {
  facingVector,
  HANDLED_PROPS,
  IGNORED_DIRECTIONAL_PROPS,
  mirrorFacing,
  mirrorState,
  oppositeFacing,
  rotateFacing,
  rotateState,
  type Turns,
} from "./rotate.js";
import { formatState, parseState } from "./state.js";
import type { BlockState, Facing } from "./types.js";

const reg = loadRegistry();

function st(text: string): BlockState {
  const r = parseState(text, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const rot = (text: string, turns: Turns): string => formatState(rotateState(st(text), turns, reg), reg);
const mir = (text: string, axis: "x" | "z"): string => formatState(mirrorState(st(text), axis, reg), reg);

describe("facing helpers", () => {
  test("rotate, opposite, mirror, vector", () => {
    expect(rotateFacing("north", 1)).toBe("east");
    expect(rotateFacing("west", 1)).toBe("north");
    expect(rotateFacing("east", 3)).toBe("north");
    expect(oppositeFacing("south")).toBe("north");
    expect(mirrorFacing("east", "x")).toBe("west");
    expect(mirrorFacing("north", "x")).toBe("north");
    expect(mirrorFacing("north", "z")).toBe("south");
    expect(mirrorFacing("east", "z")).toBe("east");
    expect(facingVector("north")).toEqual([0, -1]);
    expect(facingVector("east")).toEqual([1, 0]);
    expect(facingVector("south")).toEqual([0, 1]);
    expect(facingVector("west")).toEqual([-1, 0]);
  });
});

describe("pinned rotation (one clockwise turn)", () => {
  test("facing cycles, up/down stay", () => {
    const f = (v: string): string => rot(`oak_stairs[facing=${v}]`, 1);
    expect(f("north")).toContain("facing=east");
    expect(f("east")).toContain("facing=south");
    expect(f("south")).toContain("facing=west");
    expect(f("west")).toContain("facing=north");
    expect(rot("barrel[facing=up]", 1)).toBe("minecraft:barrel[facing=up,open=false]");
  });
  test("rotation r -> r+4", () => {
    expect(rot("oak_sign[rotation=0]", 1)).toContain("rotation=4");
    expect(rot("oak_sign[rotation=13]", 1)).toContain("rotation=1");
    expect(rot("oak_sign[rotation=3]", 3)).toContain("rotation=15");
  });
  test("axis swaps x and z on odd turns only", () => {
    expect(rot("oak_log[axis=x]", 1)).toBe("minecraft:oak_log[axis=z]");
    expect(rot("oak_log[axis=z]", 3)).toBe("minecraft:oak_log[axis=x]");
    expect(rot("oak_log[axis=x]", 2)).toBe("minecraft:oak_log[axis=x]");
    expect(rot("oak_log[axis=y]", 1)).toBe("minecraft:oak_log[axis=y]");
    expect(rot("nether_portal[axis=x]", 1)).toBe("minecraft:nether_portal[axis=z]");
  });
  test("side properties move with their direction", () => {
    expect(rot("oak_fence[north=true]", 1)).toBe(
      "minecraft:oak_fence[east=true,north=false,south=false,waterlogged=false,west=false]",
    );
    expect(rot("cobblestone_wall[west=tall,up=true]", 1)).toContain("north=tall");
    expect(rot("redstone_wire[east=up,south=side]", 1)).toContain("south=up");
    expect(rot("redstone_wire[east=up,south=side]", 1)).toContain("west=side");
  });
  test("rail shapes", () => {
    const s = (v: string): string => rot(`rail[shape=${v}]`, 1);
    expect(s("north_south")).toContain("shape=east_west");
    expect(s("east_west")).toContain("shape=north_south");
    expect(s("north_east")).toContain("shape=south_east");
    expect(s("south_east")).toContain("shape=south_west");
    expect(s("south_west")).toContain("shape=north_west");
    expect(s("north_west")).toContain("shape=north_east");
    expect(s("ascending_north")).toContain("shape=ascending_east");
    expect(s("ascending_east")).toContain("shape=ascending_south");
    expect(s("ascending_south")).toContain("shape=ascending_west");
    expect(s("ascending_west")).toContain("shape=ascending_north");
  });
  test("orientation, stairs shape and hinge do not change by rotation", () => {
    expect(rot("crafter[orientation=north_up]", 1)).toContain("orientation=east_up");
    expect(rot("jigsaw[orientation=down_east]", 1)).toContain("orientation=down_south");
    expect(rot("oak_stairs[shape=inner_left]", 1)).toContain("shape=inner_left");
    expect(rot("oak_door[hinge=right]", 1)).toContain("hinge=right");
  });
});

describe("pinned mirroring", () => {
  test("facing", () => {
    expect(mir("oak_stairs[facing=east]", "x")).toContain("facing=west");
    expect(mir("oak_stairs[facing=north]", "x")).toContain("facing=north");
    expect(mir("oak_stairs[facing=north]", "z")).toContain("facing=south");
    expect(mir("oak_stairs[facing=east]", "z")).toContain("facing=east");
  });
  test("rotation", () => {
    expect(mir("oak_sign[rotation=4]", "x")).toContain("rotation=12");
    expect(mir("oak_sign[rotation=0]", "x")).toContain("rotation=0");
    expect(mir("oak_sign[rotation=0]", "z")).toContain("rotation=8");
    expect(mir("oak_sign[rotation=4]", "z")).toContain("rotation=4");
    expect(mir("oak_sign[rotation=3]", "z")).toContain("rotation=5");
  });
  test("stairs shape, hinge, chest type, side_chain swap hands", () => {
    expect(mir("oak_stairs[shape=inner_left]", "x")).toContain("shape=inner_right");
    expect(mir("oak_stairs[shape=outer_right]", "z")).toContain("shape=outer_left");
    expect(mir("oak_stairs[shape=straight]", "x")).toContain("shape=straight");
    expect(mir("oak_door[hinge=left]", "x")).toContain("hinge=right");
    expect(mir("chest[type=left,facing=north]", "x")).toBe(
      "minecraft:chest[facing=north,type=right,waterlogged=false]",
    );
    expect(mir("chest[type=single]", "x")).toContain("type=single");
    expect(mir("oak_shelf[side_chain=left]", "z")).toContain("side_chain=right");
    expect(mir("oak_shelf[side_chain=center]", "z")).toContain("side_chain=center");
  });
  test("slab type is left alone", () => {
    expect(mir("oak_slab[type=top]", "x")).toContain("type=top");
  });
  test("axis stays; sides swap on the mirrored axis only", () => {
    expect(mir("oak_log[axis=x]", "x")).toBe("minecraft:oak_log[axis=x]");
    const f = "oak_fence[east=true]";
    expect(mir(f, "x")).toContain("west=true");
    expect(mir(f, "x")).toContain("east=false");
    expect(mir(f, "z")).toContain("east=true");
  });
  test("rails", () => {
    expect(mir("rail[shape=north_east]", "x")).toContain("shape=north_west");
    expect(mir("rail[shape=north_east]", "z")).toContain("shape=south_east");
    expect(mir("rail[shape=north_south]", "z")).toContain("shape=north_south");
    expect(mir("rail[shape=ascending_east]", "x")).toContain("shape=ascending_west");
    expect(mir("rail[shape=ascending_north]", "z")).toContain("shape=ascending_south");
    expect(mir("rail[shape=ascending_north]", "x")).toContain("shape=ascending_north");
  });
  test("orientation", () => {
    expect(mir("crafter[orientation=east_up]", "x")).toContain("orientation=west_up");
    expect(mir("jigsaw[orientation=up_north]", "z")).toContain("orientation=up_south");
  });
});

describe("composites", () => {
  test("rotate(1) then mirror(x) of facing north is west; of east is south", () => {
    const north = rotateState(st("oak_stairs[facing=north]"), 1, reg);
    expect(mirrorState(north, "x", reg).props["facing"]).toBe("west");
    const east = rotateState(st("oak_stairs[facing=east]"), 1, reg);
    expect(mirrorState(east, "x", reg).props["facing"]).toBe("south");
  });
  test("rotate(1) then mirror(x) equals mirror(z) then rotate(1) on a sign", () => {
    const a = formatState(mirrorState(rotateState(st("oak_sign[rotation=3]"), 1, reg), "x", reg), reg);
    expect(a).toBe(formatState(rotateState(mirrorState(st("oak_sign[rotation=3]"), "z", reg), 1, reg), reg));
    expect(a).toContain("rotation=9"); // (16 - (3 + 4)) % 16
  });
});

// Every block with each directional property set to each of its values, one property at a time.
function* variants(): Generator<BlockState> {
  const names = new Set<string>(HANDLED_PROPS);
  for (const id of reg.ids()) {
    const def = reg.def(id);
    if (!def) continue;
    yield { id, props: def.default };
    for (const [k, values] of Object.entries(def.properties)) {
      if (!names.has(k)) continue;
      for (const v of values) yield { id, props: { ...def.default, [k]: v } };
    }
  }
}

function validFor(s: BlockState): boolean {
  const def = reg.def(s.id);
  const keys = Object.keys(s.props).sort().join();
  return (
    def !== undefined &&
    keys === Object.keys(def.properties).sort().join() &&
    Object.entries(s.props).every(([k, v]) => def.properties[k]?.includes(v))
  );
}

describe("registry-wide properties", () => {
  test("4 turns = identity, rotations compose, mirror twice = identity, results stay valid", () => {
    let n = 0;
    for (const s of variants()) {
      n++;
      const key = formatState(s, reg);
      let r = s;
      for (let i = 0; i < 4; i++) {
        r = rotateState(r, 1, reg);
        expect(validFor(r), key).toBe(true);
      }
      expect(formatState(r, reg), key).toBe(key);
      expect(formatState(rotateState(rotateState(s, 1, reg), 2, reg), reg), key).toBe(
        formatState(rotateState(s, 3, reg), reg),
      );
      expect(formatState(rotateState(rotateState(s, 2, reg), 2, reg), reg), key).toBe(key);
      for (const axis of ["x", "z"] as const) {
        const m = mirrorState(s, axis, reg);
        expect(validFor(m), key).toBe(true);
        expect(formatState(mirrorState(m, axis, reg), reg), key).toBe(key);
      }
    }
    expect(n).toBeGreaterThan(2000);
  });

  test("mirror(x) after rotate(1) equals rotate(1) after mirror(z); mirror x then z equals rotate(2)", () => {
    for (const s of variants()) {
      const key = formatState(s, reg);
      expect(formatState(mirrorState(rotateState(s, 1, reg), "x", reg), reg), key).toBe(
        formatState(rotateState(mirrorState(s, "z", reg), 1, reg), reg),
      );
      // Hand-flipping props (hinge, stairs shape, chest type) flip twice, so only the pure-rotation props agree.
      const both = mirrorState(mirrorState(s, "x", reg), "z", reg);
      expect(formatState(both, reg), key).toBe(formatState(rotateState(s, 2, reg), reg));
    }
  });

  test("every property with direction-like values is handled or deliberately ignored", () => {
    const words = new Set(["north", "south", "east", "west", "up", "down", "left", "right", "x", "z"]);
    const seen = new Set<string>();
    for (const id of reg.ids()) {
      for (const [k, values] of Object.entries(reg.def(id)?.properties ?? {})) {
        if (values.some((v) => v.split("_").some((t) => words.has(t)))) seen.add(k);
      }
    }
    const known = new Set<string>([...HANDLED_PROPS, ...IGNORED_DIRECTIONAL_PROPS]);
    expect([...seen].filter((k) => !known.has(k))).toEqual([]);
    for (const k of HANDLED_PROPS) if (k !== "rotation") expect(seen.has(k), k).toBe(true);
  });

  test("handles every facing value without throwing", () => {
    const f: Facing[] = ["north", "east", "south", "west"];
    expect(f.map((x) => rotateFacing(x, 2))).toEqual(["south", "west", "north", "east"]);
  });
});
