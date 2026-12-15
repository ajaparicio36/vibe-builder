import { describe, expect, test } from "vitest";
import { createDraft, setBlock, type Draft } from "./draft.js";
import { lint, type LintIssue, type LintRule } from "./lint.js";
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

/** Fills the whole y=0 layer with stone so the floor is one connected piece. */
function floor(d: Draft): void {
  for (let x = 0; x < d.size[0]; x++) for (let z = 0; z < d.size[2]; z++) put(d, [x, 0, z], "minecraft:stone");
}

function of(d: Draft, rule: LintRule): LintIssue[] {
  return lint(d, reg).issues.filter((i) => i.rule === rule);
}

describe("lint: gravity", () => {
  test("sand over air is an error at its position", () => {
    const d = mk([5, 5, 5]);
    floor(d);
    put(d, [2, 2, 2], "minecraft:sand");
    put(d, [2, 3, 2], "minecraft:stone"); // keeps the sand connected, not detached
    const issues = of(d, "gravity");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "error", rule: "gravity", pos: [2, 2, 2] });
  });

  test("sand on y=0 (ground) or on a solid block is fine", () => {
    const d = mk([5, 5, 5]);
    put(d, [0, 0, 0], "minecraft:sand");
    put(d, [1, 0, 0], "minecraft:stone");
    put(d, [1, 1, 0], "minecraft:gravel");
    put(d, [0, 1, 0], "minecraft:red_concrete_powder");
    expect(lint(d, reg)).toEqual({ errors: 0, warnings: 0, issues: [] });
  });
});

describe("lint: unsupported", () => {
  test("floor torch: floating is an error, on stone or y=0 is fine", () => {
    const d = mk([5, 5, 5]);
    floor(d);
    put(d, [1, 1, 1], "minecraft:torch");
    put(d, [3, 3, 3], "minecraft:torch");
    put(d, [3, 2, 3], "minecraft:stone");
    const issues = of(d, "unsupported");
    expect(issues.map((i) => i.pos)).toEqual([]);
    put(d, [3, 2, 3], "minecraft:air");
    expect(of(d, "unsupported").map((i) => i.pos)).toEqual([[3, 3, 3]]);
    const g = mk([2, 2, 2]);
    put(g, [0, 0, 0], "minecraft:torch");
    expect(of(g, "unsupported")).toHaveLength(0);
  });

  test("each floor-supported type is flagged over air", () => {
    const types = [
      "minecraft:oak_sign",
      "minecraft:redstone_wire",
      "minecraft:rail",
      "minecraft:white_carpet",
      "minecraft:stone_pressure_plate",
      "minecraft:poppy",
      "minecraft:oak_sapling",
    ];
    for (const t of types) {
      const d = mk([3, 3, 3]);
      put(d, [1, 1, 1], t);
      expect(of(d, "unsupported").map((i) => i.pos)).toEqual([[1, 1, 1]]);
      put(d, [1, 0, 1], "minecraft:stone");
      expect(of(d, "unsupported")).toHaveLength(0);
    }
  });

  test("wall torch needs a block opposite its facing", () => {
    const d = mk([5, 3, 5]);
    put(d, [2, 1, 2], "minecraft:wall_torch[facing=east]");
    expect(of(d, "unsupported")).toHaveLength(1);
    put(d, [3, 1, 2], "minecraft:stone"); // in front of the torch: still unsupported
    expect(of(d, "unsupported")).toHaveLength(1);
    put(d, [1, 1, 2], "minecraft:stone"); // behind it (west)
    expect(of(d, "unsupported")).toHaveLength(0);
  });

  test("ladder and wall sign use the same behind rule", () => {
    const d = mk([5, 3, 5]);
    put(d, [2, 1, 2], "minecraft:ladder[facing=north]");
    put(d, [3, 1, 3], "minecraft:oak_wall_sign[facing=north]");
    expect(of(d, "unsupported")).toHaveLength(2);
    put(d, [2, 1, 3], "minecraft:stone"); // south of the ladder: behind a north-facing ladder
    put(d, [3, 1, 4], "minecraft:stone");
    expect(of(d, "unsupported")).toHaveLength(0);
  });

  test("lever and button follow face: floor below, ceiling above, wall behind", () => {
    const cases: [string, Vec3][] = [
      ["minecraft:lever[face=floor]", [2, 0, 2]],
      ["minecraft:lever[face=ceiling]", [2, 2, 2]],
      ["minecraft:stone_button[face=wall,facing=south]", [2, 1, 1]],
    ];
    for (const [text, support] of cases) {
      const d = mk([5, 3, 5]);
      put(d, [2, 1, 2], text);
      expect(of(d, "unsupported")).toHaveLength(1);
      put(d, support, "minecraft:stone");
      expect(of(d, "unsupported")).toHaveLength(0);
    }
  });

  test("lantern: hanging=true needs a block above, hanging=false below", () => {
    const d = mk([3, 3, 3]);
    put(d, [1, 1, 1], "minecraft:lantern[hanging=true]");
    expect(of(d, "unsupported")).toHaveLength(1);
    put(d, [1, 2, 1], "minecraft:stone");
    expect(of(d, "unsupported")).toHaveLength(0);
    put(d, [1, 1, 1], "minecraft:lantern[hanging=false]");
    expect(of(d, "unsupported")).toHaveLength(1);
    put(d, [1, 0, 1], "minecraft:stone");
    expect(of(d, "unsupported")).toHaveLength(0);
  });
});

