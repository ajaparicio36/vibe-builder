import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020Module from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { asArray, asRecord, asString, isRecord } from "./json.ts";
import { SPEC_DIR } from "./paths.ts";

const Ajv2020 = Ajv2020Module as unknown as typeof Ajv2020Module.default;

const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8")) as unknown;

const GROUPS = {
  Blocks: ["search_blocks", "block_info"],
  Draft: [
    "new_draft",
    "set_blocks",
    "apply_ops",
    "fill",
    "replace",
    "shape",
    "roof",
    "place",
    "transform",
    "clear",
  ],
  Inspect: ["stats", "slice", "lint", "diff"],
  See: ["render"],
  History: ["checkpoint", "revert"],
  Finish: ["plan_parts", "submit_for_review", "record_verdict", "finalize", "export_to_minecraft"],
  Load: ["load_schematic", "list_schematics"],
} satisfies Record<string, string[]>;
const TOOL_NAMES = Object.values(GROUPS).flat().sort();
const NO_DRAFT = ["new_draft", "load_schematic", "list_schematics", "search_blocks", "block_info", "export_to_minecraft"];
const MUTATING = ["set_blocks", "fill", "replace", "shape", "roof", "place", "transform", "clear"];
const COMBINATORS = ["oneOf", "anyOf", "allOf", "enum", "not"];

interface Tool {
  name: string;
  group: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const root = asRecord(readJson(path.join(SPEC_DIR, "tools.json")), "tools.json");
const defs = asRecord(root["$defs"], "$defs");
const tools: Tool[] = asArray(root["tools"], "tools").map((raw, i) => {
  const t = asRecord(raw, `tools[${i}]`);
  return {
    name: asString(t["name"], "name"),
    group: asString(t["group"], "group"),
    description: asString(t["description"], "description"),
    inputSchema: asRecord(t["inputSchema"], "inputSchema"),
  };
});
const toolByName = (name: string): Tool => {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  return tool;
};
const propsOf = (schema: Record<string, unknown>): Record<string, unknown> =>
  asRecord(schema["properties"], "properties");
const requiredOf = (schema: Record<string, unknown>): string[] =>
  asArray(schema["required"], "required").map((r) => asString(r, "required"));
const bundled = (tool: Tool): Record<string, unknown> => ({ ...tool.inputSchema, $defs: defs });

const ajv = new Ajv2020({ strict: true, allErrors: true });
const validators = new Map(tools.map((t) => [t.name, ajv.compile(bundled(t))]));
const validatorOf = (name: string): ReturnType<typeof ajv.compile> => {
  const v = validators.get(name);
  if (!v) throw new Error(`no validator ${name}`);
  return v;
};

/** Every object schema that lists properties must be closed, and every $ref must point into $defs. */
function walk(node: unknown, where: string, problems: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((n, i) => {
      walk(n, `${where}[${i}]`, problems);
    });
    return;
  }
  if (!isRecord(node)) return;
  if (node["type"] === "object" && ("properties" in node || "patternProperties" in node)) {
    if (node["additionalProperties"] !== false) problems.push(`${where}: object is not closed`);
  }
  const ref = node["$ref"];
  if (typeof ref === "string") {
    const m = /^#\/\$defs\/(\w+)$/.exec(ref);
    if (!m || !(m[1] ?? "" in defs)) problems.push(`${where}: bad $ref ${ref}`);
  }
  for (const [k, v] of Object.entries(node)) walk(v, `${where}.${k}`, problems);
}

