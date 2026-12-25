import { describe, expect, it } from "vitest";
import type { Vec3 } from "../types.js";
import { ISO_VIEWS, makeProjection, ORTHO_VIEWS, type Projection, type View } from "./project.js";

const ALL: readonly View[] = [...ISO_VIEWS, ...ORTHO_VIEWS, "cutaway", "layer"];

function proj(view: View, size: Vec3 = [9, 8, 9], image = 768): Projection {
  const r = makeProjection(view, size, image);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

// Expected signs of the screen delta for +x then +z, from the spec table (sy down).
const SIGNS: Readonly<Record<View, readonly [dxx: number, dyx: number, dxz: number, dyz: number]>> = {
  iso_se: [1, 1, -1, 1],
  iso_sw: [1, -1, 1, 1],
  iso_nw: [-1, -1, 1, -1],
  iso_ne: [-1, 1, -1, -1],
  top: [1, 0, 0, 1],
  front: [1, 0, 0, 0],
  back: [-1, 0, 0, 0],
  side: [0, 0, -1, 0],
  side_west: [0, 0, 1, 0],
  cutaway: [1, 1, -1, 1],
  layer: [1, 0, 0, 1],
};

describe("projection signs", () => {
  it.each(ALL)("%s: +x / +z screen deltas", (view) => {
    const p = proj(view);
    const [x0, y0] = p.project(3, 3, 3);
    const [x1, y1] = p.project(4, 3, 3);
    const [x2, y2] = p.project(3, 3, 4);
    expect([Math.sign(x1 - x0), Math.sign(y1 - y0), Math.sign(x2 - x0), Math.sign(y2 - y0)]).toEqual(
      SIGNS[view],
    );
  });

  it.each(ALL)("%s: +y moves up the screen (except top)", (view) => {
    const p = proj(view);
    const dy = p.project(3, 4, 3)[1] - p.project(3, 3, 3)[1];
    expect(Math.sign(dy)).toBe(view === "top" || view === "layer" ? 0 : -1);
  });
});

describe("depth ordering (larger = nearer)", () => {
  const NEAR: Readonly<Record<View, readonly [Vec3, Vec3]>> = {
    iso_se: [[1, 1, 1], [2, 1, 1]],
    iso_sw: [[2, 1, 1], [1, 1, 2]],
    iso_nw: [[2, 1, 2], [1, 1, 1]],
    iso_ne: [[1, 1, 2], [2, 1, 1]],
    top: [[1, 1, 1], [1, 2, 1]],
    front: [[1, 1, 1], [1, 1, 2]],
    back: [[1, 1, 2], [1, 1, 1]],
    side: [[1, 1, 1], [2, 1, 1]],
    side_west: [[2, 1, 1], [1, 1, 1]],
    cutaway: [[1, 1, 1], [1, 1, 2]],
    layer: [[1, 1, 1], [1, 2, 1]],
  };
  it.each(ALL)("%s: nearer cell sorts later", (view) => {
    const p = proj(view);
    const [far, near] = NEAR[view];
    expect(p.depth(...near)).toBeGreaterThan(p.depth(...far));
  });
});

describe("visible faces", () => {
  it("matches the spec per view", () => {
    expect(proj("iso_se").visibleFaces).toEqual(["up", "south", "east"]);
    expect(proj("iso_sw").visibleFaces).toEqual(["up", "south", "west"]);
    expect(proj("iso_ne").visibleFaces).toEqual(["up", "north", "east"]);
    expect(proj("iso_nw").visibleFaces).toEqual(["up", "north", "west"]);
    expect(proj("top").visibleFaces).toEqual(["up"]);
    expect(proj("front").visibleFaces).toEqual(["south"]);
    expect(proj("side").visibleFaces).toEqual(["east"]);
    expect(proj("back").visibleFaces).toEqual(["north"]);
    expect(proj("side_west").visibleFaces).toEqual(["west"]);
    expect(proj("cutaway").visibleFaces).toEqual(proj("iso_se").visibleFaces);
    expect(proj("layer").visibleFaces).toEqual(["up"]);
  });
});

describe("scale", () => {
  it("9x8x9 at 768 gives even u = 36", () => {
    expect(proj("iso_se").u).toBe(36);
  });
  it("ortho uses any integer u", () => {
    expect(proj("top").u).toBe(Math.floor(675 / 9)); // 75
    expect(proj("front", [9, 8, 9], 256).u).toBe(25); // usable 225 / max(9, 8)
  });
  it("64^3 at 256 is too_large and names the smallest size", () => {
    const r = makeProjection("iso_se", [64, 64, 64], 256);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("too_large");
    expect(r.error.message).toContain("size >= 291");
    expect(makeProjection("iso_se", [64, 64, 64], 291).ok).toBe(true);
    expect(makeProjection("iso_se", [64, 64, 64], 290).ok).toBe(false);
  });
});

describe("framing", () => {
  it.each(ALL)("%s: the image is cropped to the build with an even margin", (view) => {
    const size: Vec3 = [9, 8, 9];
    const p = proj(view, size, 768);
    const xs: number[] = [];
    const ys: number[] = [];
    for (const x of [0, 9]) {
      for (const y of [0, 8]) {
        for (const z of [0, 9]) {
          const [sx, sy] = p.project(x, y, z);
          xs.push(sx);
          ys.push(sy);
        }
      }
    }
    const margin = Math.floor((768 - 675) / 2); // 46
    expect([Math.min(...xs), Math.min(...ys)]).toEqual([margin, margin]);
    expect([p.width - Math.max(...xs), p.height - Math.max(...ys)]).toEqual([margin, margin]);
    expect(Math.max(p.width, p.height)).toBeLessThanOrEqual(768);
  });
});
