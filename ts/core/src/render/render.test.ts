import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { applyOps } from "../apply.js";
import { autoShape } from "../autoshape.js";
import { createDraft, setBlock, type Draft } from "../draft.js";
import { parseOp, type Op } from "../ops/inputs.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { Result, Vec3 } from "../types.js";
import { render, type RenderResult } from "./index.js";
import { loadPalette, type Rgb } from "./palette.js";
import { makeProjection, type View } from "./project.js";
import { shade } from "./raster.js";

const reg = loadRegistry();
const palette = loadPalette();
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const FIXTURES = `${ROOT}spec/fixtures/`;
const CACHE = `${ROOT}.cache/renders/`;

function must<T>(r: Result<T>, what: string): T {
  if (!r.ok) throw new Error(`${what}: ${r.error.code}: ${r.error.message}`);
  return r.value;
}
function draft(size: Vec3): Draft {
  return must(createDraft("d1", "test", size, {}, reg), "createDraft");
}
function put(d: Draft, p: Vec3, text: string): void {
  setBlock(d, p, must(parseState(text, reg), text));
}
function decode(r: RenderResult): Uint8Array {
  return PNG.sync.read(Buffer.from(r.png)).data;
}
/** The box a view is framed on: a cutaway drops the storeys it hides. */
const framed = (d: Draft, cutY?: number): Vec3 => [d.size[0], cutY === undefined ? d.size[1] : cutY + 1, d.size[2]];
const BARE = { grid: false, labels: false } as const;
function image(d: Draft, view: View, extra: { cutY?: number; layerY?: number } = {}): { px: (p: readonly [number, number]) => Rgb; u: number } {
  const r = must(render(d, reg, { view, ...BARE, ...extra }), "render");
  const data = decode(r);
  const proj = must(makeProjection(view, framed(d, extra.cutY), 768), "projection");
  return {
    u: proj.u,
    px: ([x, y]): Rgb => {
      const i = (y * r.width + x) * 4;
      return [data[i] as number, data[i + 1] as number, data[i + 2] as number];
    },
  };
}
/** Pixel for a world point under `view`. */
function at(d: Draft, view: View, x: number, y: number, z: number, extra: { cutY?: number; layerY?: number } = {}): Rgb {
  const proj = must(makeProjection(view, framed(d, extra.cutY), 768), "projection");
  return image(d, view, extra).px(proj.project(x, y, z));
}
const stone = palette.get("minecraft:stone");
const gold = palette.get("minecraft:gold_block");
const glass = palette.get("minecraft:glass");
if (!stone || !gold || !glass) throw new Error("palette lacks stone, gold_block or glass");

