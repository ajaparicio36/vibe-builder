import { describe, expect, test } from "vitest";
import { createDraft, deserializeDraft, getBlock, getKey, serializeDraft, setBlock, type Draft } from "../draft.js";
import { gridHash } from "../hash.js";
import { loadRegistry } from "../registry.js";
import { parseState } from "../state.js";
import type { BlockState, Vec3 } from "../types.js";
import { decodeNbt, encodeNbt, gunzip, gzip, nbt, type NbtCompound, type NbtValue } from "./nbt.js";
import { readSchem, writeSchem } from "./schem.js";

const reg = loadRegistry();

function st(text: string): BlockState {
  const r = parseState(text, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function mk(size: Vec3): Draft {
  const r = createDraft("d1", "cabin", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function write(d: Draft, meta?: Parameters<typeof writeSchem>[2]): { bytes: Uint8Array; warnings: string[] } {
  const r = writeSchem(d, reg, meta);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function read(bytes: Uint8Array): ReturnType<typeof readSchem> {
  return readSchem(bytes, reg, "loaded", "Loaded");
}

function readOk(bytes: Uint8Array): Extract<ReturnType<typeof readSchem>, { ok: true }>["value"] {
  const r = read(bytes);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function schematic(bytes: Uint8Array): NbtCompound {
  const g = gunzip(bytes);
  if (!g.ok) throw new Error(g.error.message);
  const d = decodeNbt(g.value);
  if (!d.ok) throw new Error(d.error.message);
  expect(d.value.name).toBe("");
  const s = d.value.root.value["Schematic"];
  if (s?.type !== "compound") throw new Error("no Schematic");
  return s;
}

function sub(c: NbtCompound, key: string): NbtCompound {
  const v = c.value[key];
  if (v?.type !== "compound") throw new Error(`no ${key}`);
  return v;
}

// Independent big-endian NBT writer so the A3 inputs are not produced by nbt.ts.
const u16 = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const i32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const str = (s: string): number[] => [...u16(s.length), ...new TextEncoder().encode(s)];
const named = (type: number, name: string, payload: number[]): number[] => [type, ...str(name), ...payload];
const tInt = (name: string, n: number): number[] => named(3, name, i32(n));
const tShort = (name: string, n: number): number[] => named(2, name, u16(n));
const tStr = (name: string, s: string): number[] => named(8, name, str(s));
const tBytes = (name: string, b: number[]): number[] => named(7, name, [...i32(b.length), ...b]);
const tInts = (name: string, v: number[]): number[] => named(11, name, [...i32(v.length), ...v.flatMap(i32)]);
const tComp = (name: string, body: number[][]): number[] => named(10, name, [...body.flat(), 0]);
const tListOfComp = (name: string, items: number[][][]): number[] =>
  named(9, name, [10, ...i32(items.length), ...items.flatMap((b) => [...b.flat(), 0])]);
const tEmptyList = (name: string): number[] => named(9, name, [10, ...i32(0)]);
const root = (name: string, body: number[][]): Uint8Array => Uint8Array.from(tComp(name, body));

const DV = reg.dataVersion;

function v2File(opts: { dv?: number; dims?: [number, number, number]; data?: number[]; entityId?: string } = {}): Uint8Array {
  const [w, h, l] = opts.dims ?? [2, 1, 2];
  return gzip(
    root("Schematic", [
      tInt("Version", 2),
      tInt("DataVersion", opts.dv ?? DV),
      tShort("Width", w),
      tShort("Height", h),
      tShort("Length", l),
      tInt("PaletteMax", 3),
      tComp("Palette", [tInt("minecraft:stone", 0), tInt("minecraft:chest", 1), tInt("mod:widget", 2)]),
      tBytes("BlockData", opts.data ?? [0, 1, 2, 0]),
      tListOfComp("BlockEntities", [
        [tInts("Pos", [1, 0, 0]), tStr("Id", opts.entityId ?? "minecraft:chest"), tEmptyList("Items")],
      ]),
    ]),
  );
}

describe("writeSchem structure", () => {
  test("v3 layout, types and varint-free data for a tiny draft", () => {
    const d = mk([2, 1, 1]);
    setBlock(d, [0, 0, 0], st("stone"));
    const { bytes } = write(d, { author: "ann", date: 1700000000123, prompt: "a hut" });
    const s = schematic(bytes);
    expect(s.value["Version"]).toEqual({ type: "int", value: 3 });
    expect(s.value["DataVersion"]).toEqual({ type: "int", value: DV });
    expect(s.value["Width"]).toEqual({ type: "short", value: 2 });
    expect(s.value["Height"]).toEqual({ type: "short", value: 1 });
    expect(s.value["Length"]).toEqual({ type: "short", value: 1 });
    expect(s.value["Offset"]).toEqual({ type: "intArray", value: new Int32Array(3) });
    const blocks = sub(s, "Blocks");
    expect(blocks.value["Palette"]).toEqual(
      nbt.compound({ "minecraft:stone": nbt.int(0), "minecraft:air": nbt.int(1) }),
    );
    expect(blocks.value["Data"]).toEqual({ type: "byteArray", value: Uint8Array.of(0, 1) });
    expect(blocks.value["BlockEntities"]).toBeUndefined();
    const md = sub(s, "Metadata");
    expect(md.value["Name"]).toEqual({ type: "string", value: "cabin" });
    expect(md.value["Author"]).toEqual({ type: "string", value: "ann" });
    expect(md.value["Date"]).toEqual({ type: "long", value: 1700000000123n });
    expect(md.value["RequiredMods"]).toEqual({ type: "list", elementType: "string", value: [] });
    const vb = sub(md, "VibeBuilder");
    expect(vb.value["Generator"]).toEqual({ type: "string", value: "vibe-builder" });
    expect(vb.value["Prompt"]).toEqual({ type: "string", value: "a hut" });
  });

  test("omits Author, Date and Prompt when absent; meta name overrides the draft name", () => {
    const md = sub(schematic(write(mk([1, 1, 1]), { name: "Other", generator: "g" }).bytes), "Metadata");
    expect(md.value["Author"]).toBeUndefined();
    expect(md.value["Date"]).toBeUndefined();
    expect(md.value["Name"]).toEqual({ type: "string", value: "Other" });
    const vb = sub(md, "VibeBuilder");
    expect(vb.value["Prompt"]).toBeUndefined();
    expect(vb.value["Generator"]).toEqual({ type: "string", value: "g" });
  });

  test("is deterministic", () => {
    const d = mk([3, 2, 3]);
    setBlock(d, [1, 1, 1], st("oak_planks"));
    const a = write(d, { date: 5 }).bytes;
    const b = write(d, { date: 5 }).bytes;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  test("rejects an oversize name and a non-finite date; truncates an oversize prompt with a warning", () => {
    const d = mk([1, 1, 1]);
    const bad = writeSchem(d, reg, { name: "x".repeat(70000) });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("bad_params");
    expect(writeSchem(d, reg, { date: Number.NaN }).ok).toBe(false);
    const big = "\u{1F600}".repeat(30000); // 6 bytes per emoji in modified UTF-8
    const r = write(d, { prompt: big });
    expect(r.warnings.some((w) => w.includes("prompt"))).toBe(true);
    const prompt = sub(sub(schematic(r.bytes), "Metadata"), "VibeBuilder").value["Prompt"];
    if (prompt?.type !== "string") throw new Error("no prompt");
    expect(prompt.value.length).toBeLessThan(big.length);
    expect(prompt.value.length % 2).toBe(0); // no split surrogate pair
    expect(readOk(r.bytes).meta.prompt).toBe(prompt.value);
  });
});

describe("round trips", () => {
  test("write then read restores the grid, hash and meta", () => {
    const d = mk([3, 2, 4]);
    setBlock(d, [0, 0, 0], st("stone"));
    setBlock(d, [2, 1, 3], st("oak_stairs[facing=east]"));
    setBlock(d, [1, 0, 2], st("glass"));
    const meta = { name: "cabin", author: "ann", date: 1700000000000, prompt: "p", generator: "vibe-builder" };
    const { bytes, warnings } = write(d, meta);
    expect(warnings).toEqual([]);
    const r = readOk(bytes);
    expect(r.warnings).toEqual([]);
    expect(r.dataVersion).toBe(DV);
    expect(r.meta).toEqual(meta);
    expect(r.draft.id).toBe("loaded");
    expect(r.draft.name).toBe("Loaded");
    expect(r.draft.size).toEqual([3, 2, 4]);
    expect(gridHash(r.draft, reg)).toBe(gridHash(d, reg));
  });

  test("200 distinct states use multi-byte varints and round trip", () => {
    const ids = reg.ids().filter((id) => parseState(id, reg).ok);
    const d = mk([20, 10, 1]);
    const chosen = ids.slice(0, 200);
    expect(chosen.length).toBe(200);
    chosen.forEach((id, i) => setBlock(d, [i % 20, Math.floor(i / 20), 0], st(id)));
    const { bytes } = write(d);
    const data = sub(schematic(bytes), "Blocks").value["Data"];
    if (data?.type !== "byteArray") throw new Error("no data");
    expect(data.value.length).toBeGreaterThan(200); // at least one two-byte varint
    expect(gridHash(readOk(bytes).draft, reg)).toBe(gridHash(d, reg));
  });

  test("varint boundaries 127, 128 and 300 decode", () => {
    // Palette of 301 entries, data hits indices 127, 128, 300 (LEB128: 7F, 80 01, AC 02).
    const entries: number[][] = [];
    for (let i = 0; i < 301; i++) entries.push(tInt(i === 0 ? "minecraft:stone" : `mod:b${i}`, i));
    const file = root("", [
      tComp("Schematic", [
        tInt("Version", 3),
        tInt("DataVersion", DV),
        tShort("Width", 3),
        tShort("Height", 1),
        tShort("Length", 1),
        tComp("Blocks", [tComp("Palette", entries), tBytes("Data", [0x7f, 0x80, 0x01, 0xac, 0x02])]),
      ]),
    ]);
    const r = readOk(file);
    expect(r.warnings.length).toBe(1);
    expect(getKey(r.draft, [0, 0, 0])).toBe("minecraft:air");
  });

  test("a 65-wide draft survives load and serialize/deserialize", () => {
    // Built by hand: 65 is above createDraft's MAX_SIZE of 64 but within the load limit.
    const data = Array.from({ length: 65 }, (_, i) => i % 2);
    const file = gzip(
      root("", [
        tComp("Schematic", [
          tInt("Version", 3),
          tInt("DataVersion", DV),
          tShort("Width", 65),
          tShort("Height", 1),
          tShort("Length", 1),
          tComp("Blocks", [tComp("Palette", [tInt("minecraft:stone", 0), tInt("minecraft:air", 1)]), tBytes("Data", data)]),
        ]),
      ]),
    );
    const r = readOk(file);
    expect(r.draft.size).toEqual([65, 1, 1]);
    const back = deserializeDraft(JSON.parse(JSON.stringify(serializeDraft(r.draft))), reg);
    expect(back.ok).toBe(true);
    if (back.ok) expect(gridHash(back.value, reg)).toBe(gridHash(r.draft, reg));
  });
});

describe("v2 and block entities", () => {
  test("reads a hand-typed v2 file, maps unknown blocks to air, keeps the chest entity, re-writes as v3", () => {
    const r = readOk(v2File());
    expect(r.draft.size).toEqual([2, 1, 2]);
    expect(getBlock(r.draft, [0, 0, 0]).id).toBe("minecraft:stone");
    expect(getBlock(r.draft, [1, 0, 0]).id).toBe("minecraft:chest");
    expect(getBlock(r.draft, [0, 0, 1]).id).toBe("minecraft:air"); // mod:widget
    expect(r.warnings.some((w) => w.includes("mod:widget"))).toBe(true);
    expect(r.draft.blockEntities.size).toBe(1);
    const e = r.draft.blockEntities.get("1,0,0");
    expect(e?.block).toBe("minecraft:chest");
    expect(e?.id).toBe("minecraft:chest");
    expect(e?.data.value["Items"]).toEqual({ type: "list", elementType: "compound", value: [] });
    expect(e?.data.value["Pos"]).toBeUndefined();
    expect(e?.data.value["Id"]).toBeUndefined();

    const out = write(r.draft);
    const be = sub(schematic(out.bytes), "Blocks").value["BlockEntities"];
    if (be?.type !== "list") throw new Error("no BlockEntities");
    const first = be.value[0];
    if (first?.type !== "compound") throw new Error("bad entry");
    expect(first.value["Pos"]).toEqual({ type: "intArray", value: Int32Array.of(1, 0, 0) });
    expect(first.value["Id"]).toEqual({ type: "string", value: "minecraft:chest" });
    expect(sub(first, "Data").value["Items"]).toBeDefined();
    const again = readOk(out.bytes);
    expect(again.draft.blockEntities.get("1,0,0")?.data.value["Items"]).toBeDefined();
  });

  test("a hand-typed v3 file with an unknown block and an entity: unknown -> air, entity kept on re-write", () => {
    const file = gzip(
      root("", [
        tComp("Schematic", [
          tInt("Version", 3),
          tInt("DataVersion", DV),
          tShort("Width", 2),
          tShort("Height", 1),
          tShort("Length", 1),
          tComp("Blocks", [
            tComp("Palette", [tInt("minecraft:chest", 0), tInt("mod:widget", 1)]),
            tBytes("Data", [0, 1]),
            tListOfComp("BlockEntities", [
              [tInts("Pos", [0, 0, 0]), tStr("Id", "minecraft:chest"), tComp("Data", [tEmptyList("Items")])],
            ]),
          ]),
        ]),
      ]),
    );
    const r = readOk(file);
    expect(getBlock(r.draft, [0, 0, 0]).id).toBe("minecraft:chest");
    expect(getBlock(r.draft, [1, 0, 0]).id).toBe("minecraft:air");
    expect(r.warnings.some((w) => w.includes("mod:widget"))).toBe(true);
    const again = readOk(write(r.draft).bytes);
    expect(again.draft.blockEntities.get("0,0,0")?.data.value["Items"]).toBeDefined();
  });

  test("a v3 entity with no Data reads as an empty compound", () => {
    const file = root("", [
      tComp("Schematic", [
        tInt("Version", 3),
        tInt("DataVersion", DV),
        tShort("Width", 1),
        tShort("Height", 1),
        tShort("Length", 1),
        tComp("Blocks", [
          tComp("Palette", [tInt("minecraft:chest", 0)]),
          tBytes("Data", [0]),
          tListOfComp("BlockEntities", [[tInts("Pos", [0, 0, 0]), tStr("Id", "minecraft:chest")]]),
        ]),
      ]),
    ]);
    const e = readOk(file).draft.blockEntities.get("0,0,0");
    expect(e?.data.value).toEqual({});
  });

  test("entities on air or out of bounds are skipped with one warning", () => {
    const r = readOk(v2File({ data: [0, 0, 2, 0] })); // chest cell is now stone, so Pos 1,0,0 is stone: kept
    expect(r.draft.blockEntities.get("1,0,0")?.block).toBe("minecraft:stone");
    const onAir = readOk(v2File({ data: [0, 2, 2, 0] })); // unknown -> air: skipped
    expect(onAir.draft.blockEntities.size).toBe(0);
    expect(onAir.warnings.some((w) => w.includes("block entities"))).toBe(true);
  });

  test("a DataVersion mismatch drops all entities with one warning", () => {
    const r = readOk(v2File({ dv: DV - 1 }));
    expect(r.draft.blockEntities.size).toBe(0);
    expect(r.warnings.filter((w) => w.includes("Dropped")).length).toBe(1);
    expect(r.dataVersion).toBe(DV - 1);
  });

  test("a newer file DataVersion warns", () => {
    expect(readOk(v2File({ dv: DV + 5 })).warnings.some((w) => w.includes("newer"))).toBe(true);
  });

  test("a stale entity (cell changed since load) is dropped on write", () => {
    const r = readOk(v2File());
    setBlock(r.draft, [1, 0, 0], st("stone"));
    const blocks = sub(schematic(write(r.draft).bytes), "Blocks");
    expect(blocks.value["BlockEntities"]).toBeUndefined();
  });

  test("block entities survive serializeDraft/deserializeDraft", () => {
    const r = readOk(v2File());
    const back = deserializeDraft(JSON.parse(JSON.stringify(serializeDraft(r.draft))), reg);
    if (!back.ok) throw new Error(back.error.message);
    expect(back.value.blockEntities.get("1,0,0")).toEqual(r.draft.blockEntities.get("1,0,0"));
  });
});

describe("hostile input", () => {
  const v3 = (blocks: number[][], dims: [number, number, number] = [1, 1, 1], extra: number[][] = []): Uint8Array =>
    gzip(
      root("", [
        tComp("Schematic", [
          tInt("Version", 3),
          tInt("DataVersion", DV),
          tShort("Width", dims[0]),
          tShort("Height", dims[1]),
          tShort("Length", dims[2]),
          ...extra,
          ...(blocks.length > 0 ? [tComp("Blocks", blocks)] : []),
        ]),
      ]),
    );
  const pal = tComp("Palette", [tInt("minecraft:stone", 0)]);

  function code(bytes: Uint8Array): string | undefined {
    const r = read(bytes);
    return r.ok ? undefined : r.error.code;
  }

  test("garbage, empty and truncated gzip never throw", () => {
    expect(code(new Uint8Array())).toBe("bad_params");
    expect(code(Uint8Array.of(1, 2, 3, 4))).toBe("bad_params");
    const good = write(mk([2, 2, 2])).bytes;
    expect(code(good.slice(0, good.length - 8))).toBe("bad_params");
    expect(code(good.slice(0, 5))).toBe("bad_params");
  });

  test("depth bomb", () => {
    let t: NbtValue = nbt.compound({});
    for (let i = 0; i < 100; i++) t = nbt.compound({ a: t });
    const raw = encodeNbt("", nbt.compound({ Schematic: t }));
    expect(read(raw).ok).toBe(false);
    const bomb = Uint8Array.from([10, 0, 0, ...Array.from({ length: 5000 }, () => [10, 0, 1, 97]).flat()]);
    expect(read(bomb).ok).toBe(false);
  });

  test("huge and zero dimensions", () => {
    expect(code(v3([pal, tBytes("Data", [0])], [257, 1, 1]))).toBe("too_large");
    expect(code(v3([pal, tBytes("Data", [0])], [256, 256, 256]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [0])], [0, 1, 1]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [0])], [65535, 1, 1]))).toBe("too_large");
  });

  test("bad Version and missing tags", () => {
    const badVersion = gzip(root("", [tComp("Schematic", [tInt("Version", 9)])]));
    expect(code(badVersion)).toBe("bad_params");
    expect(code(gzip(root("", [])))).toBe("bad_params");
    expect(code(v3([]))).toBe("bad_params"); // no Blocks
    expect(code(v3([tBytes("Data", [0])]))).toBe("bad_params"); // no Palette
    expect(code(v3([pal]))).toBe("bad_params"); // no Data
    const noDv = gzip(
      root("", [
        tComp("Schematic", [
          tInt("Version", 3),
          tShort("Width", 1),
          tShort("Height", 1),
          tShort("Length", 1),
          tComp("Blocks", [pal, tBytes("Data", [0])]),
        ]),
      ]),
    );
    expect(code(noDv)).toBe("bad_params");
  });

  test("bad data: unlisted index, truncated varint, long varint, wrong count", () => {
    expect(code(v3([pal, tBytes("Data", [5])]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [0x80])]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [0x80, 0x80, 0x80, 0x80, 0x80, 0x01])]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [0, 0])]))).toBe("bad_params");
    expect(code(v3([pal, tBytes("Data", [])]))).toBe("bad_params");
  });

  test("bad palette: duplicate index, negative index, non-int value", () => {
    const dup = tComp("Palette", [tInt("minecraft:stone", 0), tInt("minecraft:dirt", 0)]);
    expect(code(v3([dup, tBytes("Data", [0])]))).toBe("bad_params");
    const neg = tComp("Palette", [tInt("minecraft:stone", -1)]);
    expect(code(v3([neg, tBytes("Data", [0])]))).toBe("bad_params");
    const str2 = tComp("Palette", [tStr("minecraft:stone", "x")]);
    expect(code(v3([str2, tBytes("Data", [0])]))).toBe("bad_params");
  });

  test("a malformed block state in the palette becomes air with a warning", () => {
    const p = tComp("Palette", [tInt("minecraft:oak_stairs[facing=sideways]", 0)]);
    const r = readOk(v3([p, tBytes("Data", [0])]));
    expect(getBlock(r.draft, [0, 0, 0]).id).toBe("minecraft:air");
    expect(r.warnings.length).toBe(1);
  });

  test("a __proto__ palette key is plain data", () => {
    const p = tComp("Palette", [tInt("__proto__", 0)]);
    const r = readOk(v3([p, tBytes("Data", [0])]));
    expect(getBlock(r.draft, [0, 0, 0]).id).toBe("minecraft:air");
  });
});
