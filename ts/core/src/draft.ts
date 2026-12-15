import type { Registry } from "./registry.js";
import { decodeNbt, encodeNbt, nbt, type NbtCompound } from "./schem/nbt.js";
import { formatState, parseState } from "./state.js";
import { fail, ok, type BlockState, type OpResult, type Result, type Vec3 } from "./types.js";

/** Cap for new drafts per axis [x, y, z]. */
export const MAX_SIZE: Vec3 = [256, 192, 256];
/** Cap for loaded drafts (.schem files, deserialized JSON); generation ops keep MAX_SIZE. */
export const LOAD_MAX_SIZE = 256;

const AIR_ID = "minecraft:air";
const AIR: BlockState = { id: AIR_ID, props: {} };

/** Append-only table of the distinct states a draft uses; cell value 0 is always air. */
interface StateTable {
  readonly states: BlockState[];
  readonly keys: string[];
  readonly index: Map<string, number>;
  /** Fast path: BlockState objects are treated as immutable, so identity -> index is safe. */
  readonly byObject: WeakMap<BlockState, number>;
}

/** A saved grid + palette. Indices point into the owning draft's append-only state table. */
interface Snapshot {
  readonly cells: Uint16Array;
  readonly palette: Readonly<Record<string, string>>;
}

/** Block entity data kept from a loaded file; `block` is the block id the cell held at load. */
export interface BlockEntity {
  readonly block: string;
  readonly id: string;
  readonly data: NbtCompound;
}

export interface Draft {
  readonly id: string; // caller-supplied; core never generates randomness
  readonly name: string;
  readonly size: Vec3; // each axis 1..MAX_SIZE[axis]
  palette: Record<string, string>; // role (no "@") -> canonical state key
  /** @internal use the functions below; cell index = x + z*W + y*W*L. */
  cells: Uint16Array;
  /** @internal */
  table: StateTable;
  /** @internal */
  readonly checkpoints: Map<string, Snapshot>;
  /** Load-time data keyed "x,y,z"; immutable and shared by reference, never part of snapshots. */
  readonly blockEntities: ReadonlyMap<string, BlockEntity>;
  /** @internal */
  readonly reg: Registry;
}

function newTable(): StateTable {
  const table: StateTable = { states: [], keys: [], index: new Map(), byObject: new WeakMap() };
  table.states.push(AIR);
  table.keys.push(AIR_ID);
  table.index.set(AIR_ID, 0);
  return table;
}

function copyTable(t: StateTable): StateTable {
  return {
    states: [...t.states],
    keys: [...t.keys],
    index: new Map(t.index),
    byObject: new WeakMap(),
  };
}

function intern(d: Draft, s: BlockState): number {
  const t = d.table;
  const hit = t.byObject.get(s);
  if (hit !== undefined) return hit;
  const key = formatState(s, d.reg);
  let i = t.index.get(key);
  if (i === undefined) {
    i = t.states.length;
    if (i > 0xffff) throw new Error("draft uses more than 65536 distinct block states");
    t.states.push(s);
    t.keys.push(key);
    t.index.set(key, i);
  }
  t.byObject.set(s, i);
  return i;
}

function cellIndex(d: Draft, p: Vec3): number {
  return p[0] + p[2] * d.size[0] + p[1] * d.size[0] * d.size[2];
}

/** True when p is an integer cell inside the draft. */
export function inBounds(d: Draft, p: Vec3): boolean {
  return p.every((c, i) => Number.isInteger(c) && c >= 0 && c < (d.size[i] ?? 0));
}

/** Air outside the draft (so neighbour lookups need no bounds check). */
export function getBlock(d: Draft, p: Vec3): BlockState {
  return inBounds(d, p) ? (d.table.states[d.cells[cellIndex(d, p)] ?? 0] ?? AIR) : AIR;
}

/** Canonical state key at p without allocating; `minecraft:air` outside the draft. */
export function getKey(d: Draft, p: Vec3): string {
  return inBounds(d, p) ? (d.table.keys[d.cells[cellIndex(d, p)] ?? 0] ?? AIR_ID) : AIR_ID;
}

/** Callers bounds-check with `inBounds`; an out-of-range write is a programmer error. */
export function setBlock(d: Draft, p: Vec3, s: BlockState): void {
  if (!inBounds(d, p)) throw new Error(`setBlock out of bounds: ${p.join(",")}`);
  d.cells[cellIndex(d, p)] = intern(d, s);
}

/** Visits every cell in x + z*W + y*W*L order (x fastest) with its canonical key. */
export function forEachCell(
  d: Draft,
  fn: (x: number, y: number, z: number, key: string) => void,
): void {
  const [W, H, L] = d.size;
  const { cells, table } = d;
  let i = 0;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) fn(x, y, z, table.keys[cells[i++] ?? 0] ?? AIR_ID);
    }
  }
}

