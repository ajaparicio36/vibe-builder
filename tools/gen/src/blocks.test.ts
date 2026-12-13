import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SPEC_DIR } from "./paths.ts";
import { asArray, asNumber, asRecord, asString } from "./json.ts";

const read = (name: string): Record<string, unknown> =>
  asRecord(JSON.parse(readFileSync(path.join(SPEC_DIR, name), "utf8")) as unknown, name);

const file = read("blocks-26.4.json");
const blocks = asRecord(file["blocks"], "blocks");
const blockItems = read("block-items.json");

describe("spec/blocks-26.4.json", () => {
  it("has a plausible dataVersion", () => {
    expect(asNumber(file["dataVersion"], "dataVersion")).toBeGreaterThan(4000);
  });

  it("describes oak_stairs", () => {
    const stairs = asRecord(blocks["minecraft:oak_stairs"], "oak_stairs");
    expect(asString(stairs["type"], "type")).toBe("minecraft:stair");
    expect(Object.keys(asRecord(stairs["properties"], "properties")).sort()).toEqual([
      "facing",
      "half",
      "shape",
      "waterlogged",
    ]);
  });

  it("gives every block a type and sorted tags", () => {
    for (const [id, raw] of Object.entries(blocks)) {
      const block = asRecord(raw, id);
      expect(asString(block["type"], `${id}.type`)).toMatch(/^minecraft:[a-z_0-9]+$/);
      const tags = asArray(block["tags"], `${id}.tags`).map((t) => asString(t, id));
      expect(tags, id).toEqual([...tags].sort());
    }
  });
});

describe("spec/block-items.json", () => {
  it("covers every block with an item id or null", () => {
    expect(Object.keys(blockItems).sort()).toEqual(Object.keys(blocks).sort());
    for (const [id, item] of Object.entries(blockItems)) {
      expect(item === null || (typeof item === "string" && item.startsWith("minecraft:")), id).toBe(true);
    }
  });
});