describe("spec/tools.json structure", () => {
  it("has exactly the 26 tools, in the catalog groups", () => {
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
    expect(TOOL_NAMES).toHaveLength(26);
    for (const [group, names] of Object.entries(GROUPS)) {
      expect(tools.filter((t) => t.group === group).map((t) => t.name).sort(), group).toEqual([...names].sort());
    }
  });

  it("compiles every bundled inputSchema with Ajv 2020 (strict)", () => {
    expect(validators.size).toBe(26);
  });

  it("uses plain closed objects with no top-level combinators", () => {
    for (const t of tools) {
      const s = t.inputSchema;
      expect(s["type"], t.name).toBe("object");
      expect(s["additionalProperties"], t.name).toBe(false);
      for (const c of COMBINATORS) expect(s, `${t.name} has top-level ${c}`).not.toHaveProperty(c);
      for (const r of requiredOf(s)) expect(Object.keys(propsOf(s)), `${t.name}.${r}`).toContain(r);
    }
  });

  it("closes every object schema and resolves every $ref", () => {
    const problems: string[] = [];
    walk(root, "tools.json", problems);
    expect(problems).toEqual([]);
  });

  it("requires draft exactly on the draft tools and describes everything", () => {
    for (const t of tools) {
      expect(t.description.length, t.name).toBeGreaterThan(20);
      const props = propsOf(t.inputSchema);
      expect(Object.keys(props).includes("draft"), t.name).toBe(!NO_DRAFT.includes(t.name));
      if (props["draft"]) expect(requiredOf(t.inputSchema), t.name).toContain("draft");
      for (const [k, v] of Object.entries(props)) {
        expect(asString(asRecord(v, k)["description"], `${t.name}.${k}.description`).length, `${t.name}.${k}`).toBeGreaterThan(0);
      }
    }
  });

  it("makes each Op variant its tool's properties minus draft plus op", () => {
    const variants = asArray(asRecord(defs["Op"], "Op")["oneOf"], "Op.oneOf").map((v) => asRecord(v, "variant"));
    expect(variants).toHaveLength(MUTATING.length);
    const seen: string[] = [];
    for (const v of variants) {
      const props = propsOf(v);
      const name = asString(asRecord(props["op"], "op")["const"], "op.const");
      seen.push(name);
      const tool = toolByName(name);
      const expected = [...Object.keys(propsOf(tool.inputSchema)).filter((k) => k !== "draft"), "op"].sort();
      expect(Object.keys(props).sort(), name).toEqual(expected);
      expect([...requiredOf(v)].sort(), name).toEqual(
        ["op", ...requiredOf(tool.inputSchema).filter((k) => k !== "draft")].sort(),
      );
      expect(v["additionalProperties"], name).toBe(false);
    }
    expect(seen.sort()).toEqual([...MUTATING].sort());
  });
});

describe("spec/tools.json schemas behave", () => {
  const good = "minecraft:oak_stairs[facing=north,half=bottom]";
  const cases: [tool: string, input: unknown, ok: boolean][] = [
    ["block_info", { id: good }, true],
    ["block_info", { id: "@wall" }, false],
    ["search_blocks", { query: "stairs", limit: 26 }, false],
    ["new_draft", { name: "a", type: "other", size: [64, 1, 1], palette: { wall: good } }, true],
    ["new_draft", { name: "a", type: "other", size: [257, 1, 1], palette: {} }, false],
    ["new_draft", { name: "a", type: "other", size: [1, 193, 1], palette: {} }, false],
    ["new_draft", { name: "a", type: "other", size: [256, 192, 256], palette: {} }, true],
    ["new_draft", { name: "a", type: "other", size: [1, 1, 1], palette: { wall: "@floor" } }, false],
    ["new_draft", { name: "A", type: "other", size: [1, 1, 1], palette: {} }, false],
    ["set_blocks", { draft: "d", entries: [{ x: 0, y: 0, z: 0, state: "@wall" }] }, true],
    ["set_blocks", { draft: "d", entries: [] }, false],
    ["fill", { draft: "d", from: [0, 0, 0], to: [1, 1, 1], block: "@Wall", mode: "solid" }, false],
    ["fill", { draft: "d", from: [0, 0, 0], to: [1.5, 1, 1], block: "@wall", mode: "solid" }, false],
    ["fill", { draft: "d", from: [0, 0, 0], to: [1, 1, 1], block: "@wall" }, false],
    ["apply_ops", { draft: "d", ops: [{ op: "clear", region: { from: [0, 0, 0], to: [1, 1, 1] } }] }, true],
    ["apply_ops", { draft: "d", ops: [{ op: "clear", draft: "d", region: { from: [0, 0, 0], to: [1, 1, 1] } }] }, false],
    ["apply_ops", { draft: "d", ops: [{ op: "stats" }] }, false],
    ["apply_ops", { draft: "d", ops: [] }, false],
    ["load_schematic", { name: "Castle Final" }, true],
    ["load_schematic", { name: "../x" }, false],
    ["load_schematic", { name: "a/b" }, false],
    ["load_schematic", { name: "a\\b" }, false],
    ["load_schematic", { name: ".hidden" }, false],
    ["load_schematic", { name: "" }, false],
    ["list_schematics", {}, true],
    ["list_schematics", { extra: 1 }, false],
    ["render", { draft: "d", view: "iso_ne", size: 255 }, false],
    ["render", { draft: "d", view: "layer", layerY: 3, grid: true }, true],
    ["transform", { draft: "d", region: { from: [0, 0, 0], to: [1, 1, 1] }, action: "rotate", turns: 4 }, false],
  ];
  it.each(cases)("%s %j -> %s", (tool, input, ok) => {
    expect(validatorOf(tool)(input)).toBe(ok);
  });
});

