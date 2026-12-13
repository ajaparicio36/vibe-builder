import { readFileSync } from "node:fs";
import { asRecord } from "./json.ts";

export type BlockItems = Record<string, string | null>;

export function loadOverrides(file: string): Record<string, string | null> {
  const raw = asRecord(JSON.parse(readFileSync(file, "utf8")) as unknown, file);
  return Object.fromEntries(
    Object.entries(raw).map(([k, v]) => {
      if (v !== null && typeof v !== "string") throw new Error(`${file}: ${k} must be a string or null`);
      return [k, v];
    }),
  );
}

/** Identity where the item registry has the same id; hand overrides win; fails loudly on gaps. */
export function buildBlockItems(
  blockIds: readonly string[],
  itemIds: ReadonlySet<string>,
  overrides: Record<string, string | null>,
): BlockItems {
  const blocks = new Set(blockIds);
  const problems: string[] = [];
  for (const [k, v] of Object.entries(overrides)) {
    if (!blocks.has(k)) problems.push(`override key is not a block: ${k}`);
    if (v !== null && !itemIds.has(v)) problems.push(`override ${k} -> ${v}: not an item`);
  }
  const out: BlockItems = {};
  const unmapped: string[] = [];
  for (const id of blockIds) {
    if (id in overrides) out[id] = overrides[id] ?? null;
    else if (itemIds.has(id)) out[id] = id;
    else unmapped.push(id);
  }
  if (unmapped.length > 0) problems.push(`blocks with no item and no override:\n  ${unmapped.join("\n  ")}`);
  if (problems.length > 0) throw new Error(`block-items: ${problems.join("\n")}`);
  return out;
}
