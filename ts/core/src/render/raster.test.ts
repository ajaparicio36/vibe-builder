import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
  blendPixel,
  createRaster,
  drawLine,
  drawText,
  encodePng,
  fillPolygon,
  parseHex,
  shade,
  type Raster,
  type Rgb,
} from "./raster.js";

const BG: Rgb = [0, 0, 0];
const W: Rgb = [255, 255, 255];

function px(r: Raster, x: number, y: number): number {
  return r.data[(y * r.width + x) * 4] as number;
}
function count(r: Raster): number {
  let n = 0;
  for (let i = 0; i < r.data.length; i += 4) if (r.data[i] !== 0) n++;
  return n;
}

describe("raster", () => {
  it("createRaster fills opaque background", () => {
    const r = createRaster(2, 2, [30, 30, 30]);
    expect([...r.data.slice(0, 4)]).toEqual([30, 30, 30, 255]);
  });

  it("parseHex / shade / blend rounding", () => {
    expect(parseHex("#1e1e1e")).toEqual([30, 30, 30]);
    expect(() => parseHex("1e1e1e")).toThrow();
    expect(shade([126, 0, 255], 0.8)).toEqual([101, 0, 204]);
    const r = createRaster(1, 1, [100, 0, 0]);
    blendPixel(r, 0, 0, [200, 0, 0], 0.25);
    expect(px(r, 0, 0)).toBe(125);
    blendPixel(r, 5, 5, W); // out of range is ignored
  });

  it("fills a square exactly and a triangle by pixel centres", () => {
    const sq = createRaster(8, 8, BG);
    fillPolygon(sq, [[0, 0], [4, 0], [4, 4], [0, 4]], W);
    expect(count(sq)).toBe(16);
    expect(px(sq, 3, 3)).toBe(255);
    expect(px(sq, 4, 3)).toBe(0);

    const tri = createRaster(8, 8, BG);
    fillPolygon(tri, [[0, 0], [4, 0], [0, 4]], W);
    const comp = createRaster(8, 8, BG);
    fillPolygon(comp, [[4, 0], [4, 4], [0, 4]], W);
    expect(count(tri)).toBe(6);
    expect(count(tri) + count(comp)).toBe(16); // shared edge: no gaps, no overlap
  });

  it("clips a polygon half outside without wrapping", () => {
    const r = createRaster(8, 8, BG);
    fillPolygon(r, [[-4, -4], [4, -4], [4, 4], [-4, 4]], W);
    expect(count(r)).toBe(16);
    expect(px(r, 7, 0)).toBe(0);
    const far = createRaster(8, 8, BG);
    fillPolygon(far, [[6, 6], [20, 6], [20, 20], [6, 20]], W);
    expect(count(far)).toBe(4);
  });

  it("draws lines with inclusive endpoints, clipped", () => {
    const r = createRaster(8, 8, BG);
    drawLine(r, 1, 1, 6, 4, W);
    expect(px(r, 1, 1)).toBe(255);
    expect(px(r, 6, 4)).toBe(255);
    expect(count(r)).toBe(6);
    const c = createRaster(4, 4, BG);
    drawLine(c, -10, 2, 10, 2, W);
    expect(count(c)).toBe(4);
  });

  it("alpha fill blends", () => {
    const r = createRaster(2, 2, [100, 100, 100]);
    fillPolygon(r, [[0, 0], [2, 0], [2, 2], [0, 2]], [200, 200, 200], 0.25);
    expect(px(r, 1, 1)).toBe(125);
  });

  it("draws font glyph pixels and skips unknown chars", () => {
    const r = createRaster(12, 12, BG);
    drawText(r, 0, 0, "7", W);
    expect([0, 1, 2, 3, 4].map((x) => px(r, x, 0))).toEqual([255, 255, 255, 255, 255]);
    expect(px(r, 1, 6)).toBe(255);
    expect(px(r, 0, 6)).toBe(0);
    const s = createRaster(12, 12, BG);
    drawText(s, 0, 0, "?7", W);
    expect(count(s)).toBe(count(r));
    const big = createRaster(12, 12, BG);
    drawText(big, 0, 0, "7", W, 2);
    expect(px(big, 9, 1)).toBe(255);
  });

  it("encodePng round-trips and is deterministic", () => {
    const r = createRaster(5, 4, [30, 30, 30]);
    fillPolygon(r, [[0, 0], [3, 0], [3, 3], [0, 3]], [200, 10, 99]);
    const a = encodePng(r.data, r.width, r.height);
    const b = encodePng(r.data, r.width, r.height);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const back = PNG.sync.read(Buffer.from(a));
    expect([back.width, back.height]).toEqual([5, 4]);
    expect([...back.data]).toEqual([...r.data]);
  });
});