function checkSize(size: Vec3, maxSize: Vec3 | number): Result<void> {
  for (const [i, n] of size.entries()) {
    const axis = "xyz"[i];
    const max = typeof maxSize === "number" ? maxSize : (maxSize[i] ?? 0);
    if (!Number.isInteger(n) || n < 1) {
      return fail("bad_params", `size ${axis} must be an integer from 1 to ${max} (got ${n}).`);
    }
    if (n > max) {
      return fail("too_large", `size ${axis} is ${n}; the maximum is ${max}. Split the build into parts.`);
    }
  }
  return ok(undefined);
}

function normalizePalette(
  palette: Readonly<Record<string, string>>,
  reg: Registry,
): Result<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [rawRole, text] of Object.entries(palette)) {
    const role = rawRole.startsWith("@") ? rawRole.slice(1) : rawRole;
    if (role === "") return fail("bad_params", "Palette role names must not be empty.");
    const s = parseState(text, reg);
    if (!s.ok) return fail(s.error.code, `Palette @${role}: ${s.error.message}`, s.error.allowed);
    out[role] = formatState(s.value, reg);
  }
  return ok(out);
}

export function createDraft(
  id: string,
  name: string,
  size: Vec3,
  palette: Readonly<Record<string, string>>,
  reg: Registry,
  maxSize: Vec3 | number = MAX_SIZE,
): Result<Draft> {
  const sz = checkSize(size, maxSize);
  if (!sz.ok) return sz;
  const pal = normalizePalette(palette, reg);
  if (!pal.ok) return pal;
  return ok({
    id,
    name,
    size: [size[0], size[1], size[2]],
    palette: pal.value,
    cells: new Uint16Array(size[0] * size[1] * size[2]),
    table: newTable(),
    checkpoints: new Map(),
    blockEntities: new Map(),
    reg,
  });
}

/**
 * A loaded draft: `slots[i]` indexes `states` for each cell (x + z*W + y*W*L); `slots` is consumed.
 * Unlike createDraft it accepts sizes up to LOAD_MAX_SIZE.
 */
export function draftFromGrid(
  id: string,
  name: string,
  size: Vec3,
  states: readonly BlockState[],
  slots: Uint16Array,
  blockEntities: ReadonlyMap<string, BlockEntity>,
  reg: Registry,
): Result<Draft> {
  const made = createDraft(id, name, size, {}, reg, LOAD_MAX_SIZE);
  if (!made.ok) return made;
  const d = made.value;
  if (slots.length !== d.cells.length) return fail("bad_params", "Grid does not match the draft size.");
  const remap = states.map((s) => intern(d, s));
  for (let i = 0; i < slots.length; i++) slots[i] = remap[slots[i] ?? 0] ?? 0;
  d.cells = slots;
  return ok({ ...d, blockEntities });
}

/** `@role` via the palette, otherwise a literal block state. */
export function resolveRef(d: Draft, ref: string, reg: Registry): Result<BlockState> {
  const text = ref.trim();
  if (!text.startsWith("@")) return parseState(text, reg);
  const role = text.slice(1);
  const key = Object.hasOwn(d.palette, role) ? d.palette[role] : undefined;
  if (key === undefined) {
    const roles = Object.keys(d.palette);
    return fail(
      "unknown_role",
      roles.length > 0
        ? `Unknown role "@${role}". Defined roles: ${roles.map((r) => `@${r}`).join(", ")}.`
        : `Unknown role "@${role}". This draft defines no roles; use a literal block or define the palette first.`,
      roles,
    );
  }
  return parseState(key, reg);
}

/** The box between two corners (any order), clipped to the draft, as a new draft whose origin is the box's minimum corner. */
export function cropDraft(d: Draft, a: Vec3, b: Vec3): Result<{ draft: Draft; origin: Vec3 }> {
  const lo = [0, 1, 2].map((i) => Math.max(0, Math.min(a[i] ?? 0, b[i] ?? 0)));
  const hi = [0, 1, 2].map((i) => Math.min((d.size[i] ?? 1) - 1, Math.max(a[i] ?? 0, b[i] ?? 0)));
  const [x0 = 0, y0 = 0, z0 = 0] = lo;
  const [x1 = 0, y1 = 0, z1 = 0] = hi;
  if (x1 < x0 || y1 < y0 || z1 < z0) return fail("out_of_bounds", "The region does not overlap the draft.");
  const size: Vec3 = [x1 - x0 + 1, y1 - y0 + 1, z1 - z0 + 1];
  const [W, , L] = d.size;
  const [w, h, l] = size;
  const cells = new Uint16Array(w * h * l);
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < l; z++) {
      const src = x0 + (z0 + z) * W + (y0 + y) * W * L;
      cells.set(d.cells.subarray(src, src + w), z * w + y * w * l);
    }
  }
  const draft: Draft = { ...cloneDraft(d), size, cells, checkpoints: new Map(), blockEntities: new Map() };
  return ok({ draft, origin: [x0, y0, z0] });
}

