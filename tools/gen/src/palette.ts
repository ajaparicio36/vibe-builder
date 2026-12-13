import { readFileSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import pngjs from "pngjs";
import { asArray, asRecord, asString, isRecord } from "./json.ts";

export interface FaceColors {
  top: string;
  side: string;
  bottom: string;
  alpha?: number;
}

export interface PaletteFile {
  minecraftVersion: string;
  colors: Record<string, FaceColors>;
}

export interface PaletteData {
  tints: Record<string, string>;
  translucent: string[];
  omit: string[];
}

export const PALETTE_DATA_DIR: string = path.resolve(import.meta.dirname, "palette-data");

function readData(name: string): unknown {
  return JSON.parse(readFileSync(path.join(PALETTE_DATA_DIR, name), "utf8")) as unknown;
}

function stringList(v: unknown, what: string): string[] {
  return asArray(v, what).map((x) => asString(x, what));
}

export function loadPaletteData(): PaletteData {
  const tints = Object.fromEntries(
    Object.entries(asRecord(readData("tints.json"), "tints.json")).map(([k, v]) => {
      const hex = asString(v, `tints.json ${k}`);
      if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) throw new Error(`tints.json ${k}: bad colour ${hex}`);
      return [k, hex];
    }),
  );
  return {
    tints,
    translucent: stringList(readData("translucent.json"), "translucent.json"),
    omit: stringList(readData("omit.json"), "omit.json"),
  };
}

interface Face {
  texture: string;
  tinted: boolean;
}
type Direction = "up" | "down" | "north";
interface Model {
  textures: Map<string, string>;
  elements: Partial<Record<Direction, Face>>[];
  hasElements: boolean;
}

interface TextureStats {
  rgb: [number, number, number];
  alpha: number;
}

const ASSETS = "assets/minecraft/";
const stripNs = (id: string): string => (id.startsWith("minecraft:") ? id.slice("minecraft:".length) : id);

/** Reads blockstates, models and textures out of the client jar once, then resolves blocks to face colours. */
export class AssetReader {
  private readonly files: Record<string, Uint8Array>;
  private readonly models = new Map<string, Model>();
  private readonly textures = new Map<string, TextureStats>();

  constructor(clientJar: string) {
    this.files = unzipSync(readFileSync(clientJar), {
      filter: (f) =>
        f.name.startsWith(`${ASSETS}blockstates/`) ||
        f.name.startsWith(`${ASSETS}models/`) ||
        (f.name.startsWith(`${ASSETS}textures/`) && f.name.endsWith(".png")),
    });
  }

  json(name: string): Record<string, unknown> {
    const raw = this.files[`${ASSETS}${name}`];
    if (!raw) throw new Error(`missing ${name} in client jar`);
    return asRecord(JSON.parse(Buffer.from(raw).toString("utf8")) as unknown, name);
  }

  /** Model resolved through its parent chain: merged textures, nearest `elements`. */
  model(id: string): Model {
    const key = stripNs(id);
    const cached = this.models.get(key);
    if (cached) return cached;
    const chain: Record<string, unknown>[] = [];
    for (let cur: string | undefined = key; cur !== undefined; ) {
      if (chain.length > 32) throw new Error(`model parent chain too deep: ${key}`);
      // builtin/* parents are engine-defined and have no file; they contribute nothing.
      const doc: Record<string, unknown> = cur.startsWith("builtin/") ? {} : this.json(`models/${cur}.json`);
      chain.push(doc);
      cur = typeof doc["parent"] === "string" ? stripNs(doc["parent"]) : undefined;
    }
    const textures = new Map<string, string>();
    for (const doc of [...chain].reverse()) {
      if (doc["textures"] === undefined) continue;
      for (const [k, v] of Object.entries(asRecord(doc["textures"], `${key}.textures`))) {
        // 26.4 textures may be `{ sprite, force_translucent }` objects.
        textures.set(k, isRecord(v) ? asString(v["sprite"], `${key}.textures.${k}.sprite`) : asString(v, `${key}.textures.${k}`));
      }
    }
    const own = chain.find((d) => Array.isArray(d["elements"]));
    const rawElements = own ? asArray(own["elements"], `${key}.elements`) : [];
    const elements = rawElements.map((e, i) => {
      const faces = asRecord(asRecord(e, `${key}.elements[${String(i)}]`)["faces"], `${key}.elements[${String(i)}].faces`);
      const out: Partial<Record<Direction, Face>> = {};
      for (const [dir, f] of Object.entries(faces)) {
        const face = asRecord(f, `${key} face ${dir}`);
        const tinted = face["tintindex"] !== undefined;
        if (dir === "up" || dir === "down" || dir === "north") {
          out[dir] = { texture: asString(face["texture"], `${key} face ${dir} texture`), tinted };
        }
      }
      return out;
    });
    const model: Model = { textures, elements, hasElements: rawElements.length > 0 };
    this.models.set(key, model);
    return model;
  }

  /** Follow `#ref`s through the model's texture map to a texture path like "block/stone". */
  resolveTexture(model: Model, ref: string): string {
    // shortcut: heavy_core's faces say `all` without `#`; treat a bare key of the model's own textures as a ref.
    let cur = !ref.startsWith("#") && model.textures.has(ref) ? `#${ref}` : ref;
    for (let i = 0; cur.startsWith("#"); i++) {
      const next = model.textures.get(cur.slice(1));
      if (next === undefined || i > 16) throw new Error(`unresolvable texture reference ${ref}`);
      cur = next;
    }
    return stripNs(cur);
  }

