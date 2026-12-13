import { describe, expect, test } from "vitest";
import {
  decodeMutf8,
  decodeNbt,
  encodeMutf8,
  encodeNbt,
  gunzip,
  gzip,
  nbt,
  type NbtValue,
} from "./nbt.js";

// Everything below is typed byte by byte (big-endian) so the codec is not only tested against itself.
const ROOT = [0x0a, 0x00, 0x00]; // compound, empty name
const asciiKey = (k: string): number[] => [0x00, k.length, ...[...k].map((c) => c.charCodeAt(0))];
const rootWith = (...entry: number[]): Uint8Array => Uint8Array.from([...ROOT, ...entry, 0x00]);

const ff = (n: number): number[] => new Array<number>(n).fill(0xff);

const TAG_VECTORS: [string, number[], NbtValue][] = [
  ["byte", [0x01, ...asciiKey("v"), 0xfe], nbt.byte(-2)],
  ["short", [0x02, ...asciiKey("v"), 0x12, 0x34], nbt.short(0x1234)],
  ["int", [0x03, ...asciiKey("v"), 0x01, 0x02, 0x03, 0x04], nbt.int(0x01020304)],
  [
    "long",
    [0x04, ...asciiKey("v"), 1, 2, 3, 4, 5, 6, 7, 8],
    nbt.long(0x0102030405060708n),
  ],
  ["float", [0x05, ...asciiKey("v"), 0x3f, 0xc0, 0x00, 0x00], nbt.float(1.5)],
  ["double", [0x06, ...asciiKey("v"), 0x40, 0x04, 0, 0, 0, 0, 0, 0], nbt.double(2.5)],
  [
    "byteArray",
    [0x07, ...asciiKey("v"), 0, 0, 0, 3, 1, 2, 0xff],
    nbt.byteArray(Uint8Array.from([1, 2, 255])),
  ],
  ["string", [0x08, ...asciiKey("v"), 0x00, 0x02, 0x68, 0x69], nbt.string("hi")],
  [
    "list of short",
    [0x09, ...asciiKey("v"), 0x02, 0, 0, 0, 2, 0x00, 0x01, 0xff, 0xfe],
    nbt.list("short", [nbt.short(1), nbt.short(-2)]),
  ],
  [
    "list of compound",
    [0x09, ...asciiKey("v"), 0x0a, 0, 0, 0, 2, 0x01, ...asciiKey("a"), 7, 0x00, 0x00],
    nbt.list("compound", [nbt.compound({ a: nbt.byte(7) }), nbt.compound({})]),
  ],
  ["empty list of end", [0x09, ...asciiKey("v"), 0x00, 0, 0, 0, 0], nbt.list("end", [])],
  [
    "nested compound",
    [0x0a, ...asciiKey("v"), 0x03, ...asciiKey("x"), 0, 0, 0, 9, 0x00],
    nbt.compound({ x: nbt.int(9) }),
  ],
  [
    "intArray",
    [0x0b, ...asciiKey("v"), 0, 0, 0, 2, 0, 0, 0, 1, 0xff, 0xff, 0xff, 0xff],
    nbt.intArray(Int32Array.from([1, -1])),
  ],
  [
    "longArray",
    [0x0c, ...asciiKey("v"), 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 5, ...ff(8)],
    nbt.longArray(BigInt64Array.from([5n, -1n])),
  ],
];

describe("nbt tags", () => {
  test.each(TAG_VECTORS)("%s decodes from and encodes to hand-typed bytes", (_n, entry, expected) => {
    const bytes = rootWith(...entry);
    const r = decodeNbt(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.name).toBe("");
    expect(r.value.root.value["v"]).toEqual(expected);
    expect(encodeNbt("", nbt.compound({ v: expected }))).toEqual(bytes);
  });

  test("a named empty root compound", () => {
    const bytes = Uint8Array.from([0x0a, 0x00, 0x02, 0x68, 0x69, 0x00]);
    const r = decodeNbt(bytes);
    expect(r.ok && r.value.name).toBe("hi");
    expect(r.ok && Object.keys(r.value.root.value)).toEqual([]);
    expect(encodeNbt("hi", nbt.compound({}))).toEqual(bytes);
    expect(encodeNbt("", nbt.compound({}))).toEqual(Uint8Array.from([0x0a, 0, 0, 0]));
  });

  test("NaN, large long and a deep-but-legal tree round trip", () => {
    let v: NbtValue = nbt.list("byte", []);
    for (let i = 0; i < 100; i++) v = nbt.list("list", [v]);
    const root = nbt.compound({ n: nbt.double(NaN), l: nbt.long(-(2n ** 63n)), deep: v });
    const r = decodeNbt(encodeNbt("root", root));
    expect(r.ok && r.value.root).toEqual(root);
  });
});

