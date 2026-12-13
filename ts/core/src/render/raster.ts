import { PNG } from "pngjs";

export type Rgb = readonly [r: number, g: number, b: number];
export type Point = readonly [number, number];

export interface Raster {
  readonly width: number;
  readonly height: number;
  /** RGBA, row-major, alpha always 255 (opaque background). */
  readonly data: Uint8ClampedArray;
}

export function createRaster(width: number, height: number, bg: Rgb): Raster {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0];
    data[i + 1] = bg[1];
    data[i + 2] = bg[2];
    data[i + 3] = 255;
  }
  return { width, height, data };
}

export function parseHex(hex: string): Rgb {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`bad hex colour: ${hex}`);
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

export function shade(c: Rgb, f: number): Rgb {
  return [Math.round(c[0] * f), Math.round(c[1] * f), Math.round(c[2] * f)];
}

/** dst + (src - dst) * alpha, rounded per channel. Out-of-buffer pixels are ignored. */
export function blendPixel(r: Raster, x: number, y: number, color: Rgb, alpha = 1): void {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return;
  const i = (y * r.width + x) * 4;
  for (let k = 0; k < 3; k++) {
    const dst = r.data[i + k] as number;
    r.data[i + k] = Math.round(dst + ((color[k] as number) - dst) * alpha);
  }
}

/**
 * Fill a convex polygon. Vertices are rounded once; a pixel is covered when its centre
 * (x+0.5, y+0.5) lies inside, so shared edges never overlap or leave gaps.
 */
export function fillPolygon(r: Raster, points: readonly Point[], color: Rgb, alpha = 1): void {
  if (points.length < 3) return;
  const pts = points.map(([x, y]): Point => [Math.round(x), Math.round(y)]);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  for (let y = Math.max(minY, 0); y < Math.min(maxY, r.height); y++) {
    const yc = y + 0.5;
    let xl = Infinity;
    let xr = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i] as Point;
      const [x1, y1] = pts[(i + 1) % pts.length] as Point;
      if (y0 === y1 || yc < Math.min(y0, y1) || yc >= Math.max(y0, y1)) continue;
      const x = x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0);
      if (x < xl) xl = x;
      if (x > xr) xr = x;
    }
    if (xl > xr) continue;
    const end = Math.min(Math.ceil(xr - 0.5), r.width);
    for (let x = Math.max(Math.ceil(xl - 0.5), 0); x < end; x++) blendPixel(r, x, y, color, alpha);
  }
}

/** Bresenham, endpoints inclusive, coordinates rounded once. */
export function drawLine(
  r: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Rgb,
  alpha = 1,
): void {
  let x = Math.round(x0);
  let y = Math.round(y0);
  const xe = Math.round(x1);
  const ye = Math.round(y1);
  const dx = Math.abs(xe - x);
  const dy = -Math.abs(ye - y);
  const sx = x < xe ? 1 : -1;
  const sy = y < ye ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    blendPixel(r, x, y, color, alpha);
    if (x === xe && y === ye) return;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

const GLYPH_W = 3;
const GLYPH_H = 5;
const FONT: Readonly<Record<string, readonly string[]>> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "001", "001"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  N: ["111", "101", "101", "101", "101"],
  E: ["111", "100", "110", "100", "111"],
  S: ["111", "100", "111", "001", "111"],
  W: ["101", "101", "111", "111", "101"],
  x: ["101", "101", "010", "101", "101"],
  y: ["101", "101", "010", "010", "010"],
  z: ["111", "001", "010", "100", "111"],
  " ": ["000", "000", "000", "000", "000"],
};

/** 3x5 bitmap text; (x, y) is the top-left. Characters without a glyph are skipped. */
export function drawText(
  r: Raster,
  x: number,
  y: number,
  text: string,
  color: Rgb,
  scale = 1,
): void {
  let cx = x;
  for (const ch of text) {
    const glyph = FONT[ch];
    if (glyph === undefined) continue;
    for (let gy = 0; gy < GLYPH_H; gy++) {
      for (let gx = 0; gx < GLYPH_W; gx++) {
        if (glyph[gy]?.[gx] !== "1") continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            blendPixel(r, cx + gx * scale + sx, y + gy * scale + sy, color);
          }
        }
      }
    }
    cx += (GLYPH_W + 1) * scale;
  }
}

export function encodePng(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number): Uint8Array {
  const data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const out = PNG.sync.write(
    { width: w, height: h, data } as PNG,
    { colorType: 6, inputColorType: 6, bitDepth: 8, inputHasAlpha: true, deflateLevel: 6, filterType: 0 },
  );
  return new Uint8Array(out);
}
