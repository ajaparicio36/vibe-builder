import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import { asArray, asRecord, asString, isRecord } from "./json.ts";

export interface BlockDef {
  type: string;
  properties: Record<string, string[]>;
  default: Record<string, string>;
  tags: string[];
}

export interface BlocksFile {
  minecraftVersion: string;
  dataVersion: number;
  blocks: Record<string, BlockDef>;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8")) as unknown;
}

function stringMap(v: unknown, what: string): Record<string, string> {
  return Object.fromEntries(Object.entries(asRecord(v, what)).map(([k, x]) => [k, asString(x, `${what}.${k}`)]));
}

/** The inner server jar the bundler extracts: it holds data/ and version.json. */
export function innerServerJar(cache: string, version: string): string {
  return path.join(cache, "versions", version, `server-${version}.jar`);
}

export function readDataVersion(innerJar: string): number {
  const files = unzipSync(readFileSync(innerJar), { filter: (f) => f.name === "version.json" });
  const raw = files["version.json"];
  if (!raw) throw new Error("version.json missing in server jar");
  const v = asRecord(JSON.parse(Buffer.from(raw).toString("utf8")) as unknown, "version.json")["world_version"];
  if (typeof v !== "number") throw new Error("version.json: world_version is not a number");
  return v;
}

const TAG_DIR = "data/minecraft/tags/block/";

/** block id -> sorted "minecraft:<path>" tags containing it, `#tag` references resolved. */
export function readBlockTags(innerJar: string, blockIds: ReadonlySet<string>): Map<string, string[]> {
  const files = unzipSync(readFileSync(innerJar), {
    filter: (f) => f.name.startsWith(TAG_DIR) && f.name.endsWith(".json"),
  });
  const raw = new Map<string, unknown[]>();
  for (const [name, bytes] of Object.entries(files)) {
    const id = `minecraft:${name.slice(TAG_DIR.length, -".json".length)}`;
    const doc = asRecord(JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown, name);
    raw.set(id, asArray(doc["values"], `${name}.values`));
  }
  if (raw.size === 0) throw new Error(`no block tags found under ${TAG_DIR} in ${innerJar}`);

  const resolved = new Map<string, Set<string>>();
  const resolve = (tag: string, stack: string[]): Set<string> => {
    const done = resolved.get(tag);
    if (done) return done;
    if (stack.includes(tag)) throw new Error(`tag cycle: ${[...stack, tag].join(" -> ")}`);
    const entries = raw.get(tag);
    if (!entries) throw new Error(`unknown tag ${tag}`);
    const out = new Set<string>();
    for (const e of entries) {
      const required = isRecord(e) ? e["required"] !== false : true;
      const id = asString(isRecord(e) ? e["id"] : e, `${tag} entry`);
      if (id.startsWith("#")) {
        const ref = id.slice(1);
        if (!raw.has(ref) && !required) continue;
        for (const b of resolve(ref, [...stack, tag])) out.add(b);
      } else if (blockIds.has(id)) {
        out.add(id);
      } else if (required && id.startsWith("minecraft:")) {
        throw new Error(`tag ${tag} names unknown block ${id}`);
      }
    }
    resolved.set(tag, out);
    return out;
  };

  const byBlock = new Map<string, string[]>();
  for (const tag of [...raw.keys()].sort()) {
    for (const b of resolve(tag, [])) byBlock.set(b, [...(byBlock.get(b) ?? []), tag]);
  }
  return byBlock;
}

/** "StairBlock" -> "minecraft:stair", "Block" -> "minecraft:block", "IronBarsBlock" -> "minecraft:iron_bars". */
export function blockTypeId(className: string): string {
  const base = className === "Block" ? className : className.replace(/Block$/, "");
  return `minecraft:${base.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}`;
}

function listJars(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".jar"))
    .map((f) => path.join(dir, f));
}

/**
 * 26.4's blocks report has no definition.type, so ask the game for each block's Java class
 * (tools/gen/java/BlockClasses.java) and derive the type id from its name.
 */
export function readBlockTypes(java: string, cache: string, version: string, probeSource: string): Map<string, string> {
  const out = path.join(cache, "block-classes.tsv");
  const cp = [innerServerJar(cache, version), ...listJars(path.join(cache, "libraries"))].join(path.delimiter);
  const r = spawnSync(java, ["-cp", cp, probeSource, out], { cwd: cache, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`BlockClasses probe failed (${String(r.status)}): ${r.stderr}`);
  const types = new Map<string, string>();
  for (const line of readFileSync(out, "utf8").split("\n")) {
    if (!line) continue;
    const [id, cls] = line.split("\t");
    if (id === undefined || cls === undefined) throw new Error(`bad probe line: ${line}`);
    types.set(id, blockTypeId(cls.trim()));
  }
  return types;
}

export interface Reports {
  blockKeys: string[];
  blocks: Record<string, Omit<BlockDef, "tags" | "type">>;
  itemIds: Set<string>;
}

export function readReports(cache: string): Reports {
  const reports = path.join(cache, "generated", "reports");
  const blocksRaw = asRecord(readJson(path.join(reports, "blocks.json")), "blocks.json");
  const blocks: Reports["blocks"] = {};
  for (const [id, b] of Object.entries(blocksRaw)) {
    const rec = asRecord(b, id);
    const props = rec["properties"] === undefined ? {} : asRecord(rec["properties"], `${id}.properties`);
    const states = asArray(rec["states"], `${id}.states`).map((s) => asRecord(s, `${id} state`));
    const def = states.find((s) => s["default"] === true);
    if (!def) throw new Error(`${id}: no default state`);
    blocks[id] = {
      properties: Object.fromEntries(
        Object.entries(props).map(([k, vs]) => [k, asArray(vs, `${id}.${k}`).map((v) => asString(v, `${id}.${k}`))]),
      ),
      default: def["properties"] === undefined ? {} : stringMap(def["properties"], `${id} default`),
    };
  }
  const registries = asRecord(readJson(path.join(reports, "registries.json")), "registries.json");
  const items = asRecord(asRecord(registries["minecraft:item"], "minecraft:item")["entries"], "item entries");
  return { blockKeys: Object.keys(blocks), blocks, itemIds: new Set(Object.keys(items)) };
}

export function buildBlocksFile(
  version: string,
  dataVersion: number,
  reports: Reports,
  types: Map<string, string>,
  tags: Map<string, string[]>,
): BlocksFile {
  const blocks: Record<string, BlockDef> = {};
  for (const [id, b] of Object.entries(reports.blocks)) {
    const type = types.get(id);
    if (type === undefined) throw new Error(`no block type from probe for ${id}`);
    blocks[id] = { type, ...b, tags: [...(tags.get(id) ?? [])].sort() };
  }
  for (const id of types.keys()) {
    if (!(id in blocks)) throw new Error(`probe knows block ${id} that blocks.json lacks`);
  }
  return { minecraftVersion: version, dataVersion, blocks };
}
