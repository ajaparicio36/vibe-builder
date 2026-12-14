import { gunzipSync, gzipSync } from "node:zlib";
import { fail, ok, type Result } from "../types.js";

/** Tag names indexed by their Java NBT id (0..12). */
const TAGS = [
  "end",
  "byte",
  "short",
  "int",
  "long",
  "float",
  "double",
  "byteArray",
  "string",
  "list",
  "compound",
  "intArray",
  "longArray",
] as const;
export type NbtTagType = (typeof TAGS)[number];

export type NbtValue =
  | { type: "byte"; value: number }
  | { type: "short"; value: number }
  | { type: "int"; value: number }
  | { type: "long"; value: bigint }
  | { type: "float"; value: number }
  | { type: "double"; value: number }
  | { type: "byteArray"; value: Uint8Array }
  | { type: "string"; value: string }
  | { type: "list"; elementType: NbtTagType; value: NbtValue[] }
  | { type: "compound"; value: Record<string, NbtValue> }
  | { type: "intArray"; value: Int32Array }
  | { type: "longArray"; value: BigInt64Array };

type Tag<T extends NbtValue["type"]> = Extract<NbtValue, { type: T }>;
export type NbtCompound = Tag<"compound">;

export const MAX_DEPTH = 512;
export const MAX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_STRING_BYTES = 0xffff;

function compoundOf(entries: Record<string, NbtValue>): NbtCompound {
  // Null prototype so a "__proto__" key stays plain data.
  const value: Record<string, NbtValue> = Object.create(null) as Record<string, NbtValue>;
  for (const k of Object.keys(entries)) value[k] = entries[k] as NbtValue;
  return { type: "compound", value };
}

/** Small constructors: `nbt.int(3)`, `nbt.compound({ a: nbt.string("x") })`. */
export const nbt = {
  byte: (value: number): Tag<"byte"> => ({ type: "byte", value }),
  short: (value: number): Tag<"short"> => ({ type: "short", value }),
  int: (value: number): Tag<"int"> => ({ type: "int", value }),
  long: (value: bigint): Tag<"long"> => ({ type: "long", value }),
  float: (value: number): Tag<"float"> => ({ type: "float", value }),
  double: (value: number): Tag<"double"> => ({ type: "double", value }),
  byteArray: (value: Uint8Array): Tag<"byteArray"> => ({ type: "byteArray", value }),
  string: (value: string): Tag<"string"> => ({ type: "string", value }),
  list: (elementType: NbtTagType, value: NbtValue[]): Tag<"list"> => ({
    type: "list",
    elementType,
    value,
  }),
  compound: compoundOf,
  intArray: (value: Int32Array): Tag<"intArray"> => ({ type: "intArray", value }),
  longArray: (value: BigInt64Array): Tag<"longArray"> => ({ type: "longArray", value }),
} as const;

// ---------------------------------------------------------------- modified UTF-8

/** Java modified UTF-8, per UTF-16 code unit: U+0000 is C0 80, non-BMP is two 3-byte surrogates. */
export function encodeMutf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 0 && c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return Uint8Array.from(out);
}

export function decodeMutf8(bytes: Uint8Array): Result<string> {
  const units: number[] = [];
  const cont = (i: number): number | undefined => {
    const b = bytes[i];
    return b !== undefined && (b & 0xc0) === 0x80 ? b & 0x3f : undefined;
  };
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i] as number;
    if (b < 0x80) {
      units.push(b);
      i += 1;
    } else if ((b & 0xe0) === 0xc0) {
      const c1 = cont(i + 1);
      if (c1 === undefined) return badUtf8(i);
      units.push(((b & 0x1f) << 6) | c1);
      i += 2;
    } else if ((b & 0xf0) === 0xe0) {
      const c1 = cont(i + 1);
      const c2 = cont(i + 2);
      if (c1 === undefined || c2 === undefined) return badUtf8(i);
      units.push(((b & 0x0f) << 12) | (c1 << 6) | c2);
      i += 3;
    } else return badUtf8(i);
  }
  let s = "";
  for (let i = 0; i < units.length; i += 8192) s += String.fromCharCode(...units.slice(i, i + 8192));
  return ok(s);
}

function badUtf8(at: number): Result<string> {
  return fail("bad_params", `Invalid modified UTF-8 in NBT string at byte ${at}.`);
}

// ---------------------------------------------------------------- encode

class Out {
  private buf = new Uint8Array(1024);
  private view = new DataView(this.buf.buffer);
  private len = 0;