describe("lint: half_block", () => {
  test("door halves must match", () => {
    const d = mk([3, 4, 3]);
    put(d, [1, 0, 1], "minecraft:oak_door[half=lower]");
    expect(of(d, "half_block").map((i) => i.pos)).toEqual([[1, 0, 1]]);
    put(d, [1, 1, 1], "minecraft:oak_door[half=upper]");
    expect(of(d, "half_block")).toHaveLength(0);
    put(d, [1, 0, 1], "minecraft:air");
    expect(of(d, "half_block").map((i) => i.pos)).toEqual([[1, 1, 1]]);
  });

  test("a lower half with a different block above is an error", () => {
    const d = mk([3, 4, 3]);
    put(d, [1, 0, 1], "minecraft:oak_door[half=lower]");
    put(d, [1, 1, 1], "minecraft:spruce_door[half=upper]");
    expect(of(d, "half_block")).toHaveLength(2);
  });

  test("tall plants need both halves", () => {
    const d = mk([3, 4, 3]);
    put(d, [1, 0, 1], "minecraft:dirt");
    put(d, [1, 1, 1], "minecraft:lilac[half=lower]");
    expect(of(d, "half_block")).toHaveLength(1);
    put(d, [1, 2, 1], "minecraft:lilac[half=upper]");
    expect(of(d, "half_block")).toHaveLength(0);
  });

  test("stairs (half=top/bottom) are not half blocks", () => {
    const d = mk([3, 3, 3]);
    put(d, [1, 1, 1], "minecraft:oak_stairs[half=top]");
    expect(of(d, "half_block")).toHaveLength(0);
  });

  test("bed foot needs the head in front of it with the same facing", () => {
    const d = mk([5, 2, 5]);
    put(d, [2, 0, 2], "minecraft:red_bed[part=foot,facing=east]");
    expect(of(d, "half_block").map((i) => i.pos)).toEqual([[2, 0, 2]]);
    put(d, [3, 0, 2], "minecraft:red_bed[part=head,facing=east]");
    expect(of(d, "half_block")).toHaveLength(0);
    put(d, [2, 0, 2], "minecraft:air");
    expect(of(d, "half_block").map((i) => i.pos)).toEqual([[3, 0, 2]]);
  });
});