  /** Alpha-weighted average colour and mean alpha of the first frame of a texture. */
  textureStats(texture: string): TextureStats {
    const cached = this.textures.get(texture);
    if (cached) return cached;
    const raw = this.files[`${ASSETS}textures/${texture}.png`];
    if (!raw) throw new Error(`missing texture ${texture}`);
    const png = pngjs.PNG.sync.read(Buffer.from(raw));
    const rows = Math.min(png.height, png.width); // animated strip: first frame is the top square
    let sum = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let alphaSum = 0;
    for (let i = 0; i < png.width * rows; i++) {
      const a = png.data[i * 4 + 3] ?? 0;
      alphaSum += a;
      if (a === 0) continue;
      sum += a;
      r += a * (png.data[i * 4] ?? 0);
      g += a * (png.data[i * 4 + 1] ?? 0);
      b += a * (png.data[i * 4 + 2] ?? 0);
    }
    if (sum === 0) throw new Error(`texture ${texture} is fully transparent`);
    const stats: TextureStats = {
      rgb: [Math.round(r / sum), Math.round(g / sum), Math.round(b / sum)],
      alpha: alphaSum / (255 * png.width * rows),
    };
    this.textures.set(texture, stats);
    return stats;
  }
}

function whenMatches(when: unknown, state: Record<string, string>): boolean {
  const cond = asRecord(when, "when");
  return Object.entries(cond).every(([k, v]) => {
    if (k === "OR") return asArray(v, "OR").some((c) => whenMatches(c, state));
    if (k === "AND") return asArray(v, "AND").every((c) => whenMatches(c, state));
    const have = state[k];
    return have !== undefined && String(v).split("|").includes(have);
  });
}

function first(v: unknown, what: string): Record<string, unknown> {
  return asRecord(Array.isArray(v) ? v[0] : v, what);
}

/** The model id the default state renders with, per spec 2.3. */
function defaultModel(assets: AssetReader, id: string, state: Record<string, string>): string {
  const name = id.replace(/^minecraft:/, "");
  const doc = assets.json(`blockstates/${name}.json`);
  if (isRecord(doc["variants"])) {
    let best: { n: number; model: unknown } | undefined;
    for (const [key, value] of Object.entries(doc["variants"])) {
      const pairs = key === "" ? [] : key.split(",").map((p) => p.split("="));
      const ok = pairs.every(([k, v]) => k !== undefined && v !== undefined && state[k] !== undefined && v.split("|").includes(state[k]));
      if (ok && (!best || pairs.length > best.n)) best = { n: pairs.length, model: value };
    }
    if (!best) throw new Error(`${id}: no variant matches the default state`);
    return asString(first(best.model, `${id} variant`)["model"], `${id} variant model`);
  }
  const part = asArray(doc["multipart"], `${id}.multipart`)
    .map((p) => asRecord(p, `${id} part`))
    .find((p) => p["when"] === undefined || whenMatches(p["when"], state));
  if (!part) throw new Error(`${id}: no multipart part matches the default state`);
  return asString(first(part["apply"], `${id} apply`)["model"], `${id} part model`);
}

const hex2 = (n: number): string => n.toString(16).padStart(2, "0");
const toHex = (rgb: readonly [number, number, number]): string => `#${rgb.map(hex2).join("")}`;

function tint(rgb: readonly [number, number, number], hex: string): [number, number, number] {
  const t = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return [0, 1, 2].map((i) => Math.round(((rgb[i] ?? 0) * (t[i] ?? 0)) / 255)) as [number, number, number];
}

export interface BlockInput {
  default: Record<string, string>;
}

/** Face colours for every block that is not in `data.omit`. Throws one error listing every problem. */
export function buildPalette(
  version: string,
  blocks: Readonly<Record<string, BlockInput>>,
  assets: AssetReader,
  data: PaletteData,
): PaletteFile {
  const problems: string[] = [];
  for (const id of [...data.omit, ...data.translucent, ...Object.keys(data.tints)]) {
    if (!(id in blocks)) problems.push(`palette-data names unknown block ${id}`);
  }
  const omit = new Set(data.omit);
  const translucent = new Set(data.translucent);
  const colors: Record<string, FaceColors> = {};

  for (const [id, block] of Object.entries(blocks)) {
    if (omit.has(id)) continue;
    try {
      const model = assets.model(defaultModel(assets, id, block.default));
      const tintHex = data.tints[id];
      const tintedTextures = new Set<string>();
      for (const el of model.elements) {
        for (const f of Object.values(el)) if (f.tinted) tintedTextures.add(assets.resolveTexture(model, f.texture));
      }
      const pick = (dir: Direction): { texture: string; tinted: boolean } => {
        const face = model.elements.map((e) => e[dir]).find((f) => f !== undefined);
        if (face) return { texture: assets.resolveTexture(model, face.texture), tinted: face.tinted };
        const texture = assets.resolveTexture(model, "#particle");
        // A missing face uses the particle; it is tinted when the model tints that texture, or has no geometry (fluids).
        return { texture, tinted: tintedTextures.has(texture) || (!model.hasElements && tintHex !== undefined) };
      };
      const colour = (dir: Direction): string => {
        const { texture, tinted } = pick(dir);
        if (tinted && tintHex === undefined) throw new Error(`${dir} face has a tintindex but no entry in tints.json`);
        const rgb = assets.textureStats(texture).rgb;
        return toHex(tinted && tintHex !== undefined ? tint(rgb, tintHex) : rgb);
      };
      const entry: FaceColors = { top: colour("up"), side: colour("north"), bottom: colour("down") };
      if (translucent.has(id)) {
        entry.alpha = Math.round(assets.textureStats(pick("north").texture).alpha * 100) / 100;
      }
      colors[id] = entry;
    } catch (e) {
      problems.push(`${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (problems.length > 0) throw new Error(`palette generation failed:\n${problems.join("\n")}`);
  return { minecraftVersion: version, colors };
}