describe("modified UTF-8", () => {
  const vectors: [string, string, number[]][] = [
    ["ascii", "A", [0x41]],
    ["U+0000", "\u0000", [0xc0, 0x80]],
    ["U+00E9", "é", [0xc3, 0xa9]],
    ["U+20AC", "€", [0xe2, 0x82, 0xac]],
    ["U+1F3E0 as two surrogates", "\u{1F3E0}", [0xed, 0xa0, 0xbc, 0xed, 0xbf, 0xa0]],
  ];

  test.each(vectors)("%s", (_n, text, bytes) => {
    expect([...encodeMutf8(text)]).toEqual(bytes);
    const d = decodeMutf8(Uint8Array.from(bytes));
    expect(d.ok && d.value).toBe(text);
  });

  test("strings inside NBT use it", () => {
    const bytes = rootWith(0x08, ...asciiKey("v"), 0x00, 0x09, 0x41, 0xc0, 0x80, 0xed, 0xa0, 0xbc, 0xed, 0xbf, 0xa0);
    const r = decodeNbt(bytes);
    expect(r.ok && r.value.root.value["v"]).toEqual(nbt.string("A\u0000\u{1F3E0}"));
    expect(encodeNbt("", nbt.compound({ v: nbt.string("A\u0000\u{1F3E0}") }))).toEqual(bytes);
  });

  test.each([
    ["truncated 2-byte", [0xc3]],
    ["bad continuation", [0xc3, 0x41]],
    ["truncated 3-byte", [0xe2, 0x82]],
    ["4-byte standard UTF-8 lead", [0xf0, 0x9f, 0x8f, 0xa0]],
    ["stray continuation", [0x80]],
  ])("rejects %s", (_n, bytes) => {
    expect(decodeMutf8(Uint8Array.from(bytes)).ok).toBe(false);
  });

  test("65535 encoded bytes fit, 65536 do not", () => {
    expect(() => encodeNbt("", nbt.compound({ v: nbt.string("a".repeat(65535)) }))).not.toThrow();
    expect(() => encodeNbt("", nbt.compound({ v: nbt.string("a".repeat(65536)) }))).toThrow(RangeError);
    // U+20AC is 3 bytes, so 21846 of them is 65538 bytes.
    expect(() => encodeNbt("", nbt.compound({ v: nbt.string("€".repeat(21846)) }))).toThrow(RangeError);
  });
});

