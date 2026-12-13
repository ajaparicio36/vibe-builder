import { LOAD_MAX_SIZE, draftFromGrid, type BlockEntity, type Draft } from "../draft.js";
import { keyId } from "../inspect.js";
import type { Registry } from "../registry.js";
import { parseState } from "../state.js";
import { fail, ok, type BlockState, type ErrorCode, type Result, type Vec3 } from "../types.js";
import { decodeNbt, encodeMutf8, encodeNbt, gunzip, gzip, nbt, type NbtCompound, type NbtValue } from "./nbt.js";

export interface SchemMeta {
  name?: string;
  author?: string;
  /** Milliseconds since the epoch; omitted from the file when absent (core never reads a clock). */
  date?: number;
  prompt?: string;
  generator?: string;
}

const MAX_STRING_BYTES = 0xffff;
const MAX_PALETTE = 65536;
const AIR: BlockState = { id: "minecraft:air", props: {} };

class SchemError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new SchemError(r.error.code, r.error.message);
  return r.value;
}

function isTag<T extends NbtValue["type"]>(v: NbtValue | undefined, type: T): v is Extract<NbtValue, { type: T }> {
  return v?.type === type;
}

// ---------------------------------------------------------------- write

/** Longest prefix of s whose modified UTF-8 form fits the NBT string limit, never splitting a surrogate pair. */
function truncateToFit(s: string): string {
  let bytes = 0;
  let i = 0;
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const w = c !== 0 && c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
    if (bytes + w > MAX_STRING_BYTES) break;
    bytes += w;
  }
  if (i < s.length && i > 0) {
    const last = s.charCodeAt(i - 1);
    if (last >= 0xd800 && last < 0xdc00) i--;
  }
  return s.slice(0, i);
}

function checkString(label: string, s: string): void {
  const n = encodeMutf8(s).length;
  if (n > MAX_STRING_BYTES) {
    throw new SchemError("bad_params", `${label} is ${n} bytes encoded; the limit is ${MAX_STRING_BYTES}.`);
  }
}

function writeInner(d: Draft, reg: Registry, meta: SchemMeta): { bytes: Uint8Array; warnings: string[] } {
  const warnings: string[] = [];
  const [W, H, L] = d.size;
  const { cells } = d;
  const keys = d.table.keys;

  // Palette ids in first-appearance order over x + z*W + y*W*L.
  const idOf = new Int32Array(keys.length).fill(-1);
  const paletteKeys: string[] = [];
  for (const c of cells) {
    if (idOf[c] === -1) {
      idOf[c] = paletteKeys.length;
      paletteKeys.push(keys[c] ?? AIR.id);
    }
  }
  const per = paletteKeys.length > 16384 ? 3 : paletteKeys.length > 128 ? 2 : 1;
  const data = new Uint8Array(cells.length * per);
  let len = 0;
  for (const c of cells) {
    let v = idOf[c] ?? 0;
    while (v >= 0x80) {
      data[len++] = (v & 0x7f) | 0x80;
      v >>>= 7;
    }
    data[len++] = v;
  }

  const entities = [...d.blockEntities]
    .flatMap(([k, e]): [number, NbtCompound][] => {
      const at = /^(\d+),(\d+),(\d+)$/.exec(k)?.slice(1).map(Number);
      const [x, y, z] = at ?? [];
      if (x === undefined || y === undefined || z === undefined || x >= W || y >= H || z >= L) return [];
      const idx = x + z * W + y * W * L;
      if (keyId(keys[cells[idx] ?? 0] ?? AIR.id) !== e.block) return []; // cell changed since load
      return [
        [
          idx,
          nbt.compound({ Pos: nbt.intArray(Int32Array.of(x, y, z)), Id: nbt.string(e.id), Data: e.data }),
        ],
      ];
    })
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => c);

  const name = meta.name ?? d.name;
  const generator = meta.generator ?? "vibe-builder";
  checkString("meta.name", name);
  checkString("meta.generator", generator);
  const metadata: Record<string, NbtValue> = { Name: nbt.string(name), RequiredMods: nbt.list("string", []) };
  if (meta.author !== undefined) {
    checkString("meta.author", meta.author);
    metadata["Author"] = nbt.string(meta.author);
  }
  if (meta.date !== undefined) {
    if (!Number.isFinite(meta.date)) throw new SchemError("bad_params", "meta.date must be a finite number of milliseconds.");
    metadata["Date"] = nbt.long(BigInt(Math.trunc(meta.date)));
  }
  const vibe: Record<string, NbtValue> = { Generator: nbt.string(generator) };
  if (meta.prompt !== undefined) {
    const prompt = encodeMutf8(meta.prompt).length > MAX_STRING_BYTES ? truncateToFit(meta.prompt) : meta.prompt;
    if (prompt !== meta.prompt) warnings.push(`meta.prompt was truncated to ${prompt.length} characters to fit the NBT string limit.`);
    vibe["Prompt"] = nbt.string(prompt);
  }
  metadata["VibeBuilder"] = nbt.compound(vibe);

  const blocks: Record<string, NbtValue> = {
    Palette: nbt.compound(Object.fromEntries(paletteKeys.map((k, i) => [k, nbt.int(i)]))),
    Data: nbt.byteArray(data.slice(0, len)),
  };
  if (entities.length > 0) blocks["BlockEntities"] = nbt.list("compound", entities);

  const root = nbt.compound({
    Schematic: nbt.compound({
      Version: nbt.int(3),
      DataVersion: nbt.int(reg.dataVersion),
      Width: nbt.short(W),
      Height: nbt.short(H),
      Length: nbt.short(L),
      Offset: nbt.intArray(new Int32Array(3)),
      Metadata: nbt.compound(metadata),
      Blocks: nbt.compound(blocks),
    }),
  });
  return { bytes: gzip(encodeNbt("", root)), warnings };
}

