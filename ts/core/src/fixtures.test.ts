import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  applyOps,
  autoShape,
  createDraft,
  formatState,
  getBlock,
  gridHash,
  lint,
  loadRegistry,
  parseOp,
  slice,
  type Draft,
  type Op,
  type Vec3,
} from "./index.js";

const reg = loadRegistry();
const DIR = fileURLToPath(new URL("../../../spec/fixtures/", import.meta.url));

interface Fixture {
  readonly size: Vec3;
  readonly palette: Record<string, string>;
  readonly ops: readonly unknown[];
}

function must<T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }, what: string): T {
  if (!r.ok) throw new Error(`${what}: ${r.error.message}`);
  return r.value;
}

function parseOps(raw: readonly unknown[]): Op[] {
  return raw.map((o, i) => must(parseOp(o), `op #${i}`));
}

function slices(d: Draft): string {
  return Array.from({ length: d.size[1] }, (_, y) => must(slice(d, "y", y, reg), `slice y=${y}`)).join("\n");
}

function build(name: string): Draft {
  const fx = JSON.parse(readFileSync(`${DIR}${name}.ops.json`, "utf8")) as Fixture;
  const d = must(createDraft("fixture", name, fx.size, fx.palette, reg), "createDraft");
  const { results } = applyOps(d, parseOps(fx.ops), reg);
  results.forEach((r, i) => {
    if (!r.ok) throw new Error(`${name} op #${i}: ${r.error.code}: ${r.error.message}`);
  });
  autoShape(d, reg);
  return d;
}

function pin(d: Draft, p: Vec3): string {
  return formatState(getBlock(d, p), reg);
}

const PINS: Record<string, readonly (readonly [Vec3, string])[]> = {
  "small-cabin": [
    [[4, 1, 8], "minecraft:spruce_door[facing=north,half=lower,hinge=left,open=false,powered=false]"],
    [[4, 2, 8], "minecraft:spruce_door[facing=north,half=upper,hinge=left,open=false,powered=false]"],
    [[0, 3, 0], "minecraft:spruce_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]"],
    [[0, 3, 8], "minecraft:spruce_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]"],
    [[4, 7, 4], "minecraft:spruce_slab[type=bottom,waterlogged=false]"],
    [[0, 3, 1], "minecraft:spruce_planks"],
    [[1, 2, 8], "minecraft:glass_pane[east=true,north=false,south=false,waterlogged=false,west=true]"],
    [[0, 2, 8], "minecraft:spruce_log[axis=y]"],
  ],
  "wall-and-door": [
    [[3, 0, 0], "minecraft:oak_door[facing=north,half=lower,hinge=left,open=false,powered=false]"],
    [[3, 1, 0], "minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]"],
    [[2, 0, 0], "minecraft:stone_bricks"],
    [[4, 0, 0], "minecraft:stone_bricks"],
  ],
};

const names = readdirSync(DIR)
  .filter((f) => f.endsWith(".ops.json"))
  .map((f) => f.replace(/\.ops\.json$/, ""));

describe.each(names)("fixture %s", (name) => {
  test("applies, lints clean and matches its pinned cells and hash", () => {
    const d = build(name);

    const report = lint(d, reg);
    expect(report.errors, JSON.stringify(report.issues, null, 1)).toBe(0);

    const pins = PINS[name];
    expect(pins, `no pinned cells for ${name}`).toBeDefined();
    for (const [p, want] of pins ?? []) expect(pin(d, p), `cell ${p.join(",")}`).toBe(want);

    const want = readFileSync(`${DIR}${name}.hash`, "utf8").trim();
    const got = gridHash(d, reg);
    expect(got, `hash mismatch for ${name}; slices:\n${slices(d)}`).toBe(want);
  });
});

describe("hip roof", () => {
  test("corner stairs become outer_left/outer_right and lint is clean", () => {
    const d = must(createDraft("hip", "hip", [7, 5, 7], { wall: "spruce_planks", roof: "spruce_stairs" }, reg), "createDraft");
    const ops = parseOps([
      { op: "fill", from: [0, 0, 0], to: [6, 0, 6], block: "@wall", mode: "walls" },
      {
        op: "roof",
        region: { from: [0, 1, 0], to: [6, 4, 6] },
        style: "hip",
        stairs: "@roof",
        slab: "minecraft:spruce_slab[type=bottom]",
      },
    ]);
    for (const r of applyOps(d, ops, reg).results) expect(r.ok).toBe(true);
    autoShape(d, reg);

    expect(pin(d, [0, 1, 0])).toMatch(/shape=outer_(left|right)/);
    expect(pin(d, [6, 1, 6])).toMatch(/shape=outer_(left|right)/);
    // a roof on a doorless one-high ring: only the roof's own lint matters here
    const errors = lint(d, reg).issues.filter((i) => i.severity === "error" && i.rule !== "no_entrance");
    expect(errors, JSON.stringify(errors)).toHaveLength(0);
  });
});
