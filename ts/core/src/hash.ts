import { createHash } from "node:crypto";
import type { Draft } from "./draft.js";
import type { Registry } from "./registry.js";
import { formatState } from "./state.js";

const CHUNK = 4096;

/**
 * sha1 of `W,H,L\n` + canonical keys in x + z*W + y*W*L order joined by `\n`; independent of table order.
 * Hashed in chunks so a 256^3 draft never builds one giant string.
 */
export function gridHash(d: Draft, reg: Registry): string {
  const canon = d.table.states.map((s) => formatState(s, reg));
  const h = createHash("sha1").update(`${d.size.join(",")}\n`);
  const pending: string[] = [];
  let started = false;
  const flush = (): void => {
    if (pending.length === 0) return;
    h.update((started ? "\n" : "") + pending.join("\n"));
    started = true;
    pending.length = 0;
  };
  for (const i of d.cells) {
    pending.push(canon[i] ?? "minecraft:air");
    if (pending.length === CHUNK) flush();
  }
  flush();
  return h.digest("hex");
}
