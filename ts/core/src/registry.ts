import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface BlockDef {
  readonly default: Readonly<Record<string, string>>;
  /** Property name -> allowed values; key order is the canonical property order. */
  readonly properties: Readonly<Record<string, readonly string[]>>;
  readonly tags: readonly string[];
  readonly type: string;
}

export interface Registry {
  readonly dataVersion: number;
  has(id: string): boolean;
  def(id: string): BlockDef | undefined;
  ids(): readonly string[];
  /** Block ids carrying the tag (given without `#`; `minecraft:` is implied). */
  byTag(tag: string): readonly string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isBlockDef(v: unknown): v is BlockDef {
  if (!isRecord(v)) return false;
  const { default: dflt, properties, tags, type } = v;
  return (
    isRecord(dflt) &&
    Object.values(dflt).every((x) => typeof x === "string") &&
    isRecord(properties) &&
    Object.values(properties).every(isStringArray) &&
    isStringArray(tags) &&
    typeof type === "string"
  );
}

function parseRegistry(raw: unknown, file: string): Registry {
  if (!isRecord(raw) || typeof raw["dataVersion"] !== "number" || !isRecord(raw["blocks"])) {
    throw new Error(`corrupt block registry ${file}: expected { dataVersion, blocks }`);
  }
  const blocks = new Map<string, BlockDef>();
  for (const [id, def] of Object.entries(raw["blocks"])) {
    if (!isBlockDef(def)) throw new Error(`corrupt block registry ${file}: bad entry ${id}`);
    blocks.set(id, def);
  }
  const idList: readonly string[] = [...blocks.keys()];
  let tagIndex: Map<string, string[]> | undefined;
  const reg: Registry = {
    dataVersion: raw["dataVersion"],
    has: (id) => blocks.has(id),
    def: (id) => blocks.get(id),
    ids: () => idList,
    byTag: (tag) => {
      if (!tagIndex) {
        tagIndex = new Map();
        for (const [id, def] of blocks) {
          for (const t of def.tags) tagIndex.set(t, [...(tagIndex.get(t) ?? []), id]);
        }
      }
      return tagIndex.get(tag.includes(":") ? tag : `minecraft:${tag}`) ?? [];
    },
  };
  return reg;
}

const cache = new Map<string, Registry>();

export function loadRegistry(version = "26.4"): Registry {
  const hit = cache.get(version);
  if (hit) return hit;
  if (!/^[0-9a-z.]+$/.test(version)) throw new Error(`bad registry version: ${version}`);
  const file = fileURLToPath(new URL(`../../../spec/blocks-${version}.json`, import.meta.url));
  const reg = parseRegistry(JSON.parse(readFileSync(file, "utf8")) as unknown, file);
  cache.set(version, reg);
  return reg;
}