describe("lint: soil", () => {
  test("saplings and flowers: grass and dirt pass, stone warns", () => {
    for (const [below, warns] of [
      ["minecraft:grass_block", 0],
      ["minecraft:dirt", 0],
      ["minecraft:stone", 1],
    ] as const) {
      const d = mk([3, 3, 3]);
      put(d, [1, 0, 1], below);
      put(d, [1, 1, 1], "minecraft:oak_sapling");
      const issues = of(d, "soil");
      expect(issues).toHaveLength(warns);
      if (warns > 0) expect(issues[0]).toMatchObject({ severity: "warning", pos: [1, 1, 1] });
    }
  });

  test("short grass and ferns warn on stone", () => {
    const d = mk([3, 3, 3]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:short_grass");
    put(d, [2, 0, 2], "minecraft:stone");
    put(d, [2, 1, 2], "minecraft:fern");
    expect(of(d, "soil")).toHaveLength(2);
  });

  test("crops need farmland", () => {
    const d = mk([3, 3, 3]);
    put(d, [0, 0, 0], "minecraft:dirt");
    put(d, [0, 1, 0], "minecraft:wheat");
    put(d, [2, 0, 2], "minecraft:farmland");
    put(d, [2, 1, 2], "minecraft:wheat");
    expect(of(d, "soil").map((i) => i.pos)).toEqual([[0, 1, 0]]);
  });

  test("cactus needs sand, sugar cane takes sand or dirt, and both may stack", () => {
    const d = mk([5, 4, 3]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:cactus"); // warns
    put(d, [1, 0, 0], "minecraft:sand");
    put(d, [1, 1, 0], "minecraft:cactus");
    put(d, [1, 2, 0], "minecraft:cactus"); // stacked: fine
    put(d, [2, 0, 0], "minecraft:dirt");
    put(d, [2, 1, 0], "minecraft:sugar_cane"); // fine
    put(d, [3, 0, 0], "minecraft:sand");
    put(d, [3, 1, 0], "minecraft:sugar_cane"); // fine
    put(d, [4, 0, 0], "minecraft:stone");
    put(d, [4, 1, 0], "minecraft:sugar_cane"); // warns
    expect(of(d, "soil").map((i) => i.pos)).toEqual([
      [0, 1, 0],
      [4, 1, 0],
    ]);
  });

  test("y=0 counts as soil, and air below is an unsupported error rather than a soil warning", () => {
    const d = mk([3, 3, 3]);
    put(d, [0, 0, 0], "minecraft:oak_sapling");
    put(d, [2, 1, 2], "minecraft:oak_sapling");
    expect(of(d, "soil")).toHaveLength(0);
    expect(of(d, "unsupported").map((i) => i.pos)).toEqual([[2, 1, 2]]);
  });

  test("only the lower half of a tall plant is checked", () => {
    const d = mk([3, 4, 3]);
    put(d, [1, 0, 1], "minecraft:grass_block");
    put(d, [1, 1, 1], "minecraft:tall_grass[half=lower]");
    put(d, [1, 2, 1], "minecraft:tall_grass[half=upper]");
    expect(lint(d, reg)).toEqual({ errors: 0, warnings: 0, issues: [] });
  });
});

describe("lint: loose_fluid", () => {
  test("a source in open air is an error", () => {
    const d = mk([3, 3, 3]);
    put(d, [1, 1, 1], "minecraft:water");
    const issues = of(d, "loose_fluid");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "error", pos: [1, 1, 1] });
  });

  test("a walled-in source is fine, and so is flowing water", () => {
    const d = mk([3, 2, 3]);
    for (let x = 0; x < 3; x++) {
      for (let z = 0; z < 3; z++) {
        put(d, [x, 0, z], "minecraft:stone");
        if (x !== 1 || z !== 1) put(d, [x, 1, z], "minecraft:stone");
      }
    }
    put(d, [1, 1, 1], "minecraft:water");
    expect(of(d, "loose_fluid")).toHaveLength(0);
    put(d, [1, 1, 1], "minecraft:water[level=3]");
    put(d, [0, 1, 0], "minecraft:air");
    expect(of(d, "loose_fluid")).toHaveLength(0);
  });

  test("air below is a leak, but y=0 is sealed by the ground", () => {
    const d = mk([3, 3, 3]);
    put(d, [1, 1, 1], "minecraft:lava");
    put(d, [1, 0, 1], "minecraft:stone");
    for (const [x, z] of [
      [0, 1],
      [2, 1],
      [1, 0],
      [1, 2],
    ] as const) {
      put(d, [x, 1, z], "minecraft:stone");
    }
    expect(of(d, "loose_fluid")).toHaveLength(0);
    put(d, [1, 0, 1], "minecraft:air");
    expect(of(d, "loose_fluid")).toHaveLength(1);
  });
});