export function cloneDraft(d: Draft): Draft {
  return {
    id: d.id,
    name: d.name,
    size: d.size,
    palette: { ...d.palette },
    cells: d.cells.slice(),
    table: copyTable(d.table),
    checkpoints: new Map(d.checkpoints), // snapshots are immutable
    blockEntities: d.blockEntities,
    reg: d.reg,
  };
}

/** Saves grid and palette under `name` (replacing a checkpoint of the same name). */
export function checkpoint(d: Draft, name: string): void {
  d.checkpoints.set(name, { cells: d.cells.slice(), palette: { ...d.palette } });
}

/** Restores grid and palette from a checkpoint; the checkpoint itself is kept. */
export function revert(d: Draft, name: string): Result<void> {
  const snap = d.checkpoints.get(name);
  if (!snap) return unknownCheckpoint(d, name);
  d.cells = snap.cells.slice();
  d.palette = { ...snap.palette };
  return ok(undefined);
}

export function listCheckpoints(d: Draft): string[] {
  return [...d.checkpoints.keys()];
}

function unknownCheckpoint(d: Draft, name: string): Result<never> {
  const names = listCheckpoints(d);
  return fail(
    "unknown_checkpoint",
    names.length > 0
      ? `No checkpoint "${name}". Existing checkpoints: ${names.join(", ")}.`
      : `No checkpoint "${name}"; this draft has none. Create one with checkpoint first.`,
    names,
  );
}

/** A standalone draft holding a checkpoint's grid and palette (for diff). */
export function checkpointDraft(d: Draft, name: string): Result<Draft> {
  const snap = d.checkpoints.get(name);
  if (!snap) return unknownCheckpoint(d, name);
  return ok({
    ...cloneDraft(d),
    palette: { ...snap.palette },
    cells: snap.cells.slice(),
    checkpoints: new Map(),
  });
}

/** Runs fn on a clone and commits it to d only when fn returns ok. */
export function transact(d: Draft, fn: (work: Draft) => Result<OpResult>): Result<OpResult> {
  const work = cloneDraft(d);
  const r = fn(work);
  if (!r.ok) return r;
  d.cells = work.cells;
  d.table = work.table;
  d.palette = work.palette;
  d.checkpoints.clear();
  for (const [k, v] of work.checkpoints) d.checkpoints.set(k, v);
  return r;
}

// ---- serialization ----

export interface DraftJson {
  readonly id: string;
  readonly name: string;
  readonly size: readonly [number, number, number];
  readonly palette: Readonly<Record<string, string>>;
  /** Canonical keys; index 0 is minecraft:air. */
  readonly states: readonly string[];
  /** Run-length pairs [stateIndex, count] in x + z*W + y*W*L order. */
  readonly cells: readonly (readonly [number, number])[];
  readonly checkpoints: Readonly<
    Record<string, { readonly palette: Readonly<Record<string, string>>; readonly cells: readonly (readonly [number, number])[] }>
  >;
  /** Base64 of an uncompressed NBT compound { "x,y,z": { block, id, data } }; absent = none. */
  readonly blockEntities?: string;
}

function encodeBlockEntities(m: ReadonlyMap<string, BlockEntity>): string {
  const root = nbt.compound(
    Object.fromEntries(
      [...m].map(([k, e]) => [k, nbt.compound({ block: nbt.string(e.block), id: nbt.string(e.id), data: e.data })]),
    ),
  );
  return Buffer.from(encodeNbt("", root)).toString("base64");
}

function decodeBlockEntities(text: unknown, size: Vec3): Result<Map<string, BlockEntity>> {
  const bad = (why: string): Result<never> => fail("bad_params", `blockEntities: ${why}`);
  if (typeof text !== "string") return bad("expected a base64 string.");
  const dec = decodeNbt(new Uint8Array(Buffer.from(text, "base64")));
  if (!dec.ok) return bad(dec.error.message);
  const out = new Map<string, BlockEntity>();
  for (const [key, v] of Object.entries(dec.value.root.value)) {
    const c = v.type === "compound" ? v.value : undefined;
    const block = c?.["block"];
    const id = c?.["id"];
    const data = c?.["data"];
    const at = /^(\d+),(\d+),(\d+)$/.exec(key)?.slice(1).map(Number);
    if (block?.type !== "string" || id?.type !== "string" || data?.type !== "compound" || at?.length !== 3 || at.some((n, i) => n >= (size[i] ?? 0))) {
      return bad(`bad entry "${key}".`);
    }
    out.set(key, { block: block.value, id: id.value, data });
  }
  return ok(out);
}

