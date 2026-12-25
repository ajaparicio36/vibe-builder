import { readFileSync } from "node:fs";
import { specPath } from "../spec-path.js";
import { forEachCell, type Draft } from "../draft.js";
import { isAirKey, keyId } from "../inspect.js";
import type { Registry } from "../registry.js";
import { parseState } from "../state.js";
import type { BlockState } from "../types.js";
import type { Palette, Rgb } from "./palette.js";
import { isElevation, type Face, type Projection } from "./project.js";

type Pt = readonly [number, number];
export type ScenePrim =
  | { kind: "poly"; points: readonly Pt[]; color: Rgb; alpha: number; edge: boolean }
  | { kind: "line"; from: Pt; to: Pt; color: Rgb; alpha: number };

/** Box in 1/16 block units: [x0, y0, z0, x1, y1, z1]. */
export type Box = readonly [number, number, number, number, number, number];

const MAGENTA: Rgb = [255, 0, 255];
const INVISIBLE = new Set([
  "minecraft:light",
  "minecraft:barrier",
  "minecraft:structure_void",
  "minecraft:moving_piston",
]);

// ---- shapes.json -----------------------------------------------------------

interface ShapePart {
  readonly when: Readonly<Record<string, string>>;
  readonly boxes: readonly Box[];
}
interface ShapeDef {
  readonly cross: boolean;
  readonly parts: readonly ShapePart[];
}
export interface Shapes {
  readonly rules: readonly { readonly match: readonly string[]; readonly shape: string }[];
  readonly shapes: ReadonlyMap<string, ShapeDef>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isBox(v: unknown): v is Box {
  return Array.isArray(v) && v.length === 6 && v.every((n) => typeof n === "number");
}

function parseShapes(raw: unknown): Shapes {
  const bad = (what: string): Error => new Error(`corrupt spec/shapes.json: ${what}`);
  if (!isRecord(raw) || !isRecord(raw["shapes"]) || !Array.isArray(raw["blocks"])) {
    throw bad("expected { shapes, blocks }");
  }
  const shapes = new Map<string, ShapeDef>();
  for (const [name, def] of Object.entries(raw["shapes"])) {
    if (!isRecord(def) || !Array.isArray(def["parts"])) throw bad(`shape ${name}`);
    const parts: ShapePart[] = (def["parts"] as unknown[]).map((p) => {
      if (!isRecord(p) || !Array.isArray(p["boxes"]) || !p["boxes"].every(isBox)) throw bad(`part of ${name}`);
      const when = p["when"] ?? {};
      if (!isRecord(when) || !Object.values(when).every((v) => typeof v === "string")) {
        throw bad(`when of ${name}`);
      }
      return { when: when as Record<string, string>, boxes: p["boxes"] };
    });
    shapes.set(name, { cross: def["cross"] === true, parts });
  }
  const rules = (raw["blocks"] as unknown[]).map((r) => {
    if (!isRecord(r) || typeof r["shape"] !== "string") throw bad("block rule");
    const m = r["match"];
    const match = typeof m === "string" ? [m] : m;
    if (!Array.isArray(match) || !match.every((s) => typeof s === "string")) throw bad("block rule match");
    return { match: match, shape: r["shape"] };
  });
  return { rules, shapes };
}

let shapesCache: { file: string; shapes: Shapes } | undefined;
export function loadShapes(): Shapes {
  const file = specPath("shapes.json");
  if (shapesCache?.file !== file) {
    shapesCache = { file, shapes: parseShapes(JSON.parse(readFileSync(file, "utf8")) as unknown) };
  }
  return shapesCache.shapes;
}

const TURNS: Readonly<Record<string, number>> = { north: 0, east: 1, south: 2, west: 3 };

/** One clockwise quarter turn of the north-base geometry maps (x, z) to (16 - z, x). */
function turn(b: Box): Box {
  return [16 - b[5], b[1], b[0], 16 - b[2], b[4], b[3]];
}

type Resolved =
  | { readonly kind: "cube" }
  | { readonly kind: "boxes"; readonly boxes: readonly Box[] }
  | { readonly kind: "cross"; readonly box: Box };

const CUBE: Resolved = { kind: "cube" };

function resolveShape(s: BlockState, reg: Registry, shapes: Shapes): Resolved {
  const rule = shapes.rules.find((r) =>
    r.match.some((m) => (m.startsWith("#") ? reg.byTag(m.slice(1)).includes(s.id) : m === s.id)),
  );
  const def = rule ? shapes.shapes.get(rule.shape) : undefined;
  if (!def) return CUBE;
  let boxes: Box[] = def.parts
    .filter((p) => Object.entries(p.when).every(([k, v]) => s.props[k] === v))
    .flatMap((p) => [...p.boxes]);
  if (boxes.length === 0) return CUBE;
  for (let i = TURNS[s.props["facing"] ?? ""] ?? 0; i > 0; i--) boxes = boxes.map(turn);
  boxes = boxes.map((b) => [
    Math.min(b[0], b[3]), Math.min(b[1], b[4]), Math.min(b[2], b[5]),
    Math.max(b[0], b[3]), Math.max(b[1], b[4]), Math.max(b[2], b[5]),
  ]);
  const [first] = boxes;
  if (def.cross && first) {
    return {
      kind: "cross",
      box: [
        Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.min(...boxes.map((b) => b[2])),
        Math.max(...boxes.map((b) => b[3])), Math.max(...boxes.map((b) => b[4])), Math.max(...boxes.map((b) => b[5])),
      ],
    };
  }
  const full = boxes.length === 1 && first?.join() === "0,0,0,16,16,16";
  return full ? CUBE : { kind: "boxes", boxes };
}

/** Boxes (1/16 units) a block state draws, or "cube" / "cross". Test hook for the shape table. */
export function shapeBoxes(stateKey: string, reg: Registry, shapes: Shapes): Box[] | "cube" | "cross" {
  const s = parseState(stateKey, reg);
  if (!s.ok) return "cube";
  const r = resolveShape(s.value, reg, shapes);
  return r.kind === "boxes" ? [...r.boxes] : r.kind;
}

// ---- scene -----------------------------------------------------------------

interface StateInfo {
  readonly skip: boolean;
  readonly id: string;
  readonly shape: Resolved;
  readonly top: Rgb;
  readonly side: Rgb;
  readonly bottom: Rgb;
  readonly alpha: number;
  readonly opaque: boolean; // opaque full cube
  readonly alphaCube: boolean;
}

const SKIP: StateInfo = {
  skip: true, id: "", shape: CUBE, top: MAGENTA, side: MAGENTA, bottom: MAGENTA, alpha: 1, opaque: false, alphaCube: false,
};

function infoFor(key: string, reg: Registry, palette: Palette, shapes: Shapes): StateInfo {
  const id = keyId(key);
  if (isAirKey(key, reg) || INVISIBLE.has(id)) return SKIP;
  const parsed = parseState(key, reg);
  const shape = parsed.ok ? resolveShape(parsed.value, reg, shapes) : CUBE;
  const e = palette.get(id);
  const alpha = e?.alpha ?? 1;
  const cube = shape.kind === "cube";
  return {
    skip: false,
    id,
    shape,
    top: e?.top ?? MAGENTA,
    side: e?.side ?? MAGENTA,
    bottom: e?.bottom ?? MAGENTA,
    alpha,
    opaque: cube && alpha >= 1,
    alphaCube: cube && alpha < 1,
  };
}

const NORMAL: Readonly<Record<Face, readonly [number, number, number]>> = {
  up: [0, 1, 0], down: [0, -1, 0], north: [0, 0, -1], south: [0, 0, 1], east: [1, 0, 0], west: [-1, 0, 0],
};

// Missing-palette magenta stays pure so it is unmistakable on every face.
const scale = (c: Rgb, f: number): Rgb => c === MAGENTA ? c : [Math.round(c[0] * f), Math.round(c[1] * f), Math.round(c[2] * f)];

function faceColor(i: StateInfo, face: Face, flat: boolean): Rgb {
  if (face === "up") return i.top;
  if (face === "down") return i.bottom;
  if (flat) return scale(i.side, 0.8); // ortho front/side show one face, brightest shade
  return scale(i.side, face === "south" || face === "north" ? 0.8 : 0.65);
}

function cornersOf(face: Face, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): readonly (readonly [number, number, number])[] {
  switch (face) {
    case "up": return [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    case "down": return [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]];
    case "south": return [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    case "north": return [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]];
    case "east": return [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]];
    case "west": return [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]];
  }
}