describe("render pixel probes", () => {
  it("1x1x1 stone iso_se: top, south and east faces", () => {
    const d = draft([1, 1, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    expect(at(d, "iso_se", 0.5, 1, 0.5)).toEqual(stone.top);
    expect(at(d, "iso_se", 0.5, 0.5, 1)).toEqual(shade(stone.side, 0.8));
    expect(at(d, "iso_se", 1, 0.5, 0.5)).toEqual(shade(stone.side, 0.65));
  });

  it("layer view draws only that y with its top faces", () => {
    const d = draft([1, 2, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:gold_block");
    expect(at(d, "layer", 0.5, 0, 0.5, { layerY: 0 })).toEqual(stone.top);
    expect(at(d, "layer", 0.5, 0, 0.5, { layerY: 1 })).toEqual(gold.top);
  });

  it("cutaway hides cells above cutY", () => {
    const d = draft([1, 2, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:gold_block");
    expect(at(d, "cutaway", 0.5, 1, 0.5, { cutY: 0 })).toEqual(stone.top);
    expect(at(d, "cutaway", 0.5, 2, 0.5, { cutY: 1 })).toEqual(gold.top);
  });

  it("glass over stone in top view is the rounded blend", () => {
    const d = draft([1, 2, 1]);
    put(d, [0, 0, 0], "minecraft:stone");
    put(d, [0, 1, 0], "minecraft:glass");
    const a = glass.alpha ?? 1;
    const want = stone.top.map((c, k) => Math.round(c + ((glass.top[k] as number) - c) * a));
    expect(at(d, "top", 0.5, 0, 0.5)).toEqual(want);
  });

  it.each([
    ["iso_nw", [0, 0, 0], [1, 0, 1], 0.75, 0.25],
    ["iso_se", [1, 0, 1], [0, 0, 0], 1.75, 1.25],
  ] as const)("%s painter order: the nearer block wins the overlap", (view, nearAt, farAt, px, pz) => {
    const d = draft([2, 1, 2]);
    put(d, nearAt, "minecraft:stone");
    put(d, farAt, "minecraft:gold_block");
    expect(at(d, view, px, 1, pz)).toEqual(stone.top);
  });
});

describe("render options", () => {
  const d = draft([5, 5, 5]);
  put(d, [0, 0, 0], "minecraft:stone");
  const code = (r: Result<RenderResult>): string => (r.ok ? "ok" : r.error.code);

  it("validates size, y levels and the view", () => {
    expect(code(render(d, reg, { view: "iso_se", size: 100 }))).toBe("bad_params");
    expect(code(render(d, reg, { view: "iso_se", size: 300.5 }))).toBe("bad_params");
    expect(code(render(d, reg, { view: "cutaway" }))).toBe("bad_params");
    expect(code(render(d, reg, { view: "layer" }))).toBe("bad_params");
    expect(code(render(d, reg, { view: "cutaway", cutY: 5 }))).toBe("out_of_bounds");
    expect(code(render(d, reg, { view: "layer", layerY: -1 }))).toBe("out_of_bounds");
    expect(code(render(d, reg, { view: "nope" as View }))).toBe("bad_params");
    expect(code(render(d, reg, { view: "cutaway", cutY: 4 }))).toBe("ok");
  });

  it("size is the longest edge (768 by default) and the other edge is cropped to the build", () => {
    const long = draft([40, 5, 5]);
    const r = must(render(long, reg, { view: "front" }), "render");
    expect(r.width).toBeGreaterThan(700);
    expect(r.width).toBeLessThanOrEqual(768);
    expect(r.height).toBeLessThan(200);
    const png = PNG.sync.read(Buffer.from(r.png));
    expect([png.width, png.height]).toEqual([r.width, r.height]);
    expect(must(render(long, reg, { view: "front", size: 256 }), "render").width).toBeLessThanOrEqual(256);
  });

  it("elevations draw blocks further back darker", () => {
    const deep = draft([2, 1, 16]);
    put(deep, [0, 0, 15], "minecraft:stone"); // south: nearest in the front view
    put(deep, [1, 0, 0], "minecraft:stone");
    const near = at(deep, "front", 0.5, 0.5, 16);
    const far = at(deep, "front", 1.5, 0.5, 1);
    expect(near).toEqual(shade(stone.side, 0.8));
    expect(far[0]).toBeLessThan(near[0] * 0.8);
  });

  it("marks are drawn even when a block hides them", () => {
    const bare = must(render(d, reg, { view: "top", ...BARE }), "bare").png;
    const marked = decode(must(render(d, reg, { view: "top", ...BARE, marks: [{ pos: [0, 0, 0], label: "1" }] }), "marked"));
    expect(Buffer.compare(Buffer.from(decode({ png: bare } as RenderResult)), Buffer.from(marked))).not.toBe(0);
    let yellow = 0;
    for (let i = 0; i < marked.length; i += 4) if (marked[i] === 255 && marked[i + 1] === 214 && marked[i + 2] === 0) yellow++;
    expect(yellow).toBeGreaterThan(50);
  });

  it("grid and labels draw only in the margin or under the build", () => {
    const bare = decode(must(render(d, reg, { view: "iso_se", ...BARE }), "bare"));
    const full = decode(must(render(d, reg, { view: "iso_se" }), "full"));
    expect(Buffer.compare(Buffer.from(bare), Buffer.from(full))).not.toBe(0);
    // the one stone block is on top of the grid: its centre pixel is unchanged
    const proj = must(makeProjection("iso_se", d.size, 768), "projection");
    const [sx, sy] = proj.project(0.5, 1, 0.5);
    const i = (sy * proj.width + sx) * 4;
    expect(Array.from(full.slice(i, i + 3))).toEqual(Array.from(stone.top));
  });

  it("renders identical bytes twice", () => {
    const a = must(render(d, reg, { view: "iso_ne" }), "a").png;
    const b = must(render(d, reg, { view: "iso_ne" }), "b").png;
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0);
  });
});

describe("render performance", () => {
  function solid(block: string): Draft {
    const big = draft([64, 64, 64]);
    const s = must(parseState(block, reg), block);
    for (let y = 0; y < 64; y++) for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) setBlock(big, [x, y, z], s);
    return big;
  }
  it("64^3 stone iso_se at 768 under 2 s", () => {
    const big = solid("minecraft:stone");
    const t = performance.now();
    must(render(big, reg, { view: "iso_se" }), "render");
    const ms = performance.now() - t;
    console.log(`64^3 stone iso_se: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(2000);
  }, 30_000);
  it("64^3 oak_leaves iso_se at 768 under 4 s", () => {
    const big = solid("minecraft:oak_leaves[persistent=true]");
    const t = performance.now();
    must(render(big, reg, { view: "iso_se" }), "render");
    const ms = performance.now() - t;
    console.log(`64^3 oak_leaves iso_se: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(4000);
  }, 30_000);
  it("64^3 iso at size 256 is too_large", () => {
    const r = render(draft([64, 64, 64]), reg, { view: "iso_se", size: 256 });
    expect(r.ok ? "ok" : r.error.code).toBe("too_large");
  });
});

describe("fixture goldens", () => {
  interface Fixture {
    readonly size: Vec3;
    readonly palette: Record<string, string>;
    readonly ops: readonly unknown[];
  }
  function build(name: string): Draft {
    const fx = JSON.parse(readFileSync(`${FIXTURES}${name}.ops.json`, "utf8")) as Fixture;
    const d = must(createDraft("fixture", name, fx.size, fx.palette, reg), "createDraft");
    const ops: Op[] = fx.ops.map((o, i) => must(parseOp(o), `op #${i}`));
    applyOps(d, ops, reg).results.forEach((r, i) => {
      if (!r.ok) throw new Error(`${name} op #${i}: ${r.error.code}: ${r.error.message}`);
    });
    autoShape(d, reg);
    return d;
  }
  const VIEWS = [
    { view: "iso_ne" },
    { view: "iso_nw" },
    { view: "iso_se" },
    { view: "iso_sw" },
    { view: "top" },
    { view: "front" },
    { view: "side" },
    { view: "back" },
    { view: "side_west" },
    { view: "cutaway", cutY: 2 },
    { view: "layer", layerY: 1 },
  ] as const;

  it.each(["wall-and-door", "small-cabin"])("%s: every view matches its golden", (name) => {
    const d = build(name);
    mkdirSync(CACHE, { recursive: true });
    const got: Record<string, string> = {};
    for (const opts of VIEWS) {
      const r = must(render(d, reg, opts), `${name} ${opts.view}`);
      writeFileSync(`${CACHE}${name}-${opts.view}.png`, r.png);
      got[opts.view] = createHash("sha1").update(`${r.width},${r.height}\n`).update(decode(r)).digest("hex");
    }
    const file = `${FIXTURES}${name}.renders.json`;
    if (process.env["VIBE_WRITE_FIXTURES"] === "1") writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
    expect(existsSync(file), `${file} missing; run once with VIBE_WRITE_FIXTURES=1`).toBe(true);
    expect(got).toEqual(JSON.parse(readFileSync(file, "utf8")));
  });
});