/** Returns a problem description, or undefined when `state` names a real block with valid properties. */
function stateProblem(state: string, blocks: Record<string, unknown>): string | undefined {
  const m = /^(?:([a-z0-9_.-]+):)?([a-z0-9_./-]+)(?:\[([^\]]*)\])?$/.exec(state);
  if (!m?.[2]) return `${state}: cannot parse`;
  const id = `${m[1] ?? "minecraft"}:${m[2]}`;
  const block = blocks[id];
  if (block === undefined) return `${state}: unknown block ${id}`;
  const allowed = asRecord(asRecord(block, id)["properties"], `${id}.properties`);
  const seen = new Set<string>();
  for (const pair of (m[3] ?? "").split(",").filter((p) => p !== "")) {
    const [k, v] = pair.split("=");
    if (k === undefined || v === undefined) return `${state}: bad pair ${pair}`;
    if (seen.has(k)) return `${state}: duplicate property ${k}`;
    seen.add(k);
    const values = allowed[k];
    if (!Array.isArray(values)) return `${state}: ${id} has no property ${k}`;
    if (!values.includes(v)) return `${state}: ${v} is not a value of ${id}.${k}`;
  }
  return undefined;
}

const blocksFile = asRecord(readJson(path.join(SPEC_DIR, "blocks-26.4.json")), "blocks-26.4.json");
const blocks = asRecord(blocksFile["blocks"], "blocks");

describe("state parser", () => {
  it.each([
    ["minecraft:oak_stairs[facing=north,half=top]", true],
    ["oak_stairs", true],
    ["minecraft:spruce_log[axis=y]", true],
    ["minecraft:oak_stairs[facing=up]", false],
    ["minecraft:oak_stairs[axis=y]", false],
    ["minecraft:oak_stairs[facing=north,facing=south]", false],
    ["minecraft:not_a_block", false],
    ["other:oak_stairs", false],
  ])("%s -> %s", (state, ok) => {
    expect(stateProblem(state, blocks) === undefined).toBe(ok);
  });
});

const optStr = (v: unknown, what: string): string[] => (v === undefined ? [] : [asString(v, what)]);

/** Every BlockRef an op mentions. */
function blockRefs(op: Record<string, unknown>): string[] {
  const name = asString(op["op"], "op");
  switch (name) {
    case "set_blocks":
      return asArray(op["entries"], "entries").map((e) => asString(asRecord(e, "entry")["state"], "state"));
    case "fill":
    case "shape":
      return [asString(op["block"], "block")];
    case "replace":
      return [asString(op["from"], "from"), asString(op["to"], "to")];
    case "roof":
      return [asString(op["stairs"], "stairs"), ...optStr(op["slab"], "slab")];
    case "place": {
      const params = op["params"] === undefined ? {} : asRecord(op["params"], "params");
      return [...optStr(op["block"], "block"), ...optStr(params["sill"], "sill")];
    }
    default:
      return [];
  }
}

