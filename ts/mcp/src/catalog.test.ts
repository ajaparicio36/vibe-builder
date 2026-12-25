import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { specPath } from "@vibe-builder/core";
import Ajv2020Module from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { listTools, validateArgs, validateOp } from "./catalog.js";

const Ajv2020 = Ajv2020Module as unknown as typeof Ajv2020Module.default;

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../spec/fixtures/wall-and-door.ops.json", import.meta.url)), "utf8"),
) as unknown as { size: number[]; palette: Record<string, string>; ops: unknown[] };

const defsOf = (name: string): string[] => {
  const t = listTools().find((x) => x.name === name);
  const d = t?.inputSchema["$defs"];
  return typeof d === "object" && d !== null ? Object.keys(d) : [];
};
const message = (r: { ok: boolean; error?: { message: string } }): string => r.error?.message ?? "";
const omitMode = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== "mode"));
const goodFill = {
  draft: "d",
  from: [0, 0, 0],
  to: [1, 1, 1],
  block: "minecraft:stone",
  mode: "solid",
};

describe("listTools", () => {
  it("lists the 26 tools in tools.json order", () => {
    const raw = JSON.parse(readFileSync(specPath("tools.json"), "utf8")) as { tools: { name: string }[] };
    expect(listTools().map((t) => t.name)).toEqual(raw.tools.map((t) => t.name));
    expect(listTools()).toHaveLength(26);
  });

  it("trims $defs per tool", () => {
    expect(defsOf("list_schematics")).toEqual([]);
    expect(defsOf("apply_ops")).toContain("Op");
    expect(defsOf("fill")).toEqual(expect.arrayContaining(["Vec3", "BlockRef"]));
    expect(defsOf("fill")).not.toContain("Op");
  });

  it("every inputSchema compiles standalone", () => {
    for (const t of listTools()) {
      expect(() => new Ajv2020({ strict: false }).compile(t.inputSchema), t.name).not.toThrow();
    }
  });
});

describe("validateArgs", () => {
  it("accepts the fixture new_draft and an apply_ops envelope", () => {
    const nd = validateArgs("new_draft", { name: "wall", type: "other", size: fixture.size, palette: fixture.palette });
    expect(nd.ok, message(nd)).toBe(true);
    const ap = validateArgs("apply_ops", { draft: "d", ops: fixture.ops });
    expect(ap.ok, message(ap)).toBe(true);
  });

  it("apply_ops envelope does not check each op", () => {
    expect(validateArgs("apply_ops", { draft: "d", ops: [{ op: "nope" }] }).ok).toBe(true);
    expect(validateArgs("apply_ops", { draft: "d", ops: [] }).ok).toBe(false);
  });

  it("rejects an unknown tool", () => {
    const r = validateArgs("nope", {});
    expect(r).toMatchObject({ ok: false, error: { code: "bad_params", message: "unknown tool nope" } });
  });

  it("treats undefined arguments as {}", () => {
    expect(validateArgs("list_schematics", undefined).ok).toBe(true);
  });

  it("names a missing field, an extra field and enum values", () => {
    const noMode = omitMode(goodFill);
    expect(message(validateArgs("fill", noMode))).toContain("(field: mode)");
    expect(message(validateArgs("fill", { ...goodFill, extra: 1 }))).toContain("(field: extra)");
    const bad = message(validateArgs("fill", { ...goodFill, mode: "wat" }));
    expect(bad).toContain("/mode");
    expect(bad).toContain("allowed: solid, hollow, outline, walls");
  });
});

describe("validateOp", () => {
  const op = { op: "fill", from: goodFill.from, to: goodFill.to, block: goodFill.block, mode: "solid" };

  it("accepts a good fill op", () => {
    expect(validateOp(op).ok).toBe(true);
  });

  it("rejects an unknown op", () => {
    const r = validateOp({ op: "nope" });
    expect(message(r)).toContain("unknown op nope");
    expect(!r.ok && r.error.allowed).toContain("fill");
  });

  it("names mode for a fill op missing it, not set_blocks fields", () => {
    const noMode = omitMode(op);
    const m = message(validateOp(noMode));
    expect(m).toContain("(field: mode)");
    expect(m).not.toContain("entries");
  });
});