/** Gzipped Sponge v3 .schem. Same draft and meta give identical bytes; no clock is read. */
export function writeSchem(
  d: Draft,
  reg: Registry,
  meta: SchemMeta = {},
): Result<{ bytes: Uint8Array; warnings: string[] }> {
  try {
    return ok(writeInner(d, reg, meta));
  } catch (e) {
    if (e instanceof SchemError) return fail(e.code, e.message);
    return fail("bad_params", "The draft could not be written as a schematic.");
  }
}

// ---------------------------------------------------------------- read

function child(c: NbtCompound, key: string, what: string): NbtCompound {
  const v = c.value[key];
  if (!isTag(v, "compound")) throw new SchemError("bad_params", `The schematic is missing the ${what} compound.`);
  return v;
}

function intTag(c: NbtCompound, key: string): number {
  const v = c.value[key];
  if (isTag(v, "int") || isTag(v, "short") || isTag(v, "byte")) return v.value;
  throw new SchemError("bad_params", `The schematic is missing the ${key} number.`);
}

function dimension(c: NbtCompound, key: string): number {
  const n = intTag(c, key) & 0xffff;
  if (n === 0) throw new SchemError("bad_params", `${key} must not be zero.`);
  if (n > LOAD_MAX_SIZE) {
    throw new SchemError("too_large", `${key} is ${n}; the maximum for a loaded schematic is ${LOAD_MAX_SIZE}.`);
  }
  return n;
}

function stateOf(key: string, reg: Registry): BlockState | undefined {
  const at = key.indexOf("[");
  if (!reg.has(at < 0 ? key : key.slice(0, at))) return undefined;
  const r = parseState(key, reg);
  return r.ok ? r.value : undefined;
}

