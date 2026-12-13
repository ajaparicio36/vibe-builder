import type { Registry } from "./registry.js";

const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  wood: ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry", "pale_oak", "bamboo", "crimson", "warped", "planks", "log"],
  dark: ["dark_oak", "deepslate", "blackstone"],
  light: ["lantern", "torch", "glowstone", "sea_lantern", "shroomlight", "froglight"],
  glass: ["glass", "pane"],
};

const split = (s: string): string[] => s.toLowerCase().split(/[\s_\-/:]+/).filter((t) => t !== "");

export function searchBlocks(
  query: string,
  limit: number,
  reg: Registry,
): { id: string; properties: Record<string, string[]> }[] {
  const tokens = split(query);
  if (tokens.length === 0) return [];
  const scored: { id: string; score: number }[] = [];
  for (const id of reg.ids()) {
    const def = reg.def(id);
    if (!def) continue;
    const name = id.slice(id.indexOf(":") + 1);
    const parts = split(name);
    const padded = `_${name}_`;
    const tagParts = new Set(def.tags.flatMap(split));
    let score = 0;
    for (const t of tokens) {
      const exact = parts.includes(t) ? 4 : parts.some((p) => p.startsWith(t)) ? 2 : 0;
      const syn = SYNONYMS[t]?.some((x) => padded.includes(`_${x}_`)) ? 2 : 0;
      score += Math.max(exact, syn, tagParts.has(t) ? 1 : 0); // one value per token: the best match kind
    }
    if (score > 0) scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score || a.id.length - b.id.length || (a.id < b.id ? -1 : 1));
  return scored.slice(0, limit).map(({ id }) => ({
    id,
    properties: Object.fromEntries(
      Object.entries(reg.def(id)?.properties ?? {}).map(([k, v]) => [k, [...v]]),
    ),
  }));
}
