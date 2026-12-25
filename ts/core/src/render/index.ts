import type { Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { fail, ok, type Result } from "../types.js";
import { loadPalette } from "./palette.js";
import { makeProjection, type Mark, type Projection, type RenderOptions, type View } from "./project.js";
import {
  createRaster,
  drawLine,
  drawText,
  GLYPH_H,
  GLYPH_W,
  encodePng,
  fillPolygon,
  shade,
  type Raster,
  type Rgb,
} from "./raster.js";
import { buildScene } from "./scene.js";

export type { Mark, RenderOptions, View } from "./project.js";

export interface RenderResult {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly view: View;
}

const VIEWS: readonly View[] = ["iso_ne", "iso_nw", "iso_se", "iso_sw", "top", "front", "back", "side", "side_west", "cutaway", "layer"];
const DEFAULT_SIZE = 768;
const MIN_SIZE = 256;
const MAX_SIZE = 1536;
const BACKGROUND: Rgb = [0x1e, 0x1e, 0x1e];
const GRID_COLOR: Rgb = [255, 255, 255];
const GRID_ALPHA = 0.12;
const LABEL_COLOR: Rgb = [170, 170, 170];
const EDGE_SHADE = 0.55;
const MARK_COLOR: Rgb = [255, 214, 0];

type V3 = readonly [number, number, number];
type Pt = readonly [number, number];

function checkY(name: "cutY" | "layerY", v: number | undefined, height: number, view: View): Result<number> {
  if (v === undefined) return fail("bad_params", `view "${view}" needs ${name} (a y level, 0..${height - 1}).`);
  if (!Number.isInteger(v)) return fail("bad_params", `${name} must be an integer, got ${v}.`);
  if (v < 0 || v >= height) return fail("out_of_bounds", `${name}=${v} is outside the draft (y is 0..${height - 1}).`);
  return ok(v);
}

function drawGrid(r: Raster, proj: Projection, [W, , L]: V3): void {
  const line = (a: V3, b: V3): void => {
    const [x0, y0] = proj.project(...a);
    const [x1, y1] = proj.project(...b);
    drawLine(r, x0, y0, x1, y1, GRID_COLOR, GRID_ALPHA);
  };
  if (proj.view === "front" || proj.view === "back") return line([0, 0, 0], [W, 0, 0]);
  if (proj.view === "side" || proj.view === "side_west") return line([W, 0, 0], [W, 0, L]);
  for (let z = 0; z <= L; z++) line([0, 0, z], [W, 0, z]);
  for (let x = 0; x <= W; x++) line([x, 0, 0], [x, 0, L]);
}

type Rect = readonly [left: number, top: number, right: number, bottom: number];

/**
 * Draw `text` centred beside the world point `p`, pushed out along world direction `n` (and kept in the image).
 * Skips the label when it would overlap one already in `taken` (compass letters are drawn first, so they win).
 */
function drawBeside(r: Raster, proj: Projection, p: V3, n: V3, text: string, scale: number, taken: Rect[]): void {
  const [sx, sy] = proj.project(...p);
  const [tx, ty] = proj.project(p[0] + n[0], p[1] + n[1], p[2] + n[2]);
  const len = Math.hypot(tx - sx, ty - sy);
  if (len === 0) return; // direction lies along the view axis
  const [dx, dy] = [(tx - sx) / len, (ty - sy) / len];
  const w = text.length * (GLYPH_W + 1) * scale - scale;
  const h = GLYPH_H * scale;
  const off = (w / 2) * Math.abs(dx) + (h / 2) * Math.abs(dy) + 2;
  const left = Math.round(sx + dx * off - w / 2);
  const top = Math.round(sy + dy * off - h / 2);
  const x = Math.min(Math.max(left, 0), r.width - w);
  const y = Math.min(Math.max(top, 0), r.height - h);
  const gap = 2 * scale;
  const rect: Rect = [x - gap, y - gap, x + w + gap, y + h + gap];
  if (taken.some((t) => rect[0] < t[2] && t[0] < rect[2] && rect[1] < t[3] && t[1] < rect[3])) return;
  taken.push(rect);
  drawText(r, x, y, text, LABEL_COLOR, scale);
}

function drawLabels(r: Raster, proj: Projection, [W, H, L]: V3, size: number, origin: V3): void {
  const scale = size >= 512 ? 2 : 1;
  const visible = proj.visibleFaces;
  const taken: Rect[] = [];
  // Compass letters sit beside the footprint edge midpoints: near edges at the ground, far edges on top.
  const sides = [
    ["N", "north", [W / 2, 0, 0], [0, 0, -1]],
    ["S", "south", [W / 2, 0, L], [0, 0, 1]],
    ["E", "east", [W, 0, L / 2], [1, 0, 0]],
    ["W", "west", [0, 0, L / 2], [-1, 0, 0]],
  ] as const;
  for (const [text, face, p, n] of sides) {
    const at: V3 = visible.includes(face) || proj.view === "top" || proj.view === "layer" ? p : [p[0], H, p[2]];
    drawBeside(r, proj, at, n, text, scale, taken);
  }

  // Axis ticks every 4 blocks from 0 along the near bottom edges (elevations: bottom and one side edge).
  const xSign = Math.sign(proj.depth(1, 0, 0) - proj.depth(0, 0, 0)) || 1;
  const zSign = Math.sign(proj.depth(0, 0, 1) - proj.depth(0, 0, 0)) || 1;
  const xNear = xSign > 0 ? W : 0;
  const zNear = zSign > 0 ? L : 0;
  const xOut: V3 = [xSign, 0, 0];
  const zOut: V3 = [0, 0, zSign];
  const down: V3 = [0, -1, 0];
  const ticks = (axis: "x" | "y" | "z", max: number, at: (k: number) => V3, out: V3): void => {
    // Label the centre of cell k (not the k grid line), so "x4" names the block column x=4.
    const o = origin["xyz".indexOf(axis)] ?? 0;
    for (let k = (4 - (o % 4)) % 4; k < max; k += 4) drawBeside(r, proj, at(k + 0.5), out, `${axis}${k + o}`, scale, taken);
  };
  switch (proj.view) {
    case "front":
      ticks("x", W, (k) => [k, 0, L], down);
      ticks("y", H, (k) => [0, k, L], [-1, 0, 0]);
      break;
    case "side":
      ticks("z", L, (k) => [W, 0, k], down);
      ticks("y", H, (k) => [W, k, 0], [0, 0, -1]);
      break;
    case "back":
      ticks("x", W, (k) => [k, 0, 0], down);
      ticks("y", H, (k) => [W, k, 0], [1, 0, 0]);
      break;
    case "side_west":
      ticks("z", L, (k) => [0, 0, k], down);
      ticks("y", H, (k) => [0, k, 0], [0, 0, -1]);
      break;
    default:
      ticks("x", W, (k) => [k, 0, zNear], zOut);
      ticks("z", L, (k) => [xNear, 0, k], xOut);
  }
}

/** Outline of a 1x2x1 box around the mark, 2px wide, with its label above. */
function drawMark(r: Raster, proj: Projection, { pos: [x, y, z], label }: Mark, size: number): void {
  const c = [0, 1].flatMap((dy) => ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([dx, dz]) => proj.project(x + dx, y + dy * 2, z + dz)));
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    for (const [a, b] of [[c[i], c[j]], [c[i + 4], c[j + 4]], [c[i], c[i + 4]]] as const) {
      if (!a || !b) continue;
      drawLine(r, a[0], a[1], b[0], b[1], MARK_COLOR, 1);
      drawLine(r, a[0] + 1, a[1], b[0] + 1, b[1], MARK_COLOR, 1);
    }
  }
  const scale = size >= 512 ? 2 : 1;
  const [tx, ty] = proj.project(x + 0.5, y + 2, z + 0.5);
  drawText(r, tx - Math.round((label.length * (GLYPH_W + 1) * scale) / 2), ty - (GLYPH_H + 6) * scale, label, MARK_COLOR, scale);
}

