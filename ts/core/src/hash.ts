import { createHash } from "node:crypto";
import type { Draft } from "./draft.js";
import type { Registry } from "./registry.js";
import { formatState } from "./state.js";

/** sha1 of `W,H,L\n` + canonical keys in x + z*W + y*W*L order joined by `\n`; independent of table order. */
export function gridHash(d: Draft, reg: Registry): string {
  const canon = d.table.states.map((s) => formatState(s, reg));
  // cells are stored in x + z*W + y*W*L order
  const keys = Array.from(d.cells, (i) => canon[i] ?? "minecraft:air");
  return createHash("sha1").update(`${d.size.join(",")}\n${keys.join("\n")}`).digest("hex");
}
