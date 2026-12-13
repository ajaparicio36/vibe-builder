import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asNumber, asRecord, asString } from "./json.ts";
import { loadPaletteData } from "./palette.ts";
import { SPEC_DIR } from "./paths.ts";

const read = (name: string): Record<string, unknown> =>
  asRecord(JSON.parse(readFileSync(path.join(SPEC_DIR, name), "utf8")) as unknown, name);

const blockIds = Object.keys(asRecord(read("blocks-26.4.json")["blocks"], "blocks"));
const palette = read("palette-26.4.json");
const colors = asRecord(palette["colors"], "colors");
const data = loadPaletteData();
const omit = new Set(data.omit);
const translucent = new Set(data.translucent);
const HEX = /^#[0-9a-f]{6}$/;

describe("spec/palette-26.4.json", () => {
  it("names the version", () => {
    expect(palette["minecraftVersion"]).toBe("26.4");
  });

  it("has an entry for every block except the omitted ones", () => {
    const expected = blockIds.filter((id) => !omit.has(id));
    expect(Object.keys(colors).sort()).toEqual(expected.sort());
  });

  it("uses lowercase #rrggbb on every face", () => {
    for (const [id, entry] of Object.entries(colors)) {
      const e = asRecord(entry, id);
      for (const face of ["top", "side", "bottom"]) expect(asString(e[face], `${id}.${face}`), `${id}.${face}`).toMatch(HEX);
    }
  });

  it("carries alpha only on allowlisted blocks, as 0..1 with 2 decimals", () => {
    for (const [id, entry] of Object.entries(colors)) {
      const alpha = asRecord(entry, id)["alpha"];
      if (!translucent.has(id)) {
        expect(alpha, id).toBeUndefined();
        continue;
      }
      const a = asNumber(alpha, `${id}.alpha`);
      expect(a, id).toBeGreaterThan(0);
      expect(a, id).toBeLessThanOrEqual(1);
      expect(Math.round(a * 100) / 100, id).toBe(a);
    }
  });

  it("only names real blocks in palette-data", () => {
    const known = new Set(blockIds);
    for (const id of [...data.omit, ...data.translucent, ...Object.keys(data.tints)]) expect(known.has(id), id).toBe(true);
  });

  it("tints grass_block's top but not its side", () => {
    const grass = asRecord(colors["minecraft:grass_block"], "grass_block");
    expect(grass["top"]).not.toBe(grass["side"]);
    expect(colors["minecraft:stone"]).toEqual({ top: "#7e7e7e", side: "#7e7e7e", bottom: "#7e7e7e" });
  });
});
