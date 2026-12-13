import { describe, expect, it } from "vitest";
import { createDraft, setBlock, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { Vec3 } from "../types.js";
import { loadPalette, type Palette } from "./palette.js";
import { makeProjection, type View } from "./project.js";
import { buildScene, loadShapes, shapeBoxes, type ScenePrim } from "./scene.js";

const reg = loadRegistry();
const palette = loadPalette();
const shapes = loadShapes();

function draft(size: Vec3): Draft {
  const r = createDraft("d1", "test", size, {}, reg);
  if (!r.ok) throw new Error("draft");
  return r.value;
}
function put(d: Draft, p: Vec3, text: string): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(text);
  setBlock(d, p, s.value);
}
function scene(
  d: Draft,
  view: View = "iso_se",
  opts: { cutY?: number; layerY?: number } = {},
  pal: Palette = palette,
): ScenePrim[] {
  const p = makeProjection(view, d.size, 768);
  if (!p.ok) throw new Error("projection");
  return buildScene(d, reg, p.value, opts, pal, shapes);
}

describe("shapeBoxes", () => {
  it("rotates east-facing bottom stairs", () => {
    const b = shapeBoxes("minecraft:oak_stairs[facing=east,half=bottom,shape=straight]", reg, shapes);
    if (!Array.isArray(b)) throw new Error("expected boxes");
    expect(b[1]).toEqual([8, 8, 0, 16, 16, 16]);
  });
  it("fence with one arm is post plus two bars", () => {
    const b = shapeBoxes("minecraft:oak_fence[north=true,south=false,east=false,west=false]", reg, shapes);
    expect(Array.isArray(b) && b.length).toBe(3);
  });
  it("defaults to cube and cross as declared", () => {
    expect(shapeBoxes("minecraft:stone", reg, shapes)).toBe("cube");
    expect(shapeBoxes("minecraft:short_grass", reg, shapes)).toBe("cross");
  });
});

describe("buildScene", () => {
  it("culls the shared face of stacked stones", () => {
    const d = draft([1, 2, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:stone");
    expect(scene(d)).toHaveLength(5); // 3 + 3 visible faces, minus the lower top
  });
  it("shows the top of a layer block despite the block above", () => {
    const d = draft([1, 2, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:stone");
    expect(scene(d, "layer", { layerY: 0 })).toHaveLength(1);
    expect(scene(d, "iso_se", { cutY: 0 })).toHaveLength(3);
  });
  it("culls between same-id glass but not different glass", () => {
    const d = draft([2, 1, 1]);
    put(d, [0, 0, 0], "minecraft:glass");
    put(d, [1, 0, 0], "minecraft:glass");
    const same = scene(d).length;
    put(d, [1, 0, 0], "minecraft:white_stained_glass");
    expect(scene(d).length).toBe(same + 1);
  });
  it("uses magenta for a block missing from the palette", () => {
    const d = draft([1, 1, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    const pal = new Map(palette);
    pal.delete("minecraft:stone");
    for (const p of scene(d, "iso_se", {}, pal)) {
      expect(p.kind === "poly" && p.color).toEqual([255, 0, 255]);
    }
  });
  it("draws nothing for air-like and invisible blocks", () => {
    const d = draft([2, 1, 1]);
    put(d, [0, 0, 0], "minecraft:cave_air");
    put(d, [1, 0, 0], "minecraft:barrier");
    expect(scene(d)).toHaveLength(0);
  });
  it("shades faces 1.0 / 0.8 / 0.65", () => {
    const d = draft([1, 1, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    const e = palette.get("minecraft:stone");
    if (!e) throw new Error("stone palette entry");
    const k = (f: number): number[] => e.side.map((c) => Math.round(c * f));
    const colors = scene(d).map((p) => (p.kind === "poly" ? p.color : undefined));
    expect(colors).toEqual([e.top, k(0.8), k(0.65)]);
  });
  it("draws a cross as two quads, or two lines from above", () => {
    const d = draft([1, 1, 1]);
    put(d, [0, 0, 0], "minecraft:short_grass");
    expect(scene(d).map((p) => p.kind)).toEqual(["poly", "poly"]);
    expect(scene(d, "top").map((p) => p.kind)).toEqual(["line", "line"]);
  });
  it("is deterministic and orders far to near", () => {
    const d = draft([2, 1, 2]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [1, 0, 1], "minecraft:dirt");
    expect(scene(d)).toEqual(scene(d));
    const first = scene(d)[0];
    expect(first?.kind === "poly" && first.color).toEqual(palette.get("minecraft:stone")?.top);
  });
  it("builds 64^3 solid drafts within budget", () => {
    for (const [id, ms] of [["minecraft:stone", 1500], ["minecraft:oak_leaves[persistent=true]", 3000]] as const) {
      const d = draft([64, 64, 64]);
      const s = parseState(id, reg);
      if (!s.ok) throw new Error(id);
      for (let y = 0; y < 64; y++) for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) setBlock(d, [x, y, z], s.value);
      const t = performance.now();
      const prims = scene(d);
      const took = performance.now() - t;
      console.log(`perf ${id}: ${prims.length} prims in ${took.toFixed(0)} ms`);
      expect(prims.length).toBeGreaterThan(0);
      expect(took).toBeLessThan(ms);
    }
  });
});
