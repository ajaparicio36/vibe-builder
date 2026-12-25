import { fail, ok, type Result, type Vec3 } from "../types.js";

export const ISO_VIEWS = ["iso_ne", "iso_nw", "iso_se", "iso_sw"] as const;
export const ORTHO_VIEWS = ["top", "front", "back", "side", "side_west"] as const;
export type IsoView = (typeof ISO_VIEWS)[number];
export type OrthoView = (typeof ORTHO_VIEWS)[number];
export type View = IsoView | OrthoView | "cutaway" | "layer";
/** Straight-on view of one outside wall. */
export const isElevation = (v: View): boolean => v === "front" || v === "back" || v === "side" || v === "side_west";
export type Face = "up" | "down" | "north" | "south" | "east" | "west";

/** A door or other 1x2 spot to outline on a plan view. */
export interface Mark {
  readonly pos: Vec3;
  readonly label: string;
}

export interface RenderOptions {
  readonly view: View;
  readonly size?: number; // longest edge in pixels, 256..1536, default 768; the image is cropped to the build
  readonly cutY?: number;
  readonly layerY?: number;
  readonly grid?: boolean; // default true
  readonly labels?: boolean; // default true
  /** Outlined on top of everything, even when a block hides them. */
  readonly marks?: readonly Mark[];
  /** Where this draft sits in a bigger one: axis labels then show coordinates of the bigger one. */
  readonly origin?: Vec3;
}

export interface Projection {
  readonly view: View;
  readonly u: number; // integer pixels per block
  readonly width: number; // image size, at most the requested size on each edge
  readonly height: number;
  project(x: number, y: number, z: number): readonly [sx: number, sy: number];
  /** Larger = nearer the camera, for painter's sort. */
  depth(x: number, y: number, z: number): number;
  readonly visibleFaces: readonly Face[];
}

type Coef = readonly [x: number, y: number, z: number];
interface ViewDef {
  readonly sx: Coef; // screen x = u * dot(sx, xyz)
  readonly sy: Coef; // screen y (down) = u * dot(sy, xyz)
  readonly depth: Coef; // direction toward the camera
  readonly faces: readonly Face[];
}

// Spec VB-4 section 4.3 projection table; coefficients are per block (times u).
const DEFS = {
  iso_se: { sx: [1, 0, -1], sy: [0.5, -1, 0.5], depth: [1, 1, 1], faces: ["up", "south", "east"] },
  iso_sw: { sx: [1, 0, 1], sy: [-0.5, -1, 0.5], depth: [-1, 1, 1], faces: ["up", "south", "west"] },
  iso_nw: { sx: [-1, 0, 1], sy: [-0.5, -1, -0.5], depth: [-1, 1, -1], faces: ["up", "north", "west"] },
  iso_ne: { sx: [-1, 0, -1], sy: [0.5, -1, -0.5], depth: [1, 1, -1], faces: ["up", "north", "east"] },
  top: { sx: [1, 0, 0], sy: [0, 0, 1], depth: [0, 1, 0], faces: ["up"] },
  front: { sx: [1, 0, 0], sy: [0, -1, 0], depth: [0, 0, 1], faces: ["south"] },
  back: { sx: [-1, 0, 0], sy: [0, -1, 0], depth: [0, 0, -1], faces: ["north"] },
  side: { sx: [0, 0, -1], sy: [0, -1, 0], depth: [1, 0, 0], faces: ["east"] },
  side_west: { sx: [0, 0, 1], sy: [0, -1, 0], depth: [-1, 0, 0], faces: ["west"] },
} as const satisfies Record<IsoView | OrthoView, ViewDef>;

const MARGIN_PCT = 88;

function defFor(view: View): ViewDef {
  if (view === "cutaway") return DEFS.iso_se;
  if (view === "layer") return DEFS.top;
  return DEFS[view];
}

const dot = (c: Coef, x: number, y: number, z: number): number => c[0] * x + c[1] * y + c[2] * z;
const usableOf = (size: number): number => Math.floor((size * MARGIN_PCT) / 100);

export function makeProjection(view: View, size: Vec3, imageSize: number): Result<Projection> {
  const def = defFor(view);
  const iso = view.startsWith("iso") || view === "cutaway";
  const [w, h, l] = size;

  // Bounding-box extent in blocks (u = 1) over the 8 corners.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const cx of [0, w]) {
    for (const cy of [0, h]) {
      for (const cz of [0, l]) {
        const sx = dot(def.sx, cx, cy, cz);
        const sy = dot(def.sy, cx, cy, cz);
        minX = Math.min(minX, sx);
        maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy);
        maxY = Math.max(maxY, sy);
      }
    }
  }
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const span = Math.max(spanX, spanY);
  const minU = iso ? 2 : 1;

  let u = Math.floor(usableOf(imageSize) / span);
  if (iso) u -= u % 2;
  if (!(u >= minU)) {
    let fit = Math.ceil((minU * span * 100) / MARGIN_PCT);
    while (usableOf(fit) < minU * span) fit++;
    return fail(
      "too_large",
      `Draft ${w}x${h}x${l} does not fit a ${imageSize}px ${view} render at >= ${minU}px per block. ` +
        `Use size >= ${fit}, a smaller draft region, or an orthographic view.`,
    );
  }

  // Crop to the build: the same margin all round instead of a square canvas.
  const margin = Math.floor((imageSize - usableOf(imageSize)) / 2);
  const offX = margin - minX * u;
  const offY = margin - minY * u;
  const projection: Projection = {
    view,
    u,
    width: spanX * u + 2 * margin,
    height: spanY * u + 2 * margin,
    project: (x, y, z) => [
      Math.round(u * dot(def.sx, x, y, z)) + offX,
      Math.round(u * dot(def.sy, x, y, z)) + offY,
    ],
    depth: (x, y, z) => dot(def.depth, x, y, z),
    visibleFaces: def.faces,
  };
  return ok(projection);
}