describe("hostile input", () => {
  const listEntry = (elementType: number, ...count: number[]): number[] => [0x09, ...asciiKey("v"), elementType, ...count];

  test("a list of End must have count 0", () => {
    expect(decodeNbt(rootWith(...listEntry(0, 0, 0, 0, 2))).ok).toBe(false);
    expect(decodeNbt(rootWith(...listEntry(0, 0, 0, 0, 0))).ok).toBe(true);
  });

  test("negative counts and lengths are errors", () => {
    expect(decodeNbt(rootWith(...listEntry(1, 0xff, 0xff, 0xff, 0xff))).ok).toBe(false);
    expect(decodeNbt(rootWith(0x07, ...asciiKey("v"), 0xff, 0xff, 0xff, 0xff)).ok).toBe(false);
    expect(decodeNbt(rootWith(0x0b, ...asciiKey("v"), 0x80, 0, 0, 0)).ok).toBe(false);
    expect(decodeNbt(rootWith(0x0c, ...asciiKey("v"), 0xff, 0xff, 0xff, 0xfe)).ok).toBe(false);
  });

  test("lengths larger than the remaining bytes are errors, not allocations", () => {
    expect(decodeNbt(rootWith(0x07, ...asciiKey("v"), 0x7f, 0xff, 0xff, 0xff, 1)).ok).toBe(false);
    expect(decodeNbt(rootWith(0x0b, ...asciiKey("v"), 0x3f, 0xff, 0xff, 0xff, 1)).ok).toBe(false);
    expect(decodeNbt(rootWith(0x0c, ...asciiKey("v"), 0x1f, 0xff, 0xff, 0xff, 1)).ok).toBe(false);
    expect(decodeNbt(rootWith(...listEntry(1, 0x7f, 0xff, 0xff, 0xff, 1))).ok).toBe(false);
    expect(decodeNbt(rootWith(0x08, ...asciiKey("v"), 0xff, 0xff, 1)).ok).toBe(false);
  });

  test("every strict prefix of a valid file is an error", () => {
    const full = encodeNbt(
      "root",
      nbt.compound({
        a: nbt.list("compound", [nbt.compound({ s: nbt.string("hey") })]),
        b: nbt.longArray(BigInt64Array.from([1n])),
        c: nbt.double(1),
      }),
    );
    expect(decodeNbt(full).ok).toBe(true);
    for (let n = 0; n < full.length; n++) expect(decodeNbt(full.subarray(0, n)).ok).toBe(false);
  });

  test("bad root and unknown tag ids", () => {
    expect(decodeNbt(new Uint8Array(0)).ok).toBe(false);
    expect(decodeNbt(Uint8Array.from([0x01, 0, 0, 0])).ok).toBe(false); // root is a byte
    expect(decodeNbt(Uint8Array.from([0x00])).ok).toBe(false); // root is End
    expect(decodeNbt(rootWith(0x0d, ...asciiKey("v"), 0)).ok).toBe(false); // tag id 13
    expect(decodeNbt(rootWith(...listEntry(13, 0, 0, 0, 0))).ok).toBe(false);
  });

  test("600 nested lists are rejected fast", () => {
    const nest = [...ROOT, 0x09, ...asciiKey("v")];
    for (let i = 0; i < 600; i++) nest.push(0x09, 0, 0, 0, 1); // list whose single element is a list
    nest.push(0x00, 0, 0, 0, 0, 0x00);
    const t0 = performance.now();
    const r = decodeNbt(Uint8Array.from(nest));
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.message).toMatch(/deeper than 512/);
  });

  test("nested compounds are depth limited too", () => {
    const nest: number[] = [...ROOT];
    for (let i = 0; i < 600; i++) nest.push(0x0a, ...asciiKey("c"));
    const r = decodeNbt(Uint8Array.from(nest));
    expect(!r.ok && r.error.message).toMatch(/deeper than 512/);
  });

  test("__proto__ stays plain data", () => {
    const bytes = rootWith(0x01, ...asciiKey("__proto__"), 0x01);
    const r = decodeNbt(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.getPrototypeOf(r.value.root.value)).toBeNull();
    expect(Object.keys(r.value.root.value)).toEqual(["__proto__"]);
    expect(Object.getOwnPropertyDescriptor(r.value.root.value, "__proto__")?.value).toEqual(nbt.byte(1));
    expect(({} as Record<string, unknown>)["type"]).toBeUndefined();
    expect(encodeNbt("", r.value.root)).toEqual(bytes);
    expect(Object.getPrototypeOf(nbt.compound({ a: nbt.byte(1) }).value)).toBeNull();
  });
});

describe("gzip", () => {
  const sample = encodeNbt("", nbt.compound({ a: nbt.string("x".repeat(500)) }));

  test("round trips and starts with the gzip magic", () => {
    const z = gzip(sample);
    expect([z[0], z[1]]).toEqual([0x1f, 0x8b]);
    expect(z.length).toBeLessThan(sample.length);
    const g = gunzip(z);
    expect(g.ok && g.value).toEqual(sample);
    expect(gzip(sample)).toEqual(z);
  });

  test("accepts uncompressed input", () => {
    const g = gunzip(sample);
    expect(g.ok && g.value).toEqual(sample);
  });

  test("decodes a hand-typed gzip of the empty stream", () => {
    const empty = [0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0x03, 0x03, 0x00, 0, 0, 0, 0, 0, 0, 0, 0];
    const g = gunzip(Uint8Array.from(empty));
    expect(g.ok && g.value.length).toBe(0);
  });

  test("truncated and corrupt gzip are errors", () => {
    const z = gzip(sample);
    for (const n of [2, 10, z.length - 1]) expect(gunzip(z.subarray(0, n)).ok).toBe(false);
    const bad = z.slice();
    bad[bad.length - 6] = (bad[bad.length - 6] ?? 0) ^ 0xff; // flips deflate data or CRC
    expect(gunzip(bad).ok).toBe(false);
  });

  test("a gzip bomb hits maxOutputLength", () => {
    const bomb = gzip(new Uint8Array(65 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const g = gunzip(bomb);
    expect(g.ok).toBe(false);
    expect(!g.ok && g.error.code).toBe("too_large");
  });
});
