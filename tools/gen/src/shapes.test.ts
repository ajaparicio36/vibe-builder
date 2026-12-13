import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SPEC_DIR } from "./paths.ts";
import { asArray, asNumber, asRecord, asString } from "./json.ts";

const read = (name: string): Record<string, unknown> =>
  asRecord(JSON.parse(readFileSync(path.join(SPEC_DIR, name), "utf8")) as unknown, name);
const strings = (v: unknown, what: string): string[] => asArray(v, what).map((s) => asString(s, what));

interface Block {
  type: string;
  tags: string[];
  properties: Record<string, string[]>;
}
const blocks = new Map<string, Block>(
  Object.entries(asRecord(read("blocks-26.4.json")["blocks"], "blocks")).map(([id, raw]) => {
    const b = asRecord(raw, id);
    const props = asRecord(b["properties"], id);
    return [
      id,
      {
        type: asString(b["type"], id),
        tags: strings(b["tags"], id),
        properties: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, strings(v, k)])),
      },
    ];
  }),
);
const allTypes = new Set([...blocks.values()].map((b) => b.type));

const matchesTarget = (id: string, b: Block, target: string): boolean =>
  target.startsWith("#") ? b.tags.includes(target.slice(1)) : id === target;
const resolve = (target: string): string[] =>
  [...blocks].filter(([id, b]) => matchesTarget(id, b, target)).map(([id]) => id);

interface Part {
  when: Record<string, string>;
  boxes: number[][];
}
interface Shape {
  cross: boolean;
  parts: Part[];
}
interface ShapeMatch {
  match: string[];
  shape: string;
}

const shapesFile = read("shapes.json");
const shapes = new Map<string, Shape>(
  Object.entries(asRecord(shapesFile["shapes"], "shapes")).map(([name, raw]) => {
    const s = asRecord(raw, name);
    const cross = s["cross"] === undefined ? false : s["cross"] === true;
    const parts = asArray(s["parts"], `${name}.parts`).map((p): Part => {
      const part = asRecord(p, name);
      const when = part["when"] === undefined ? {} : asRecord(part["when"], name);
      return {
        when: Object.fromEntries(Object.entries(when).map(([k, v]) => [k, asString(v, k)])),
        boxes: asArray(part["boxes"], name).map((b) => asArray(b, name).map((n) => asNumber(n, name))),
      };
    });
    return [name, { cross, parts }];
  }),
);
const matchList: ShapeMatch[] = asArray(shapesFile["blocks"], "blocks").map((raw) => {
  const m = asRecord(raw, "match");
  const match = typeof m["match"] === "string" ? [m["match"]] : strings(m["match"], "match");
  return { match, shape: asString(m["shape"], "shape") };
});

const connect = read("connect-rules.json");
const KINDS = ["fence", "pane", "wall", "stairs", "redstone", "leaves"];
const rules = asArray(connect["rules"], "rules").map((r) => asRecord(r, "rule"));
const connectTargets = (): string[] => [
  ...strings(connect["solidExceptions"], "solidExceptions"),
  ...rules.flatMap((r) => [
    ...strings(r["match"], "match"),
    ...(r["families"] === undefined ? [] : asArray(r["families"], "families").flatMap((f) => strings(f, "family"))),
    ...(r["connectsTo"] === undefined ? [] : strings(r["connectsTo"], "connectsTo")),
  ]),
];