/** Unsigned LEB128 varints into palette slots; the count must equal `total`. */
function decodeData(data: Uint8Array, total: number, slotOf: Int32Array, slotCount: number): { slots: Uint16Array; counts: Uint32Array } {
  if (data.length < total) {
    // Every entry takes at least one byte, so refuse before allocating the grid.
    throw new SchemError("bad_params", `Blocks.Data holds at most ${data.length} entries; the size needs ${total}.`);
  }
  const slots = new Uint16Array(total);
  const counts = new Uint32Array(slotCount);
  let n = 0;
  let pos = 0;
  while (pos < data.length) {
    let v = 0;
    let shift = 0;
    for (let b = 0x80, used = 0; b & 0x80; used++) {
      if (pos >= data.length) throw new SchemError("bad_params", "Blocks.Data ends in the middle of a varint.");
      if (used === 5) throw new SchemError("bad_params", "Blocks.Data holds a varint longer than 5 bytes.");
      b = data[pos++] ?? 0;
      v += (b & 0x7f) * 2 ** shift;
      shift += 7;
    }
    if (n < total) {
      const slot = v < slotOf.length ? (slotOf[v] ?? -1) : -1;
      if (slot < 0) throw new SchemError("bad_params", `Blocks.Data uses palette index ${v}, which is not in Blocks.Palette.`);
      slots[n] = slot;
      counts[slot] = (counts[slot] ?? 0) + 1;
    }
    n++;
  }
  if (n !== total) {
    throw new SchemError("bad_params", `Blocks.Data holds ${n} entries; the size needs ${total} (expected ${total}, got ${n}).`);
  }
  return { slots, counts };
}

function readEntities(
  list: NbtValue | undefined,
  v3: boolean,
  size: Vec3,
  blockAt: (idx: number) => string,
): { entities: Map<string, BlockEntity>; skipped: number; total: number } {
  const entities = new Map<string, BlockEntity>();
  if (list === undefined) return { entities, skipped: 0, total: 0 };
  if (!isTag(list, "list")) throw new SchemError("bad_params", "BlockEntities must be a list.");
  let skipped = 0;
  for (const el of list.value) {
    if (!isTag(el, "compound")) {
      skipped++;
      continue;
    }
    const pos = el.value["Pos"];
    const id = el.value["Id"];
    const [x, y, z] = isTag(pos, "intArray") && pos.value.length === 3 ? pos.value : [];
    if (!isTag(id, "string") || x === undefined || y === undefined || z === undefined) {
      skipped++;
      continue;
    }
    if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) {
      skipped++;
      continue;
    }
    const block = blockAt(x + z * size[0] + y * size[0] * size[2]);
    let data: NbtCompound;
    if (v3) {
      const d = el.value["Data"];
      if (d !== undefined && !isTag(d, "compound")) {
        skipped++;
        continue;
      }
      data = d ?? nbt.compound({});
    } else {
      const rest: Record<string, NbtValue> = Object.create(null) as Record<string, NbtValue>;
      for (const k of Object.keys(el.value)) if (k !== "Pos" && k !== "Id") rest[k] = el.value[k] as NbtValue;
      data = nbt.compound(rest);
    }
    if (block === AIR.id) {
      skipped++;
      continue;
    }
    entities.set(`${x},${y},${z}`, { block, id: id.value, data });
  }
  return { entities, skipped, total: list.value.length };
}

function readMeta(s: NbtCompound): SchemMeta {
  const meta: SchemMeta = {};
  const md = s.value["Metadata"];
  if (!isTag(md, "compound")) return meta;
  const name = md.value["Name"];
  const author = md.value["Author"];
  const date = md.value["Date"];
  const vibe = md.value["VibeBuilder"];
  if (isTag(name, "string")) meta.name = name.value;
  if (isTag(author, "string")) meta.author = author.value;
  if (isTag(date, "long")) meta.date = Number(date.value);
  if (isTag(vibe, "compound")) {
    const prompt = vibe.value["Prompt"];
    const generator = vibe.value["Generator"];
    if (isTag(prompt, "string")) meta.prompt = prompt.value;
    if (isTag(generator, "string")) meta.generator = generator.value;
  }
  return meta;
}

function unknownWarning(skipped: { key: string; count: number }[]): string {
  const sorted = [...skipped].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));
  const total = sorted.reduce((n, s) => n + s.count, 0);
  const shown = sorted.slice(0, 20).map((s) => `${s.key} x${s.count}`);
  const more = sorted.length > 20 ? `, and ${sorted.length - 20} more states` : "";
  return `${total} cells with block states this registry does not know were replaced with air: ${shown.join(", ")}${more}.`;
}