export function render(d: Draft, reg: Registry, opts: RenderOptions): Result<RenderResult> {
  const { view } = opts;
  if (!VIEWS.includes(view)) return fail("bad_params", `Unknown view "${String(view)}".`, VIEWS);
  const size = opts.size ?? DEFAULT_SIZE;
  if (!Number.isInteger(size) || size < MIN_SIZE || size > MAX_SIZE) {
    return fail("bad_params", `size must be an integer from ${MIN_SIZE} to ${MAX_SIZE}, got ${size}.`);
  }
  const cut: { cutY?: number; layerY?: number } = {};
  if (view === "cutaway") {
    const y = checkY("cutY", opts.cutY, d.size[1], view);
    if (!y.ok) return y;
    cut.cutY = y.value;
  } else if (view === "layer") {
    const y = checkY("layerY", opts.layerY, d.size[1], view);
    if (!y.ok) return y;
    cut.layerY = y.value;
  }

  // A cutaway is framed on what it shows, not on the storeys it hides.
  const shown: V3 = [d.size[0], (cut.cutY ?? d.size[1] - 1) + 1, d.size[2]];
  const p = makeProjection(view, shown, size);
  if (!p.ok) return p;
  const proj = p.value;

  const { width, height } = proj;
  const r = createRaster(width, height, BACKGROUND);
  if (opts.grid ?? true) drawGrid(r, proj, shown);
  for (const prim of buildScene(d, reg, proj, cut, loadPalette())) {
    if (prim.kind === "line") {
      drawLine(r, prim.from[0], prim.from[1], prim.to[0], prim.to[1], prim.color, prim.alpha);
      continue;
    }
    fillPolygon(r, prim.points, prim.color, prim.alpha);
    if (!prim.edge) continue;
    const outline = shade(prim.color, EDGE_SHADE);
    prim.points.forEach((a: Pt, i) => {
      const b = prim.points[(i + 1) % prim.points.length] as Pt;
      drawLine(r, a[0], a[1], b[0], b[1], outline, prim.alpha);
    });
  }
  for (const m of opts.marks ?? []) drawMark(r, proj, m, size);
  if (opts.labels ?? true) drawLabels(r, proj, shown, size, opts.origin ?? [0, 0, 0]);

  return ok({ png: encodePng(r.data, width, height), width, height, view });
}
