import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createDraft, type Draft } from "../draft.js";
import { loadRegistry } from "../registry.js";
import type { Vec3 } from "../types.js";
import { OP_KEYS, OP_NAMES, checkPoint, checkRegion, normRegion, parseOp, resolveBlock } from "./inputs.js";

const reg = loadRegistry();

function mk(size: Vec3 = [4, 3, 5]): Draft {
  const r = createDraft("d1", "t", size, { wall: "spruce_planks" }, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

interface ToolsFile {
  readonly tools: readonly { readonly name: string; readonly inputSchema: { readonly properties: Record<string, unknown> } }[];
  readonly $defs: {
    readonly Op: { readonly oneOf: readonly { readonly properties: Record<string, unknown> }[] };
  };
}
const tools = JSON.parse(readFileSync(new URL("../../../../spec/tools.json", import.meta.url), "utf8")) as ToolsFile;

describe("OP_KEYS vs spec/tools.json", () => {
  test.each(OP_NAMES)("%s keys match the tool's inputSchema minus draft", (name) => {
    const tool = tools.tools.find((t) => t.name === name);
    expect(tool).toBeDefined();
    const keys = Object.keys(tool?.inputSchema.properties ?? {}).filter((k) => k !== "draft");
    expect([...OP_KEYS[name]].sort()).toEqual(keys.sort());
  });

  test("keys match the $defs.Op forms minus op", () => {
    const forms = tools.$defs.Op.oneOf.map((f) => Object.keys(f.properties).filter((k) => k !== "op").sort());
    for (const name of OP_NAMES) expect(forms).toContainEqual([...OP_KEYS[name]].sort());
  });
});

describe("parseOp", () => {
  const valid: readonly unknown[] = [
    { op: "set_blocks", entries: [{ x: 0, y: 0, z: 0, state: "stone" }] },
    { op: "fill", from: [0, 0, 0], to: [1, 1, 1], block: "@wall", mode: "hollow" },
    { op: "replace", from: "oak_planks", to: "stone" },
    { op: "replace", region: { from: [0, 0, 0], to: [1, 1, 1] }, from: "oak_planks", to: "stone" },
    { op: "shape", kind: "sphere", block: "stone", params: { center: [1, 1, 1], radius: 2, hollow: true } },
    { op: "roof", region: { from: [0, 0, 0], to: [4, 0, 4] }, style: "gable", stairs: "oak_stairs", axis: "x" },
    { op: "place", feature: "door", at: [1, 0, 0], facing: "north", params: { hinge: "left" } },
    { op: "transform", region: { from: [0, 0, 0], to: [1, 1, 1] }, action: "rotate", turns: 2 },
    { op: "clear", region: { from: [0, 0, 0], to: [1, 1, 1] } },
  ];

  test.each(valid.map((v, i) => [i, v] as const))("accepts valid op #%i", (_i, v) => {
    const r = parseOp(v);
    expect(r.ok).toBe(true);
  });

  test("returns the same object on success", () => {
    const v = { op: "clear", region: { from: [0, 0, 0], to: [1, 1, 1] } };
    const r = parseOp(v);
    expect(r.ok && r.value).toBe(v);
  });

  function bad(v: unknown): { code: string; message: string } {
    const r = parseOp(v);
    if (r.ok) throw new Error("expected a failure");
    return r.error;
  }

  test("unknown op lists the allowed names", () => {
    const e = bad({ op: "dig" });
    expect(e.code).toBe("unknown_op");
    expect(e.message).toContain("set_blocks");
  });

  test("non-object input", () => {
    expect(bad("fill").code).toBe("bad_params");
    expect(bad(null).code).toBe("bad_params");
    expect(bad([]).code).toBe("bad_params");
  });

  test("missing required field is named", () => {
    const e = bad({ op: "fill", from: [0, 0, 0], to: [1, 1, 1], block: "stone" });
    expect(e.code).toBe("bad_params");
    expect(e.message).toContain("mode is required");
  });

  test("unknown field is rejected", () => {
    const e = bad({ op: "clear", region: { from: [0, 0, 0], to: [1, 1, 1] }, extra: 1 });
    expect(e.message).toContain("extra is not a known field");
  });

  test("float coordinate names the path", () => {
    const e = bad({ op: "fill", from: [0, 1.5, 0], to: [1, 1, 1], block: "stone", mode: "solid" });
    expect(e.code).toBe("bad_params");
    expect(e.message).toContain("from[1]");
  });

  test("float coordinate inside a region and an entry", () => {
    expect(bad({ op: "clear", region: { from: [0, 0, 0], to: [1, 1, NaN] } }).message).toContain("region.to[2]");
    const e = bad({
      op: "set_blocks",
      entries: [
        { x: 0, y: 0, z: 0, state: "stone" },
        { x: 0, y: 0, z: 0, state: "stone" },
        { x: 0.5, y: 0, z: 0, state: "stone" },
      ],
    });
    expect(e.message).toContain("entries[2].x");
  });

  test("bad enum value", () => {
    const e = bad({ op: "fill", from: [0, 0, 0], to: [1, 1, 1], block: "stone", mode: "fancy" });
    expect(e.message).toContain("mode must be one of");
  });

  test("empty entries and nested params", () => {
    expect(bad({ op: "set_blocks", entries: [] }).message).toContain("non-empty");
    expect(bad({ op: "shape", kind: "sphere", block: "stone", params: { radius: 1.5 } }).message).toContain(
      "params.radius",
    );
  });
});

describe("helpers", () => {
  test("normRegion orders corners", () => {
    expect(normRegion({ from: [3, 0, 2], to: [1, 2, 0] })).toEqual({ min: [1, 0, 0], max: [3, 2, 2] });
  });

  test("checkPoint: in bounds, out of bounds names size, non-integer", () => {
    const d = mk();
    expect(checkPoint(d, [3, 2, 4], "at").ok).toBe(true);
    const oob = checkPoint(d, [4, 0, 0], "at");
    expect(!oob.ok && oob.error.code).toBe("out_of_bounds");
    expect(!oob.ok && oob.error.message).toContain("4x3x5");
    const frac = checkPoint(d, [0, 0.5, 0], "at");
    expect(!frac.ok && frac.error.code).toBe("bad_params");
  });

  test("checkRegion names the failing corner", () => {
    const r = checkRegion(mk(), { from: [0, 0, 0], to: [9, 0, 0] }, "region");
    expect(!r.ok && r.error.message).toContain("region.to");
  });

  test("resolveBlock resolves roles and prefixes errors with the field", () => {
    const d = mk();
    const good = resolveBlock(d, "@wall", reg, "block");
    expect(good.ok && good.value.id).toBe("minecraft:spruce_planks");
    const bad = resolveBlock(d, "@nope", reg, "block");
    expect(!bad.ok && bad.error.message.startsWith("block: ")).toBe(true);
  });
});