describe("spec/shapes.json", () => {
  it("has well-formed boxes in 0..16", () => {
    for (const [name, shape] of shapes) {
      expect(shape.parts.length, name).toBeGreaterThan(0);
      for (const box of shape.parts.flatMap((p) => p.boxes)) {
        expect(box, name).toHaveLength(6);
        for (const n of box) expect(n >= 0 && n <= 16, `${name} ${box.join(",")}`).toBe(true);
        expect(box[0]! < box[3]! && box[1]! < box[4]! && box[2]! < box[5]!, `${name} ${box.join(",")}`).toBe(true);
      }
    }
  });

  it("only names defined shapes and every shape is used", () => {
    const used = new Set(matchList.map((m) => m.shape));
    for (const name of used) expect(name === "cube" || shapes.has(name), name).toBe(true);
    for (const name of shapes.keys()) expect(used.has(name), `unused shape ${name}`).toBe(true);
  });

  it("matches only existing blocks and tags, each matching something", () => {
    for (const { match } of matchList) {
      for (const target of match) expect(resolve(target).length, target).toBeGreaterThan(0);
    }
  });

  it("resolves each block by first match with real `when` keys and values", () => {
    const resolved = new Map<string, string[]>();
    for (const [id, block] of blocks) {
      const hit = matchList.find((m) => m.match.some((t) => matchesTarget(id, block, t)));
      if (hit !== undefined) resolved.set(hit.shape, [...(resolved.get(hit.shape) ?? []), id]);
    }
    for (const [name, ids] of resolved) {
      const shape = shapes.get(name);
      if (shape === undefined) continue;
      for (const part of shape.parts) {
        for (const [key, value] of Object.entries(part.when)) {
          for (const id of ids) {
            expect(Object.keys(blocks.get(id)!.properties), `${name}: ${id} lacks ${key}`).toContain(key);
          }
          const values = new Set(ids.flatMap((id) => blocks.get(id)!.properties[key] ?? []));
          expect(values.has(value), `${name}: no block has ${key}=${value}`).toBe(true);
        }
      }
    }
  });

  it("covers the headline shapes", () => {
    const shapeOf = (id: string): string | undefined =>
      matchList.find((m) => m.match.some((t) => matchesTarget(id, blocks.get(id)!, t)))?.shape;
    expect(shapeOf("minecraft:oak_stairs")).toBe("stairs");
    expect(shapeOf("minecraft:oak_slab")).toBe("slab");
    expect(shapeOf("minecraft:oak_fence")).toBe("fence");
    expect(shapeOf("minecraft:glass_pane")).toBe("pane");
    expect(shapeOf("minecraft:short_grass")).toBe("cross");
    expect(shapeOf("minecraft:heavy_weighted_pressure_plate")).toBe("pressure_plate_weighted");
    expect(shapeOf("minecraft:stone")).toBeUndefined();
  });
});

describe("spec/connect-rules.json", () => {
  const full = strings(connect["fullTypes"], "fullTypes");
  const partial = strings(connect["partialTypes"], "partialTypes");

  it("splits all block types into disjoint full and partial sets", () => {
    expect(new Set(full).size).toBe(full.length);
    expect(full.filter((t) => partial.includes(t))).toEqual([]);
    expect([...full, ...partial].sort()).toEqual([...allTypes].sort());
  });

  it("has valid rule kinds and existing targets", () => {
    for (const r of rules) expect(KINDS).toContain(asString(r["kind"], "kind"));
    for (const target of connectTargets()) expect(resolve(target).length, target).toBeGreaterThan(0);
    for (const r of rules) expect(asString(r["notes"], "notes").length).toBeGreaterThan(20);
  });

  it("lists the vanilla solid exceptions", () => {
    const exceptions = new Set(strings(connect["solidExceptions"], "solidExceptions"));
    for (const e of [
      "#minecraft:leaves",
      "minecraft:barrier",
      "minecraft:pumpkin",
      "minecraft:carved_pumpkin",
      "minecraft:jack_o_lantern",
      "minecraft:melon",
      "#minecraft:shulker_boxes",
    ]) {
      expect(exceptions.has(e), e).toBe(true);
    }
  });

  it("keeps the nether brick fence out of the wooden family", () => {
    const fence = rules.find((r) => r["kind"] === "fence");
    const families = asArray(fence?.["families"], "families").map((f) => strings(f, "family"));
    expect(families).toContainEqual(["minecraft:nether_brick_fence"]);
    expect(resolve("#minecraft:wooden_fences")).not.toContain("minecraft:nether_brick_fence");
  });
});
