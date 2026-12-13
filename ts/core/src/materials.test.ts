import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { applyOps } from "./apply.js";
import { autoShape } from "./autoshape.js";
import { createDraft, setBlock, type Draft } from "./draft.js";
import { materials, materialsMarkdown } from "./materials.js";
import { parseOp } from "./ops/inputs.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

const reg = loadRegistry();
const SPEC = fileURLToPath(new URL("../../../spec/fixtures/", import.meta.url));

/** Builds a draft with the given states (canonicalised by parseState) placed along x. */
function draftOf(...states: string[]): Draft {
  const r = createDraft("m", "m", [Math.max(states.length, 1), 1, 1], {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  states.forEach((text, x) => {
    const s = parseState(text, reg);
    if (!s.ok) throw new Error(`${text}: ${s.error.message}`);
    setBlock(r.value, [x, 0, 0], s.value);
  });
  return r.value;
}

function count(item: string, ...states: string[]): number | undefined {
  return materials(draftOf(...states), reg).items.find((i) => i.item === item)?.count;
}

describe("materials counting rules", () => {
  test("two-part blocks count once", () => {
    expect(count("minecraft:oak_door", "oak_door[half=lower]", "oak_door[half=upper]")).toBe(1);
    expect(count("minecraft:white_bed", "white_bed[part=foot]", "white_bed[part=head]")).toBe(1);
    expect(count("minecraft:tall_grass", "tall_grass[half=lower]", "tall_grass[half=upper]")).toBe(1);
  });

  test("double slab counts 2, other slabs 1", () => {
    expect(count("minecraft:oak_slab", "oak_slab[type=double]")).toBe(2);
    expect(count("minecraft:oak_slab", "oak_slab[type=top]", "oak_slab[type=bottom]")).toBe(2);
  });

  test("top and bottom stairs both count", () => {
    expect(count("minecraft:oak_stairs", "oak_stairs[half=top]", "oak_stairs[half=bottom]")).toBe(2);
  });

  test.each([
    ["candle[candles=3]", "minecraft:candle", 3],
    ["sea_pickle[pickles=4]", "minecraft:sea_pickle", 4],
    ["turtle_egg[eggs=2]", "minecraft:turtle_egg", 2],
    ["snow[layers=5]", "minecraft:snow", 5],
    ["pink_petals[flower_amount=3]", "minecraft:pink_petals", 3],
    ["leaf_litter[segment_amount=2]", "minecraft:leaf_litter", 2],
  ])("%s counts by property", (state, item, n) => {
    expect(count(item, state)).toBe(n);
  });

  test("water counts 1 at level=0 and 0 when flowing; waterlogging is ignored", () => {
    expect(count("minecraft:water_bucket", "water[level=0]", "water[level=3]", "water[level=8]")).toBe(1);
    expect(count("minecraft:oak_slab", "oak_slab[waterlogged=true]")).toBe(1);
    expect(materials(draftOf("water[level=3]"), reg).items).toEqual([]);
  });

  test("piston_head and cave_air are skipped", () => {
    const m = materials(draftOf("piston_head", "cave_air", "air", "stone"), reg);
    expect(m).toEqual({ items: [{ item: "minecraft:stone", count: 1 }], unobtainable: [] });
  });

  test("a block with no item is unobtainable", () => {
    const m = materials(draftOf("fire", "fire", "stone"), reg);
    expect(m.unobtainable).toEqual([{ block: "minecraft:fire", count: 2 }]);
    expect(m.items).toEqual([{ item: "minecraft:stone", count: 1 }]);
  });

  test("sorted by count desc then id", () => {
    const m = materials(draftOf("stone", "dirt", "dirt", "andesite"), reg);
    expect(m.items.map((i) => i.item)).toEqual(["minecraft:dirt", "minecraft:andesite", "minecraft:stone"]);
  });
});

describe("materialsMarkdown", () => {
  test("renders heading, table, unobtainable and total", () => {
    const md = materialsMarkdown(
      { items: [{ item: "minecraft:stone", count: 3 }], unobtainable: [{ block: "minecraft:fire", count: 2 }] },
      "cabin",
    );
    expect(md).toContain("# Materials: cabin");
    expect(md).toContain("| Item | Count |");
    expect(md).toContain("| stone | 3 |");
    expect(md).toContain("fire x2");
    expect(md).toContain("Total: 3 items");
    expect(md).not.toContain("minecraft:");
  });
});

interface Fixture {
  readonly size: Vec3;
  readonly palette: Record<string, string>;
  readonly ops: readonly unknown[];
}

function build(name: string): Draft {
  const fx = JSON.parse(readFileSync(`${SPEC}${name}.ops.json`, "utf8")) as Fixture;
  const d = createDraft("fixture", name, fx.size, fx.palette, reg);
  if (!d.ok) throw new Error(d.error.message);
  const ops = fx.ops.map((o) => {
    const p = parseOp(o);
    if (!p.ok) throw new Error(p.error.message);
    return p.value;
  });
  for (const r of applyOps(d.value, ops, reg).results) if (!r.ok) throw new Error(r.error.message);
  autoShape(d.value, reg);
  return d.value;
}

describe("shared materials fixture", () => {
  const pinned = JSON.parse(readFileSync(`${SPEC}materials.json`, "utf8")) as Record<string, Record<string, number>>;
  test.each(["wall-and-door", "small-cabin"])("%s matches spec/fixtures/materials.json", (name) => {
    const m = materials(build(name), reg);
    expect(m.unobtainable).toEqual([]);
    expect(Object.fromEntries(m.items.map((i) => [i.item, i.count]))).toEqual(pinned[name]);
  });
});