  private room(n: number): void {
    if (this.len + n <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v: number): void {
    this.room(1);
    this.view.setUint8(this.len++, v);
  }
  i8(v: number): void {
    this.room(1);
    this.view.setInt8(this.len++, v);
  }
  i16(v: number): void {
    this.room(2);
    this.view.setInt16(this.len, v);
    this.len += 2;
  }
  u16(v: number): void {
    this.room(2);
    this.view.setUint16(this.len, v);
    this.len += 2;
  }
  i32(v: number): void {
    this.room(4);
    this.view.setInt32(this.len, v);
    this.len += 4;
  }
  i64(v: bigint): void {
    this.room(8);
    this.view.setBigInt64(this.len, v);
    this.len += 8;
  }
  f32(v: number): void {
    this.room(4);
    this.view.setFloat32(this.len, v);
    this.len += 4;
  }
  f64(v: number): void {
    this.room(8);
    this.view.setFloat64(this.len, v);
    this.len += 8;
  }
  raw(b: Uint8Array): void {
    this.room(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function tagId(t: NbtTagType): number {
  return TAGS.indexOf(t);
}

function putString(out: Out, s: string): void {
  const b = encodeMutf8(s);
  if (b.length > MAX_STRING_BYTES) {
    throw new RangeError(`NBT string is ${b.length} bytes encoded; the limit is ${MAX_STRING_BYTES}.`);
  }
  out.u16(b.length);
  out.raw(b);
}

function putPayload(out: Out, v: NbtValue): void {
  switch (v.type) {
    case "byte":
      return out.i8(v.value);
    case "short":
      return out.i16(v.value);
    case "int":
      return out.i32(v.value);
    case "long":
      return out.i64(v.value);
    case "float":
      return out.f32(v.value);
    case "double":
      return out.f64(v.value);
    case "byteArray":
      out.i32(v.value.length);
      return out.raw(v.value);
    case "string":
      return putString(out, v.value);
    case "list":
      if (v.elementType === "end" && v.value.length > 0) {
        throw new TypeError("An NBT list of End elements must be empty.");
      }
      out.u8(tagId(v.elementType));
      out.i32(v.value.length);
      for (const el of v.value) {
        if (el.type !== v.elementType) {
          throw new TypeError(`NBT list of ${v.elementType} holds a ${el.type} element.`);
        }
        putPayload(out, el);
      }
      return;
    case "compound":
      for (const k of Object.keys(v.value)) {
        const el = v.value[k] as NbtValue;
        out.u8(tagId(el.type));
        putString(out, k);
        putPayload(out, el);
      }
      return out.u8(0);
    case "intArray":
      out.i32(v.value.length);
      for (const n of v.value) out.i32(n);
      return;
    case "longArray":
      out.i32(v.value.length);
      for (const n of v.value) out.i64(n);
      return;
  }
}

/** Uncompressed Java NBT. Throws only on programmer error (oversize string, mismatched list element). */
export function encodeNbt(rootName: string, root: NbtCompound): Uint8Array {
  const out = new Out();
  out.u8(tagId("compound"));
  putString(out, rootName);
  putPayload(out, root);
  return out.done();
}

// ---------------------------------------------------------------- decode

class NbtError extends Error {}

class Reader {
  pos = 0;
  private readonly view: DataView;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.pos;
  }
  /** Reserve n bytes; returns their offset. n must fit the remaining input. */
  take(n: number, what: string): number {
    if (n < 0 || n > this.remaining) {
      throw new NbtError(
        `NBT is truncated or has a bad length: ${what} needs ${n} bytes at offset ${this.pos}, ${this.remaining} remain.`,
      );
    }
    const at = this.pos;
    this.pos += n;
    return at;
  }
  u8(what: string): number {
    return this.view.getUint8(this.take(1, what));
  }
  i8(what: string): number {
    return this.view.getInt8(this.take(1, what));
  }
  i16(what: string): number {
    return this.view.getInt16(this.take(2, what));
  }
  u16(what: string): number {
    return this.view.getUint16(this.take(2, what));
  }
  i32(what: string): number {
    return this.view.getInt32(this.take(4, what));
  }
  i64(what: string): bigint {
    return this.view.getBigInt64(this.take(8, what));
  }
  f32(what: string): number {
    return this.view.getFloat32(this.take(4, what));
  }
  f64(what: string): number {
    return this.view.getFloat64(this.take(8, what));
  }
  slice(n: number, what: string): Uint8Array {
    const at = this.take(n, what);
    return this.bytes.subarray(at, at + n);
  }
}

function getString(r: Reader, what: string): string {
  const res = decodeMutf8(r.slice(r.u16(`${what} length`), what));
  if (!res.ok) throw new NbtError(res.error.message);
  return res.value;
}

function getTag(r: Reader, what: string): NbtTagType {
  const id = r.u8(what);
  const t = TAGS[id];
  if (t === undefined) throw new NbtError(`Unknown NBT tag id ${id} for ${what} at offset ${r.pos - 1}.`);
  return t;
}

function getPayload(r: Reader, type: NbtTagType, depth: number): NbtValue {
  switch (type) {
    case "end":
      throw new NbtError(`Unexpected End tag at offset ${r.pos}.`);
    case "byte":
      return nbt.byte(r.i8("byte"));
    case "short":
      return nbt.short(r.i16("short"));
    case "int":
      return nbt.int(r.i32("int"));
    case "long":
      return nbt.long(r.i64("long"));
    case "float":
      return nbt.float(r.f32("float"));
    case "double":
      return nbt.double(r.f64("double"));
    case "byteArray": {
      const n = r.i32("byte array length");
      return nbt.byteArray(r.slice(n, "byte array").slice());
    }
    case "string":
      return nbt.string(getString(r, "string"));
    case "list": {
      if (depth > MAX_DEPTH) throw new NbtError(`NBT nests deeper than ${MAX_DEPTH} levels.`);
      const elementType = getTag(r, "list element type");
      const n = r.i32("list length");
      if (n < 0) throw new NbtError(`NBT list has a negative length (${n}).`);
      if (elementType === "end" ? n !== 0 : n > r.remaining) {
        throw new NbtError(
          elementType === "end"
            ? `NBT list of End elements must have length 0, got ${n}.`
            : `NBT list claims ${n} elements but only ${r.remaining} bytes remain.`,
        );
      }
      const value: NbtValue[] = [];
      for (let i = 0; i < n; i++) value.push(getPayload(r, elementType, depth + 1));
      return nbt.list(elementType, value);
    }
    case "compound": {
      if (depth > MAX_DEPTH) throw new NbtError(`NBT nests deeper than ${MAX_DEPTH} levels.`);
      const value: Record<string, NbtValue> = Object.create(null) as Record<string, NbtValue>;
      for (;;) {
        const t = getTag(r, "compound entry type");
        if (t === "end") break;
        const key = getString(r, "compound key");
        value[key] = getPayload(r, t, depth + 1);
      }
      return { type: "compound", value };
    }
    case "intArray": {
      const n = r.i32("int array length");
      if (n < 0 || n > r.remaining / 4) throw new NbtError(`NBT int array length ${n} exceeds the input.`);
      const a = new Int32Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i32("int array");
      return nbt.intArray(a);
    }
    case "longArray": {
      const n = r.i32("long array length");
      if (n < 0 || n > r.remaining / 8) throw new NbtError(`NBT long array length ${n} exceeds the input.`);
      const a = new BigInt64Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i64("long array");
      return nbt.longArray(a);
    }
  }
}

/** Uncompressed Java NBT with a named root compound. Never throws; bytes after the root are ignored. */
export function decodeNbt(bytes: Uint8Array): Result<{ name: string; root: NbtCompound }> {
  try {
    const r = new Reader(bytes);
    const rootType = getTag(r, "root tag");
    if (rootType !== "compound") {
      return fail("bad_params", `NBT root must be a compound, found ${rootType}.`);
    }
    const name = getString(r, "root name");
    const root = getPayload(r, "compound", 1) as NbtCompound;
    return ok({ name, root });
  } catch (e) {
    return fail("bad_params", e instanceof NbtError ? e.message : "NBT could not be decoded.");
  }
}

// ---------------------------------------------------------------- gzip

/** Deterministic gzip: the OS header byte is pinned so output matches across platforms. */
export function gzip(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(gzipSync(bytes));
  out[9] = 0xff;
  return out;
}

/** Gunzips when the 1F 8B magic is present, otherwise returns the input; output is capped at 64 MiB. */
export function gunzip(bytes: Uint8Array): Result<Uint8Array> {
  const tooLarge = `Input expands beyond ${MAX_UNCOMPRESSED_BYTES} bytes; refusing to load it.`;
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes.length > MAX_UNCOMPRESSED_BYTES ? fail("too_large", tooLarge) : ok(bytes);
  }
  try {
    return ok(new Uint8Array(gunzipSync(bytes, { maxOutputLength: MAX_UNCOMPRESSED_BYTES })));
  } catch (e) {
    const code = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
    return code === "ERR_BUFFER_TOO_LARGE"
      ? fail("too_large", tooLarge)
      : fail("bad_params", "The file is not valid gzip (truncated or corrupt).");
  }
}
