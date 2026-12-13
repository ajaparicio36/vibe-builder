import { describe, expect, test } from "vitest";
import { loadRegistry } from "./registry.js";
import { searchBlocks } from "./search.js";
import { formatState, parseState, stateKey, withProps } from "./state.js";
import type { BlockState, ErrorCode } from "./types.js";

const reg = loadRegistry();

function parseOk(text: string): BlockState {
  const r = parseState(text, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function parseCode(text: string): ErrorCode {
  const r = parseState(text, reg);
  if (r.ok) throw new Error(`expected error for ${text}`);
  return r.error.code;
}

describe("registry", () => {
  test("loads, caches and answers lookups", () => {
    expect(loadRegistry()).toBe(reg);
    expect(reg.dataVersion).toBeGreaterThan(0);
    expect(reg.has("minecraft:oak_stairs")).toBe(true);
    expect(reg.has("oak_stairs")).toBe(false);
    expect(reg.def("minecraft:oak_stairs")?.properties["half"]).toEqual(["top", "bottom"]);
    expect(reg.ids().length).toBeGreaterThan(1000);
    expect(reg.byTag("stairs")).toContain("minecraft:oak_stairs");
    expect(reg.byTag("minecraft:stairs")).toEqual(reg.byTag("stairs"));
    expect(reg.byTag("no_such_tag")).toEqual([]);
  });
});

describe("parseState", () => {
  test("namespace optional, defaults filled", () => {
    const s = parseOk("oak_stairs");
    expect(s.id).toBe("minecraft:oak_stairs");
    expect(s.props).toEqual({ facing: "north", half: "bottom", shape: "straight", waterlogged: "false" });
    expect(parseOk("minecraft:oak_stairs")).toEqual(s);
  });

  test("whitespace tolerated, given values override defaults", () => {
    const s = parseOk("  oak_stairs [ facing = south , half=top ] ");
    expect(s.props["facing"]).toBe("south");
    expect(s.props["half"]).toBe("top");
    expect(s.props["shape"]).toBe("straight");
    expect(parseOk("stone[]")).toEqual(parseOk("stone"));
  });

  test("unknown_block suggests up to 5 nearest ids", () => {
    const r = parseState("oak_stair", reg);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("unknown_block");
    expect(r.error.allowed).toContain("minecraft:oak_stairs");
    expect(r.error.allowed?.length).toBeLessThanOrEqual(5);
    expect(r.error.message).toContain("minecraft:oak_stairs");
    expect(parseCode("foo:oak_stairs")).toBe("unknown_block");
  });

  test("unknown_property lists the block's properties", () => {
    const r = parseState("oak_stairs[color=red]", reg);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("unknown_property");
    expect(r.error.allowed).toEqual(["facing", "half", "shape", "waterlogged"]);
    expect(r.error.message).toContain("waterlogged=true|false");
    expect(parseCode("stone[facing=north]")).toBe("unknown_property");
  });

  test("bad_value names the allowed values", () => {
    const r = parseState("oak_stairs[waterlogged=maybe]", reg);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("bad_value");
    expect(r.error.message).toContain("waterlogged must be true|false");
    expect(r.error.allowed).toEqual(["true", "false"]);
  });

  test("bad_syntax: malformed, duplicate, empty tokens", () => {
    for (const text of ["", "oak stairs", "oak_stairs[", "oak_stairs[facing]", "oak_stairs[facing=]", "oak_stairs[facing=north,]", "oak_stairs[facing=a=b]", "a:b:c"]) {
      expect(parseCode(text)).toBe("bad_syntax");
    }
    const dup = parseState("oak_stairs[facing=north,facing=south]", reg);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.message).toContain("Duplicate");
  });
});

describe("formatState", () => {
  test("canonical order is the registry key order, whatever the input order", () => {
    const expected = "minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]";
    expect(formatState(parseOk("oak_stairs"), reg)).toBe(expected);
    expect(formatState(parseOk("oak_stairs[waterlogged=false,shape=straight,half=bottom,facing=north]"), reg)).toBe(expected);
  });

  test("no brackets for propertyless blocks; round-trips; equal states share keys", () => {
    expect(formatState(parseOk("stone"), reg)).toBe("minecraft:stone");
    const a = parseOk("oak_stairs[half=top,facing=east]");
    const b = parseOk("minecraft:oak_stairs[facing=east,half=top]");
    expect(stateKey(a, reg)).toBe(stateKey(b, reg));
    expect(parseOk(formatState(a, reg))).toEqual(a);
    expect(stateKey(parseOk("oak_stairs[half=top]"), reg)).not.toBe(stateKey(a, reg));
  });
});

describe("withProps", () => {
  test("patches valid values and keeps the rest", () => {
    const r = withProps(parseOk("oak_stairs"), { facing: "west", half: "top" }, reg);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.props).toEqual({ facing: "west", half: "top", shape: "straight", waterlogged: "false" });
  });

  test("rejects unknown property and bad value", () => {
    const base = parseOk("oak_stairs");
    const unknown = withProps(base, { hinge: "left" }, reg);
    expect(unknown.ok || unknown.error.code).toBe("unknown_property");
    const bad = withProps(base, { facing: "up" }, reg);
    expect(bad.ok || bad.error.code).toBe("bad_value");
    const noBlock = withProps({ id: "minecraft:nope", props: {} }, {}, reg);
    expect(noBlock.ok || noBlock.error.code).toBe("unknown_block");
  });
});

describe("searchBlocks", () => {
  test("dark wood stairs -> dark_oak_stairs first", () => {
    const r = searchBlocks("dark wood stairs", 5, reg);
    expect(r[0]?.id).toBe("minecraft:dark_oak_stairs");
    expect(r[0]?.properties["half"]).toEqual(["top", "bottom"]);
  });

  test("tag path query returns blocks; limit and empty query", () => {
    const r = searchBlocks("mineable/axe", 10, reg);
    expect(r.length).toBe(10);
    for (const b of r) expect(reg.def(b.id)?.tags).toContain("minecraft:mineable/axe");
    expect(searchBlocks("", 5, reg)).toEqual([]);
    expect(searchBlocks("zzzzqqq", 5, reg)).toEqual([]);
  });

  test("ties: shorter id first, then alphabetical; separators split tokens", () => {
    expect(searchBlocks("oak-stairs", 3, reg).map((b) => b.id)[0]).toBe("minecraft:oak_stairs");
    expect(searchBlocks("minecraft:glass", 3, reg)[0]?.id).toBe("minecraft:glass");
  });
});