function readInner(
  bytes: Uint8Array,
  reg: Registry,
  id: string,
  name: string,
): { draft: Draft; warnings: string[]; dataVersion: number; meta: SchemMeta } {
  const { root } = unwrap(decodeNbt(unwrap(gunzip(bytes))));
  const wrapped = root.value["Schematic"];
  const s = isTag(wrapped, "compound") ? wrapped : root;
  const version = intTag(s, "Version");
  if (version !== 2 && version !== 3) {
    throw new SchemError("bad_params", `Schematic Version ${version} is not supported; expected 2 or 3.`);
  }
  const v3 = version === 3;
  const dataVersion = intTag(s, "DataVersion");
  const size: Vec3 = [dimension(s, "Width"), dimension(s, "Height"), dimension(s, "Length")];
  const total = size[0] * size[1] * size[2];

  const blocks = v3 ? child(s, "Blocks", "Blocks") : s;
  const palette = child(blocks, "Palette", v3 ? "Blocks.Palette" : "Palette");
  const dataTag = blocks.value[v3 ? "Data" : "BlockData"];
  if (!isTag(dataTag, "byteArray")) {
    throw new SchemError("bad_params", `The schematic is missing ${v3 ? "Blocks.Data" : "BlockData"} (a byte array).`);
  }

  const entries = Object.entries(palette.value);
  if (entries.length > MAX_PALETTE) throw new SchemError("bad_params", `Palette has ${entries.length} entries; the maximum is ${MAX_PALETTE}.`);
  const slotOf = new Int32Array(MAX_PALETTE).fill(-1);
  const states: BlockState[] = [];
  const keysBySlot: string[] = [];
  const unknown: boolean[] = [];
  for (const [key, v] of entries) {
    if (!isTag(v, "int") || v.value < 0 || v.value >= MAX_PALETTE || slotOf[v.value] !== -1) {
      throw new SchemError("bad_params", `Palette entry "${key}" needs a unique int index from 0 to ${MAX_PALETTE - 1}.`);
    }
    slotOf[v.value] = states.length;
    const st = stateOf(key, reg);
    states.push(st ?? AIR);
    keysBySlot.push(key);
    unknown.push(st === undefined);
  }

  const { slots, counts } = decodeData(dataTag.value, total, slotOf, states.length);

  const warnings: string[] = [];
  const skipped = keysBySlot.flatMap((key, i) => (unknown[i] && (counts[i] ?? 0) > 0 ? [{ key, count: counts[i] ?? 0 }] : []));
  if (skipped.length > 0) warnings.push(unknownWarning(skipped));
  if (dataVersion > reg.dataVersion) {
    warnings.push(`The file's DataVersion ${dataVersion} is newer than the registry's ${reg.dataVersion}; some block states may not parse.`);
  }

  let blockEntities = new Map<string, BlockEntity>();
  const found = readEntities(blocks.value["BlockEntities"], v3, size, (idx) => states[slots[idx] ?? 0]?.id ?? AIR.id);
  if (dataVersion !== reg.dataVersion) {
    if (found.total > 0) {
      warnings.push(`Dropped ${found.total} block entities: the file's DataVersion ${dataVersion} differs from the registry's ${reg.dataVersion}.`);
    }
  } else {
    blockEntities = found.entities;
    if (found.skipped > 0) warnings.push(`Skipped ${found.skipped} block entities with a bad Pos or Id, or on an air cell.`);
  }

  const draft = unwrap(draftFromGrid(id, name, size, states, slots, blockEntities, reg));
  return { draft, warnings, dataVersion, meta: readMeta(s) };
}

/** Reads Sponge v3 and v2 .schem (gzipped or raw). Unknown states become air with a warning; never throws. */
export function readSchem(
  bytes: Uint8Array,
  reg: Registry,
  id: string,
  name: string,
): Result<{ draft: Draft; warnings: string[]; dataVersion: number; meta: SchemMeta }> {
  try {
    return ok(readInner(bytes, reg, id, name));
  } catch (e) {
    if (e instanceof SchemError) return fail(e.code, e.message);
    return fail("bad_params", "The file could not be read as a Sponge schematic.");
  }
}
