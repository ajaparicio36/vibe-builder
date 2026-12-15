import { inBounds, resolveRef, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import {
  fail,
  ok,
  type Axis,
  type BlockState,
  type PlaceFacing,
  type Region,
  type Result,
  type Vec3,
} from "../types.js";

// ---- input shapes: mirror spec/tools.json minus `draft` (a test compares the keys) ----

/** A block state in command syntax, or a palette role written `@role`. */
export type BlockRef = string;

export interface SetBlocksEntry {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly state: BlockRef;
}
export interface SetBlocksInput {
  readonly entries: readonly SetBlocksEntry[];
}

export const FILL_MODES = ["solid", "hollow", "outline", "walls"] as const;
export type FillMode = (typeof FILL_MODES)[number];
export interface FillInput {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly block: BlockRef;
  readonly mode: FillMode;
}

export interface ReplaceInput {
  readonly region?: Region;
  readonly from: BlockRef;
  readonly to: BlockRef;
}

export const SHAPE_KINDS = ["line", "cylinder", "sphere", "dome", "arch"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];
export interface ShapeParams {
  readonly from?: Vec3;
  readonly to?: Vec3;
  readonly center?: Vec3;
  readonly radius?: number;
  readonly height?: number;
  readonly axis?: Axis;
  readonly hollow?: boolean;
}
export interface ShapeInput {
  readonly kind: ShapeKind;
  readonly block: BlockRef;
  readonly params: ShapeParams;
}

export const ROOF_STYLES = ["gable", "hip", "shed", "flat"] as const;
export type RoofStyle = (typeof ROOF_STYLES)[number];
export interface RoofInput {
  readonly region: Region;
  readonly style: RoofStyle;
  readonly stairs: BlockRef;
  readonly slab?: BlockRef;
  readonly overhang?: number;
  readonly axis?: "x" | "z";
}

export const PLACE_FEATURES = ["door", "bed", "window", "ladder", "stairs_run", "light"] as const;
export type PlaceFeature = (typeof PLACE_FEATURES)[number];
export interface PlaceParams {
  readonly hinge?: "left" | "right";
  readonly width?: number;
  readonly height?: number;
  readonly sill?: BlockRef;
  readonly glass?: "block" | "pane";
  readonly length?: number;
  readonly mount?: "floor" | "wall" | "ceiling";
}
export interface PlaceInput {
  readonly feature: PlaceFeature;
  readonly at: Vec3;
  readonly facing?: PlaceFacing;
  readonly block?: BlockRef;
  readonly params?: PlaceParams;
}

export const TRANSFORM_ACTIONS = ["copy", "move", "mirror", "rotate"] as const;
export type TransformAction = (typeof TRANSFORM_ACTIONS)[number];
export interface TransformInput {
  readonly region: Region;
  readonly action: TransformAction;
  readonly to?: Vec3;
  readonly axis?: "x" | "z";
  readonly turns?: 1 | 2 | 3;
}

export interface ClearInput {
  readonly region: Region;
}

/** Op name -> input shape. */
export interface OpInputs {
  readonly set_blocks: SetBlocksInput;
  readonly fill: FillInput;
  readonly replace: ReplaceInput;
  readonly shape: ShapeInput;
  readonly roof: RoofInput;
  readonly place: PlaceInput;
  readonly transform: TransformInput;
  readonly clear: ClearInput;
}
export type OpName = keyof OpInputs;

/** One draft-changing op for apply_ops: the tool's fields plus `op` set to its name. */
export type Op = { [K in OpName]: { readonly op: K } & OpInputs[K] }[OpName];

/** Top-level input keys per op (tools.json properties minus `draft`). */
export const OP_KEYS = {
  set_blocks: ["entries"],
  fill: ["from", "to", "block", "mode"],
  replace: ["region", "from", "to"],
  shape: ["kind", "block", "params"],
  roof: ["region", "style", "stairs", "slab", "overhang", "axis"],
  place: ["feature", "at", "facing", "block", "params"],
  transform: ["region", "action", "to", "axis", "turns"],
  clear: ["region"],
} as const satisfies { readonly [K in OpName]: readonly (keyof OpInputs[K])[] };

export const OP_NAMES = Object.keys(OP_KEYS) as OpName[];

// ---- runtime boundary guard (MCP input arrives as unknown) ----

type Spec =
  | { readonly t: "int" }
  | { readonly t: "bool" }
  | { readonly t: "str" }
  | { readonly t: "enum"; readonly v: readonly (string | number)[] }
  | { readonly t: "vec3" }
  | { readonly t: "region" }
  | { readonly t: "entries" }
  | { readonly t: "obj"; readonly fields: Fields };
interface Field {
  readonly spec: Spec;
  readonly req: boolean;
}
type Fields = Readonly<Record<string, Field>>;

const req = (spec: Spec): Field => ({ spec, req: true });
const opt = (spec: Spec): Field => ({ spec, req: false });
const INT: Spec = { t: "int" };
const STR: Spec = { t: "str" };
const VEC: Spec = { t: "vec3" };
const REGION: Spec = { t: "region" };
const en = (v: readonly (string | number)[]): Spec => ({ t: "enum", v });

const SCHEMA = {
  set_blocks: { entries: req({ t: "entries" }) },
  fill: { from: req(VEC), to: req(VEC), block: req(STR), mode: req(en(FILL_MODES)) },
  replace: { region: opt(REGION), from: req(STR), to: req(STR) },
  shape: {
    kind: req(en(SHAPE_KINDS)),
    block: req(STR),
    params: req({
      t: "obj",
      fields: {
        from: opt(VEC),
        to: opt(VEC),
        center: opt(VEC),
        radius: opt(INT),
        height: opt(INT),
        axis: opt(en(["x", "y", "z"])),
        hollow: opt({ t: "bool" }),
      },
    }),
  },
  roof: {
    region: req(REGION),
    style: req(en(ROOF_STYLES)),
    stairs: req(STR),
    slab: opt(STR),
    overhang: opt(INT),
    axis: opt(en(["x", "z"])),
  },
  place: {
    feature: req(en(PLACE_FEATURES)),
    at: req(VEC),
    facing: opt(en(["north", "east", "south", "west", "outward", "inward"])),
    block: opt(STR),
    params: opt({
      t: "obj",
      fields: {
        hinge: opt(en(["left", "right"])),
        width: opt(INT),
        height: opt(INT),
        sill: opt(STR),
        glass: opt(en(["block", "pane"])),
        length: opt(INT),
        mount: opt(en(["floor", "wall", "ceiling"])),
      },
    }),
  },
  transform: {
    region: req(REGION),
    action: req(en(TRANSFORM_ACTIONS)),
    to: opt(VEC),
    axis: opt(en(["x", "z"])),
    turns: opt(en([1, 2, 3])),
  },
  clear: { region: req(REGION) },
} as const satisfies { readonly [K in OpName]: Fields };

const MAX_ENTRIES = 4096;
const ENTRY_FIELDS: Fields = { x: req(INT), y: req(INT), z: req(INT), state: req(STR) };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function show(v: unknown): string {
  return JSON.stringify(v) ?? String(v);
}

/** Returns an error message naming the field path, or undefined when v matches. */
function check(v: unknown, spec: Spec, path: string): string | undefined {
  switch (spec.t) {
    case "int":
      return Number.isInteger(v) ? undefined : `${path} must be an integer (got ${show(v)}).`;
    case "bool":
      return typeof v === "boolean" ? undefined : `${path} must be true or false (got ${show(v)}).`;
    case "str":
      return typeof v === "string" ? undefined : `${path} must be a string (got ${show(v)}).`;
    case "enum":
      return spec.v.some((x) => x === v) ? undefined : `${path} must be one of ${spec.v.join(", ")} (got ${show(v)}).`;
    case "vec3": {
      if (!Array.isArray(v) || v.length !== 3) return `${path} must be an array of three integers [x, y, z] (got ${show(v)}).`;
      for (const [i, c] of v.entries()) {
        if (!Number.isInteger(c)) return `${path}[${i}] must be an integer (got ${show(c)}).`;
      }
      return undefined;
    }
    case "region": {
      if (!isRecord(v)) return `${path} must be an object { from: [x,y,z], to: [x,y,z] } (got ${show(v)}).`;
      return checkFields(v, { from: req(VEC), to: req(VEC) }, path);
    }
    case "entries": {
      if (!Array.isArray(v) || v.length === 0) return `${path} must be a non-empty array of { x, y, z, state }.`;
      if (v.length > MAX_ENTRIES) return `${path} has ${v.length} items; the maximum is ${MAX_ENTRIES}. Split it into several calls.`;
      for (const [i, e] of v.entries()) {
        if (!isRecord(e)) return `${path}[${i}] must be an object { x, y, z, state } (got ${show(e)}).`;
        const err = checkFields(e, ENTRY_FIELDS, `${path}[${i}]`);
        if (err) return err;
      }
      return undefined;
    }
    case "obj":
      return isRecord(v) ? checkFields(v, spec.fields, path) : `${path} must be an object (got ${show(v)}).`;
  }
}

function checkFields(obj: Record<string, unknown>, fields: Fields, path: string): string | undefined {
  const at = (k: string): string => (path === "" ? k : `${path}.${k}`);
  for (const k of Object.keys(obj)) {
    if (!Object.hasOwn(fields, k)) return `${at(k)} is not a known field. Allowed: ${Object.keys(fields).join(", ")}.`;
  }
  for (const [k, f] of Object.entries(fields)) {
    const v = obj[k];
    if (v === undefined) {
      if (f.req) return `${at(k)} is required.`;
      continue;
    }
    const err = check(v, f.spec, at(k));
    if (err) return err;
  }
  return undefined;
}

/** Validates an untrusted op object (shape, enums, integer coordinates); range checks stay in the ops. */
export function parseOp(value: unknown): Result<Op> {
  if (!isRecord(value)) return fail("bad_params", `An op must be an object with an "op" field (got ${show(value)}).`);
  const name = value["op"];
  if (typeof name !== "string" || !Object.hasOwn(SCHEMA, name)) {
    return fail("unknown_op", `Unknown op ${show(name)}. Use one of: ${OP_NAMES.join(", ")}.`, OP_NAMES);
  }
  const rest = Object.fromEntries(Object.entries(value).filter(([k]) => k !== "op"));
  const err = checkFields(rest, SCHEMA[name as OpName], "");
  if (err) return fail("bad_params", `${name}: ${err}`);
  // Every field was checked against the schema above, so the structural cast is sound.
  return ok(value as unknown as Op);
}

// ---- helpers shared by the op implementations ----

/** Min/max corners of a region given in any corner order. */
export function normRegion(r: Region): { min: Vec3; max: Vec3 } {
  return {
    min: [Math.min(r.from[0], r.to[0]), Math.min(r.from[1], r.to[1]), Math.min(r.from[2], r.to[2])],
    max: [Math.max(r.from[0], r.to[0]), Math.max(r.from[1], r.to[1]), Math.max(r.from[2], r.to[2])],
  };
}

/** bad_params for non-integer coordinates, out_of_bounds (naming the draft size) outside the draft. */
export function checkPoint(d: Draft, p: Vec3, field: string): Result<void> {
  if (!p.every((c) => Number.isInteger(c))) {
    return fail("bad_params", `${field} must be three integers [x, y, z] (got ${show(p)}).`);
  }
  if (inBounds(d, p)) return ok(undefined);
  const [W, H, L] = d.size;
  return fail(
    "out_of_bounds",
    `${field} [${p.join(",")}] is outside the draft (size ${W}x${H}x${L}; x 0..${W - 1}, y 0..${H - 1}, z 0..${L - 1}).`,
  );
}

/** Checks both corners; returns the normalised box. */
export function checkRegion(d: Draft, r: Region, field: string): Result<{ min: Vec3; max: Vec3 }> {
  const a = checkPoint(d, r.from, `${field}.from`);
  if (!a.ok) return a;
  const b = checkPoint(d, r.to, `${field}.to`);
  if (!b.ok) return b;
  return ok(normRegion(r));
}

/** `resolveRef` with the offending field named in the error. */
export function resolveBlock(d: Draft, ref: string, reg: Registry, field: string): Result<BlockState> {
  const r = resolveRef(d, ref, reg);
  return r.ok ? r : fail(r.error.code, `${field}: ${r.error.message}`, r.error.allowed);
}

/** Visits every cell of the inclusive box, x fastest. */
export function forBox(min: Vec3, max: Vec3, fn: (x: number, y: number, z: number) => void): void {
  for (let y = min[1]; y <= max[1]; y++) {
    for (let z = min[2]; z <= max[2]; z++) {
      for (let x = min[0]; x <= max[0]; x++) fn(x, y, z);
    }
  }
}
