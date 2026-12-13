import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Rgb = readonly [number, number, number];
export interface PaletteEntry {
  readonly top: Rgb;
  readonly side: Rgb;
  readonly bottom: Rgb;
  readonly alpha?: number;
}
/** Block id -> face colours. A copy with entries deleted is a valid Palette. */
export type Palette = ReadonlyMap<string, PaletteEntry>;

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function rgb(v: unknown, where: string): Rgb {
  const m = typeof v === "string" ? HEX.exec(v) : null;
  if (!m) throw new Error(`corrupt palette: ${where} is not #rrggbb`);
  return [parseInt(m[1] ?? "0", 16), parseInt(m[2] ?? "0", 16), parseInt(m[3] ?? "0", 16)];
}

function parsePalette(raw: unknown, file: string): Palette {
  if (!isRecord(raw) || !isRecord(raw["colors"])) {
    throw new Error(`corrupt palette ${file}: expected { colors }`);
  }
  const map = new Map<string, PaletteEntry>();
  for (const [id, e] of Object.entries(raw["colors"])) {
    if (!isRecord(e)) throw new Error(`corrupt palette ${file}: bad entry ${id}`);
    const alpha = e["alpha"];
    if (alpha !== undefined && typeof alpha !== "number") {
      throw new Error(`corrupt palette ${file}: ${id}.alpha is not a number`);
    }
    const colors = {
      top: rgb(e["top"], `${id}.top`),
      side: rgb(e["side"], `${id}.side`),
      bottom: rgb(e["bottom"], `${id}.bottom`),
    };
    map.set(id, alpha === undefined ? colors : { ...colors, alpha });
  }
  return map;
}

const cache = new Map<string, Palette>();

export function loadPalette(version = "26.4"): Palette {
  const hit = cache.get(version);
  if (hit) return hit;
  if (!/^[0-9a-z.]+$/.test(version)) throw new Error(`bad palette version: ${version}`);
  const file = fileURLToPath(new URL(`../../../../spec/palette-${version}.json`, import.meta.url));
  const palette = parsePalette(JSON.parse(readFileSync(file, "utf8")) as unknown, file);
  cache.set(version, palette);
  return palette;
}
