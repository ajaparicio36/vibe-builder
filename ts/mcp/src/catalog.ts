import { readFileSync } from "node:fs";
import { specPath } from "@vibe-builder/core";
import Ajv2020Module from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv/dist/2020.js";
import { mfail, mok } from "./files.js";
import type { McpResult } from "./files.js";

const Ajv2020 = Ajv2020Module as unknown as typeof Ajv2020Module.default;

export interface ToolDef {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

type Json = Record<string, unknown>;

function isRecord(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const REF_PREFIX = "#/$defs/";
const MAX_LINES = 5;

/** Adds `$defs` for every def the schema references, directly or through other defs. */
function withDefs(schema: Json, defs: Json): Json {
  const need = new Set<string>();
  const scan = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(scan);
    else if (isRecord(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (k === "$ref" && typeof v === "string" && v.startsWith(REF_PREFIX)) {
          const name = v.slice(REF_PREFIX.length);
          if (!need.has(name)) {
            need.add(name);
            scan(defs[name]);
          }
        } else scan(v);
      }
    }
  };
  scan(schema);
  if (need.size === 0) return schema;
  return { ...schema, $defs: Object.fromEntries([...need].map((n) => [n, defs[n]])) };
}

interface Catalog {
  readonly tools: readonly ToolDef[];
  readonly defs: Json;
}

let cached: Catalog | undefined;

function load(): Catalog {
  if (cached) return cached;
  const file = specPath("tools.json");
  const root: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(root) || !isRecord(root["$defs"]) || !Array.isArray(root["tools"])) {
    throw new Error(`${file}: expected { $defs, tools }`);
  }
  const defs = root["$defs"];
  const tools = root["tools"].map((t: unknown, i): ToolDef => {
    if (
      !isRecord(t) ||
      typeof t["name"] !== "string" ||
      typeof t["description"] !== "string" ||
      !isRecord(t["inputSchema"])
    ) {
      throw new Error(`${file}: tools[${i}] needs name, description, inputSchema`);
    }
    return {
      name: t["name"],
      description: t["description"],
      inputSchema: withDefs(t["inputSchema"], defs),
    };
  });
  cached = { tools, defs };
  return cached;
}

/** The tools in tools.json order; each inputSchema carries only the `$defs` it references. */
export function listTools(): readonly ToolDef[] {
  return load().tools;
}

const ajv = new Ajv2020({ logger: false, allErrors: true, strict: false });
const validators = new Map<string, ValidateFunction>();

function compiled(key: string, schema: () => Json): ValidateFunction {
  let v = validators.get(key);
  if (!v) {
    v = ajv.compile(schema());
    validators.set(key, v);
  }
  return v;
}

function line(e: ErrorObject): string {
  const p: Json = e.params;
  let out = `${e.instancePath === "" ? "(root)" : e.instancePath} ${e.message ?? "is invalid"}`;
  const field = p["additionalProperty"] ?? p["missingProperty"];
  if (typeof field === "string") out += ` (field: ${field})`;
  const allowed = p["allowedValues"];
  if (Array.isArray(allowed)) out += ` allowed: ${allowed.map(String).join(", ")}`;
  return out;
}

function check(v: ValidateFunction, args: unknown): McpResult<Json> {
  if (v(args)) return mok(args as Json);
  const lines = (v.errors ?? []).map(line);
  const more = lines.length > MAX_LINES ? [`... and ${lines.length - MAX_LINES} more`] : [];
  return mfail("bad_params", [...lines.slice(0, MAX_LINES), ...more].join("\n"));
}

/** Validates tool arguments (undefined = `{}`). apply_ops checks only its envelope; see validateOp. */
export function validateArgs(name: string, args: unknown): McpResult<Json> {
  const tool = listTools().find((t) => t.name === name);
  if (!tool) return mfail("bad_params", `unknown tool ${name}`);
  const v = compiled(name, () => {
    if (name !== "apply_ops") return tool.inputSchema;
    const props = tool.inputSchema["properties"];
    const ops = isRecord(props) ? props["ops"] : undefined;
    return {
      ...tool.inputSchema,
      $defs: undefined,
      properties: { ...(isRecord(props) ? props : {}), ops: { ...(isRecord(ops) ? ops : {}), items: { type: "object" } } },
    };
  });
  return check(v, args ?? {});
}

/** Validates one apply_ops op against the Op variant whose `op` const matches. */
export function validateOp(op: unknown): McpResult<Json> {
  const { defs } = load();
  const variants = isRecord(defs["Op"]) && Array.isArray(defs["Op"]["oneOf"]) ? defs["Op"]["oneOf"] : [];
  const byName = new Map<string, Json>();
  for (const x of variants) {
    const props = isRecord(x) && isRecord(x["properties"]) ? x["properties"] : undefined;
    const c = props && isRecord(props["op"]) ? props["op"]["const"] : undefined;
    if (isRecord(x) && typeof c === "string") byName.set(c, x);
  }
  const name = isRecord(op) ? op["op"] : undefined;
  if (typeof name !== "string") {
    return mfail("bad_params", "(root) must be an object with a string op (field: op)", [...byName.keys()]);
  }
  const variant = byName.get(name);
  if (!variant) return mfail("bad_params", `unknown op ${name} (field: op)`, [...byName.keys()]);
  return check(
    compiled(`op:${name}`, () => withDefs(variant, defs)),
    op,
  );
}