describe("lint: detached", () => {
  test("a floating piece is reported once at its min corner with count and bbox", () => {
    const d = mk([8, 8, 8]);
    floor(d);
    put(d, [4, 5, 5], "minecraft:stone");
    put(d, [5, 6, 5], "minecraft:stone"); // diagonal neighbour: same component
    put(d, [5, 6, 6], "minecraft:stone");
    const issues = of(d, "detached");
    expect(issues).toHaveLength(1);
    expect(issues[0]?.pos).toEqual([4, 5, 5]);
    expect(issues[0]?.message).toContain("3 blocks");
    expect(issues[0]?.message).toContain("4,5,5..5,6,6");
  });

  test("a diagonal staircase (hip-roof style) is connected, not detached", () => {
    const d = mk([8, 8, 3]);
    floor(d);
    for (let i = 1; i < 6; i++) put(d, [i, i, 1], "minecraft:stone"); // only edge-touching along x+y
    expect(of(d, "detached")).toHaveLength(0);
    const c = mk([6, 6, 6]);
    for (let i = 0; i < 6; i++) put(c, [i, i, i], "minecraft:stone"); // corner-touching only
    expect(of(c, "detached")).toHaveLength(0);
  });

  test("the largest component is the main structure, whichever comes first", () => {
    const d = mk([6, 3, 6]);
    put(d, [0, 0, 0], "minecraft:stone");
    for (let x = 3; x < 6; x++) put(d, [x, 0, 5], "minecraft:stone");
    const issues = of(d, "detached");
    expect(issues.map((i) => i.pos)).toEqual([[0, 0, 0]]);
    expect(issues[0]?.message).toContain("1 block ");
  });

  test("a one-cell gap splits the structure", () => {
    const d = mk([5, 1, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [1, 0, 0], "minecraft:stone");
    put(d, [3, 0, 0], "minecraft:stone");
    expect(of(d, "detached").map((i) => i.pos)).toEqual([[3, 0, 0]]);
  });

  test("empty and single-component drafts report nothing", () => {
    expect(lint(mk([4, 4, 4]), reg)).toEqual({ errors: 0, warnings: 0, issues: [] });
    const d = mk([2, 2, 2]);
    put(d, [0, 0, 0], "minecraft:stone");
    expect(of(d, "detached")).toHaveLength(0);
  });
});

describe("lint: report", () => {
  test("issues are capped at 100 while totals stay exact, errors before warnings", () => {
    const d = mk([22, 2, 22]);
    // 121 isolated stones -> 120 detached errors; one stone-grown sapling -> 1 warning.
    for (let x = 0; x < 22; x += 2) for (let z = 0; z < 22; z += 2) put(d, [x, 0, z], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:oak_sapling");
    const r = lint(d, reg);
    expect(r.errors).toBe(120);
    expect(r.warnings).toBe(1);
    expect(r.issues).toHaveLength(100);
    expect(r.issues.every((i) => i.severity === "error")).toBe(true);
  });

  test("warnings follow errors when under the cap", () => {
    const d = mk([3, 3, 3]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:oak_sapling");
    put(d, [2, 2, 2], "minecraft:stone");
    const r = lint(d, reg);
    expect(r.issues.map((i) => i.severity)).toEqual(["error", "warning"]);
    expect({ errors: r.errors, warnings: r.warnings }).toEqual({ errors: 1, warnings: 1 });
  });

  test("a full 64x64x64 draft lints quickly", () => {
    const d = mk([64, 64, 64]);
    for (let y = 0; y < 64; y++) {
      for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) put(d, [x, y, z], "minecraft:stone");
    }
    const t0 = performance.now();
    const r = lint(d, reg);
    const ms = performance.now() - t0;
    expect(r).toEqual({ errors: 0, warnings: 0, issues: [] });
    expect(ms).toBeLessThan(2000);
  });
});

/** A 5x4x5 stone hut: floor, 3-high walls, roof; returns it with no openings. */
function hut(): Draft {
  const d = mk([5, 5, 5]);
  for (let x = 0; x < 5; x++) {
    for (let z = 0; z < 5; z++) {
      put(d, [x, 0, z], "minecraft:stone");
      put(d, [x, 4, z], "minecraft:stone");
      if (x === 0 || x === 4 || z === 0 || z === 4) for (let y = 1; y < 4; y++) put(d, [x, y, z], "minecraft:stone");
    }
  }
  return d;
}

describe("lint: no_entrance", () => {
  test("a sealed room is an error", () => {
    const issues = of(hut(), "no_entrance");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "error", pos: [1, 1, 1] });
  });

  test("a door in an outer wall is a way in", () => {
    const d = hut();
    put(d, [2, 1, 0], "minecraft:oak_door[facing=south,half=lower,hinge=left,open=false,powered=false]");
    put(d, [2, 2, 0], "minecraft:oak_door[facing=south,half=upper,hinge=left,open=false,powered=false]");
    expect(of(d, "no_entrance")).toHaveLength(0);
  });

  test("an open doorway is a way in", () => {
    const d = hut();
    put(d, [2, 1, 4], "minecraft:air");
    put(d, [2, 2, 4], "minecraft:air");
    expect(of(d, "no_entrance")).toHaveLength(0);
  });

  test("a one-cell void (a flue) is not a room", () => {
    const d = mk([3, 4, 3]);
    for (let x = 0; x < 3; x++) for (let z = 0; z < 3; z++) for (let y = 0; y < 4; y++) put(d, [x, y, z], "minecraft:stone");
    put(d, [1, 1, 1], "minecraft:air");
    put(d, [1, 2, 1], "minecraft:air");
    expect(of(d, "no_entrance")).toHaveLength(0);
  });
});

describe("lint: blocked_door", () => {
  test("a block right in front of a door is a warning; a clear door is not", () => {
    const d = hut();
    put(d, [2, 1, 0], "minecraft:oak_door[facing=south,half=lower,hinge=left,open=false,powered=false]");
    put(d, [2, 2, 0], "minecraft:oak_door[facing=south,half=upper,hinge=left,open=false,powered=false]");
    expect(of(d, "blocked_door")).toHaveLength(0);
    put(d, [2, 1, 1], "minecraft:stone");
    const issues = of(d, "blocked_door");
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: "warning", pos: [2, 1, 0] });
  });
});