function encodeRuns(cells: Uint16Array): [number, number][] {
  const runs: [number, number][] = [];
  for (const c of cells) {
    const last = runs[runs.length - 1];
    if (last && last[0] === c) last[1]++;
    else runs.push([c, 1]);
  }
  return runs;
}

export function serializeDraft(d: Draft): DraftJson {
  return {
    id: d.id,
    name: d.name,
    size: [d.size[0], d.size[1], d.size[2]],
    palette: { ...d.palette },
    states: [...d.table.keys],
    cells: encodeRuns(d.cells),
    checkpoints: Object.fromEntries(
      [...d.checkpoints].map(([k, s]) => [k, { palette: { ...s.palette }, cells: encodeRuns(s.cells) }]),
    ),
    ...(d.blockEntities.size > 0 ? { blockEntities: encodeBlockEntities(d.blockEntities) } : {}),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringMap(v: unknown): v is Record<string, string> {
  return isRecord(v) && Object.values(v).every((x) => typeof x === "string");
}

function decodeRuns(v: unknown, total: number, stateCount: number, what: string): Result<Uint16Array> {
  if (!Array.isArray(v)) return fail("bad_params", `${what}: cells must be an array of [stateIndex, count].`);
  const out = new Uint16Array(total);
  let pos = 0;
  for (const run of v as unknown[]) {
    if (!Array.isArray(run) || run.length !== 2) return fail("bad_params", `${what}: bad run, expected [stateIndex, count].`);
    const [s, n] = run as unknown[];
    if (typeof s !== "number" || typeof n !== "number" || !Number.isInteger(s) || !Number.isInteger(n) || s < 0 || s >= stateCount || n < 1) {
      return fail("bad_params", `${what}: bad run [${String(s)}, ${String(n)}].`);
    }
    if (pos + n > total) return fail("bad_params", `${what}: runs cover more than ${total} cells.`);
    out.fill(s, pos, pos + n);
    pos += n;
  }
  if (pos !== total) return fail("bad_params", `${what}: runs cover ${pos} cells, expected ${total}.`);
  return ok(out);
}

export function deserializeDraft(json: unknown, reg: Registry): Result<Draft> {
  if (
    !isRecord(json) ||
    typeof json["id"] !== "string" ||
    typeof json["name"] !== "string" ||
    !Array.isArray(json["size"]) ||
    json["size"].length !== 3 ||
    !json["size"].every((n: unknown) => typeof n === "number") ||
    !isStringMap(json["palette"]) ||
    !Array.isArray(json["states"]) ||
    !json["states"].every((s: unknown) => typeof s === "string") ||
    !isRecord(json["checkpoints"])
  ) {
    return fail("bad_params", "Not a serialized draft: expected id, name, size, palette, states, cells, checkpoints.");
  }
  const [w, h, l] = json["size"];
  const d = createDraft(json["id"], json["name"], [w ?? 0, h ?? 0, l ?? 0], json["palette"], reg, LOAD_MAX_SIZE);
  if (!d.ok) return d;
  const entities = json["blockEntities"] === undefined ? undefined : decodeBlockEntities(json["blockEntities"], d.value.size);
  if (entities && !entities.ok) return entities;
  const keys = json["states"];
  if (keys[0] !== AIR_ID) return fail("bad_params", `states[0] must be ${AIR_ID}.`);
  for (const key of keys.slice(1)) {
    const s = parseState(key, reg);
    if (!s.ok) return fail(s.error.code, `states: ${s.error.message}`, s.error.allowed);
    intern(d.value, s.value);
  }
  if (d.value.table.keys.length !== keys.length) return fail("bad_params", "states must be distinct canonical keys.");
  const total = (w ?? 0) * (h ?? 0) * (l ?? 0);
  const cells = decodeRuns(json["cells"], total, keys.length, "cells");
  if (!cells.ok) return cells;
  d.value.cells = cells.value;
  for (const [name, snap] of Object.entries(json["checkpoints"])) {
    if (!isRecord(snap) || !isStringMap(snap["palette"])) return fail("bad_params", `checkpoint "${name}": expected { palette, cells }.`);
    const pal = normalizePalette(snap["palette"], reg);
    if (!pal.ok) return pal;
    const sc = decodeRuns(snap["cells"], total, keys.length, `checkpoint "${name}"`);
    if (!sc.ok) return sc;
    d.value.checkpoints.set(name, { cells: sc.value, palette: pal.value });
  }
  return ok(entities ? { ...d.value, blockEntities: entities.value } : d.value);
}