type Vec = [number, number, number];
const asVec = (v: unknown, what: string): Vec => {
  const a = asArray(v, what);
  return [a[0], a[1], a[2]] as Vec;
};

/** Every coordinate an op mentions. */
function vectors(op: Record<string, unknown>): Vec[] {
  const region = (): Vec[] => {
    const r = asRecord(op["region"], "region");
    return [asVec(r["from"], "from"), asVec(r["to"], "to")];
  };
  switch (asString(op["op"], "op")) {
    case "set_blocks":
      return asArray(op["entries"], "entries").map((e) => {
        const r = asRecord(e, "entry");
        return [r["x"], r["y"], r["z"]] as Vec;
      });
    case "fill":
      return [asVec(op["from"], "from"), asVec(op["to"], "to")];
    case "shape": {
      const p = asRecord(op["params"], "params");
      return ["from", "to", "center"].filter((k) => p[k] !== undefined).map((k) => asVec(p[k], k));
    }
    case "place":
      return [asVec(op["at"], "at")];
    case "transform":
      return [...region(), ...(op["to"] === undefined ? [] : [asVec(op["to"], "to")])];
    case "replace":
      return op["region"] === undefined ? [] : region();
    default:
      return region();
  }
}

const FIXTURES_DIR = path.join(SPEC_DIR, "fixtures");
const fixtureFiles = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith(".ops.json")).sort();

describe("spec/fixtures", () => {
  it("has the two fixtures", () => {
    expect(fixtureFiles).toEqual(["small-cabin.ops.json", "wall-and-door.ops.json"]);
  });

  describe.each(fixtureFiles)("%s", (file) => {
    const fx = asRecord(readJson(path.join(FIXTURES_DIR, file)), file);
    const palette = asRecord(fx["palette"], "palette");
    const ops = asArray(fx["ops"], "ops").map((o) => asRecord(o, "op"));
    const size = asVec(fx["size"], "size");

    it("has exactly size, palette and ops", () => {
      expect(Object.keys(fx).sort()).toEqual(["ops", "palette", "size"]);
    });

    it("validates against new_draft and apply_ops", () => {
      const nd = validatorOf("new_draft");
      expect(nd({ type: "other", name: "fixture", size, palette }), JSON.stringify(nd.errors)).toBe(true);
      const ap = validatorOf("apply_ops");
      expect(ap({ draft: "fixture", ops }), JSON.stringify(ap.errors)).toBe(true);
    });

    it("uses only real states and defined roles", () => {
      const problems: string[] = [];
      for (const [role, state] of Object.entries(palette)) {
        const p = stateProblem(asString(state, role), blocks);
        if (p) problems.push(`palette.${role}: ${p}`);
      }
      ops.forEach((op, i) => {
        for (const ref of blockRefs(op)) {
          if (ref.startsWith("@")) {
            if (!(ref.slice(1) in palette)) problems.push(`ops[${i}]: undefined role ${ref}`);
          } else {
            const p = stateProblem(ref, blocks);
            if (p) problems.push(`ops[${i}]: ${p}`);
          }
        }
      });
      expect(problems).toEqual([]);
    });

    it("keeps every coordinate inside the draft", () => {
      const problems: string[] = [];
      ops.forEach((op, i) => {
        for (const v of vectors(op)) {
          if (!v.every((c, axis) => Number.isInteger(c) && c >= 0 && c < size[axis]!)) {
            problems.push(`ops[${i}]: [${v.join(",")}] outside ${size.join("x")}`);
          }
        }
      });
      expect(problems).toEqual([]);
    });
  });
});
