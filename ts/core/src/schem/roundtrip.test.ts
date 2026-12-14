import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  applyOps,
  autoShape,
  createDraft,
  gridHash,
  gunzip,
  loadRegistry,
  materials,
  parseOp,
  readSchem,
  writeSchem,
  type Draft,
  type Op,
  type SchemMeta,
  type Vec3,
} from "../index.js";

const reg = loadRegistry();
const DIR = fileURLToPath(new URL("../../../../spec/fixtures/", import.meta.url));
const WRITE = process.env["VIBE_WRITE_FIXTURES"] === "1";

interface Fixture {
  readonly size: Vec3;
  readonly palette: Record<string, string>;
  readonly ops: readonly unknown[];
}

function must<T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }, what: string): T {
  if (!r.ok) throw new Error(`${what}: ${r.error.message}`);
  return r.value;
}

function build(name: string): Draft {
  const fx = JSON.parse(readFileSync(`${DIR}${name}.ops.json`, "utf8")) as Fixture;
  const d = must(createDraft("fixture", name, fx.size, fx.palette, reg), "createDraft");
  const ops: Op[] = fx.ops.map((o, i) => must(parseOp(o), `op #${i}`));
  for (const [i, r] of applyOps(d, ops, reg).results.entries()) {
    if (!r.ok) throw new Error(`${name} op #${i}: ${r.error.code}: ${r.error.message}`);
  }
  autoShape(d, reg);
  return d;
}

const unzip = (b: Uint8Array): Uint8Array => must(gunzip(b), "gunzip");

describe.each(["wall-and-door", "small-cabin"])("fixture %s .schem", (name) => {
  const file = `${DIR}${name}.schem`;
  const meta = { name, date: 0 } satisfies SchemMeta;
  const d = build(name);
  const written = must(writeSchem(d, reg, meta), "writeSchem").bytes;

  if (WRITE) writeFileSync(file, written);

  test("writing twice gives identical bytes", () => {
    expect(Buffer.from(must(writeSchem(d, reg, meta), "writeSchem").bytes).equals(Buffer.from(written))).toBe(true);
  });

  test("matches the committed file (gunzipped bytes)", () => {
    expect(existsSync(file), `missing ${file}; run once with VIBE_WRITE_FIXTURES=1`).toBe(true);
    const committed = unzip(readFileSync(file));
    expect(Buffer.from(unzip(written)).equals(Buffer.from(committed))).toBe(true);
  });

  test("reads back to the committed grid hash and materials", () => {
    const back = must(readSchem(readFileSync(file), reg, "fixture", name), "readSchem");
    expect(back.warnings).toEqual([]);
    expect(gridHash(back.draft, reg)).toBe(readFileSync(`${DIR}${name}.hash`, "utf8").trim());

    const want = (JSON.parse(readFileSync(`${DIR}materials.json`, "utf8")) as Record<string, Record<string, number>>)[
      name
    ];
    const list = materials(back.draft, reg);
    expect(Object.fromEntries(list.items.map((i) => [i.item, i.count]))).toEqual(want);
    expect(list.unobtainable).toEqual([]);
  });
});
