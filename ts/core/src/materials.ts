import { readFileSync } from "node:fs";
import { specPath } from "./spec-path.js";
import { forEachCell } from "./draft.js";
import type { Draft } from "./draft.js";
import { isAirKey, keyId } from "./inspect.js";
import type { Registry } from "./registry.js";

export interface MaterialsList {
  items: { item: string; count: number }[];
  unobtainable: { block: string; count: number }[];
}

type ItemMap = Readonly<Record<string, string | null>>;

let itemMap: { file: string; items: ItemMap } | undefined;

function isItemMap(v: unknown): v is ItemMap {
  return (
    typeof v === "object" &&
    v !== null &&
    Object.values(v).every((x) => x === null || typeof x === "string")
  );
}

function loadItems(): ItemMap {
  const file = specPath("block-items.json");
  if (itemMap?.file === file) return itemMap.items;
  const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isItemMap(raw)) throw new Error("spec/block-items.json: expected an object of string | null");
  itemMap = { file, items: raw };
  return raw;
}

/** Items per placed block when the count is carried by a property. */
const COUNT_PROPS: readonly string[] = [
  "candles",
  "pickles",
  "eggs",
  "layers",
  "flower_amount",
  "segment_amount",
];
const SKIPPED_IDS: ReadonlySet<string> = new Set(["minecraft:piston_head", "minecraft:moving_piston"]);
const FLUIDS: ReadonlySet<string> = new Set(["minecraft:water", "minecraft:lava"]);

function propsOf(key: string): Record<string, string> {
  const props: Record<string, string> = {};
  const i = key.indexOf("[");
  if (i < 0) return props;
  for (const pair of key.slice(i + 1, -1).split(",")) {
    const eq = pair.indexOf("=");
    if (eq > 0) props[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return props;
}

/** How many items one cell of `key` costs (0 = free: second halves, flowing fluid, moving pistons). */
function itemsPerCell(key: string, id: string): number {
  if (SKIPPED_IDS.has(id)) return 0;
  const p = propsOf(key);
  if (p["half"] === "upper" || p["part"] === "head") return 0;
  if (FLUIDS.has(id)) return p["level"] === undefined || p["level"] === "0" ? 1 : 0;
  if (p["type"] === "double") return 2;
  for (const name of COUNT_PROPS) {
    const n = Number(p[name]);
    if (Number.isInteger(n) && n >= 1) return n;
  }
  return 1;
}

function sorted<K extends string>(m: Map<string, number>, field: K): ({ [P in K]: string } & { count: number })[] {
  return [...m]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([name, count]) => ({ [field]: name, count }) as { [P in K]: string } & { count: number });
}

export function materials(d: Draft, reg: Registry): MaterialsList {
  const itemOf = loadItems();
  const items = new Map<string, number>();
  const missing = new Map<string, number>();
  const air = new Map<string, boolean>();
  forEachCell(d, (_x, _y, _z, key) => {
    let isAir = air.get(key);
    if (isAir === undefined) {
      isAir = isAirKey(key, reg);
      air.set(key, isAir);
    }
    if (isAir) return;
    const id = keyId(key);
    const n = itemsPerCell(key, id);
    if (n === 0) return;
    const item = itemOf[id];
    const [bucket, name] = typeof item === "string" ? [items, item] : [missing, id];
    bucket.set(name, (bucket.get(name) ?? 0) + n);
  });
  return { items: sorted(items, "item"), unobtainable: sorted(missing, "block") };
}

const short = (id: string): string => (id.startsWith("minecraft:") ? id.slice("minecraft:".length) : id);

export function materialsMarkdown(list: MaterialsList, name: string): string {
  const lines = [`# Materials: ${name}`, "", "| Item | Count |", "| --- | ---: |"];
  for (const { item, count } of list.items) lines.push(`| ${short(item)} | ${count} |`);
  if (list.unobtainable.length > 0) {
    lines.push("", "Unobtainable blocks (no survival item):", "");
    for (const { block, count } of list.unobtainable) lines.push(`- ${short(block)} x${count}`);
  }
  const total = list.items.reduce((s, i) => s + i.count, 0);
  lines.push("", `Total: ${total} items`, "");
  return lines.join("\n");
}