/** Is the box face flush with the cell boundary (so a full neighbour can hide it)? */
function flush(b: Box, face: Face): boolean {
  switch (face) {
    case "up": return b[4] === 16;
    case "down": return b[1] === 0;
    case "north": return b[2] === 0;
    case "south": return b[5] === 16;
    case "east": return b[3] === 16;
    case "west": return b[0] === 0;
  }
}

export function buildScene(
  d: Draft,
  reg: Registry,
  proj: Projection,
  opts: { cutY?: number; layerY?: number },
  palette: Palette,
  shapes: Shapes = loadShapes(),
): ScenePrim[] {
  const [W, H, L] = d.size;
  const { cutY, layerY } = opts;

  // One pass over the draft: cell -> index into `infos` (0 = nothing drawn).
  const infos: StateInfo[] = [SKIP];
  const byKey = new Map<string, number>();
  const grid = new Uint32Array(W * H * L);
  let n = 0;
  forEachCell(d, (_x, y, _z, key) => {
    const at = n++;
    if ((cutY !== undefined && y > cutY) || (layerY !== undefined && y !== layerY)) return;
    let idx = byKey.get(key);
    if (idx === undefined) {
      const info = infoFor(key, reg, palette, shapes);
      idx = info.skip ? 0 : infos.push(info) - 1;
      byKey.set(key, idx);
    }
    grid[at] = idx;
  });
  const at = (x: number, y: number, z: number): StateInfo | undefined =>
    x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= L ? undefined : infos[grid[x + z * W + y * W * L] ?? 0];

  const flat = isElevation(proj.view);
  // Elevations have no other depth cue: darken what lies further back, so recesses and overhangs read.
  const front = Math.max(proj.depth(0, 0, 0), proj.depth(W - 1, 0, L - 1));
  const reach = Math.max(16, proj.view === "front" || proj.view === "back" ? L : W);
  const dim = (c: Rgb, x: number, z: number): Rgb => (flat ? scale(c, 1 - (0.35 * (front - proj.depth(x, 0, z))) / reach) : c);
  const topDown = proj.view === "top" || proj.view === "layer";
  const edge = proj.u >= 6; // block outlines are noise on smaller blocks
  const out: ScenePrim[] = [];
  const pt = (c: readonly [number, number, number]): Pt => proj.project(c[0], c[1], c[2]);

  // Walk cells far to near: a cell can only hide cells that are <= it on every axis toward the camera.
  const dir = (a: readonly [number, number, number]): number =>
    Math.sign(proj.depth(a[0], a[1], a[2]) - proj.depth(0, 0, 0)) || 1;
  const dx = dir([1, 0, 0]);
  const dz = dir([0, 0, 1]);

  for (let y = 0; y < H; y++) {
    for (let zi = 0; zi < L; zi++) {
      const z = dz > 0 ? zi : L - 1 - zi;
      for (let xi = 0; xi < W; xi++) {
        const x = dx > 0 ? xi : W - 1 - xi;
        const info = infos[grid[x + z * W + y * W * L] ?? 0];
        if (!info || info.skip) continue;
        const hidden = (face: Face): boolean => {
          const [nx, ny, nz] = NORMAL[face];
          const nb = at(x + nx, y + ny, z + nz);
          if (!nb) return false;
          return nb.opaque || (info.alphaCube && nb.alphaCube && nb.id === info.id);
        };
        const shape = info.shape;
        if (shape.kind === "cube") {
          for (const face of proj.visibleFaces) {
            if (hidden(face)) continue;
            out.push({
              kind: "poly",
              points: cornersOf(face, x, y, z, x + 1, y + 1, z + 1).map(pt),
              color: dim(faceColor(info, face, flat), x, z),
              alpha: info.alpha,
              edge,
            });
          }
        } else if (shape.kind === "cross") {
          const [a0, b0, c0, a1, b1, c1] = shape.box.map((v, i) => [x, y, z][i % 3]! + v / 16);
          const color = dim(info.side, x, z);
          if (topDown) {
            out.push({ kind: "line", from: proj.project(a0!, b1!, c0!), to: proj.project(a1!, b1!, c1!), color, alpha: info.alpha });
            out.push({ kind: "line", from: proj.project(a1!, b1!, c0!), to: proj.project(a0!, b1!, c1!), color, alpha: info.alpha });
          } else {
            for (const [p, q] of [[[a0!, c0!], [a1!, c1!]], [[a1!, c0!], [a0!, c1!]]] as const) {
              const quad = [[p[0], b0!, p[1]], [q[0], b0!, q[1]], [q[0], b1!, q[1]], [p[0], b1!, p[1]]] as const;
              out.push({ kind: "poly", points: quad.map(pt), color, alpha: info.alpha, edge: false });
            }
          }
        } else {
          // Boxes far to near by centre depth (stable, so ties keep table order).
          const centre = (b: Box): number =>
            proj.depth(x + (b[0] + b[3]) / 32, y + (b[1] + b[4]) / 32, z + (b[2] + b[5]) / 32);
          for (const b of [...shape.boxes].sort((p, q) => centre(p) - centre(q))) {
            for (const face of proj.visibleFaces) {
              if (flush(b, face) && at(x + NORMAL[face][0], y + NORMAL[face][1], z + NORMAL[face][2])?.opaque) continue;
              out.push({
                kind: "poly",
                points: cornersOf(face, x + b[0] / 16, y + b[1] / 16, z + b[2] / 16, x + b[3] / 16, y + b[4] / 16, z + b[5] / 16).map(pt),
                color: dim(faceColor(info, face, flat), x, z),
                alpha: info.alpha,
                edge,
              });
            }
          }
        }
      }
    }
  }
  return out;
}
