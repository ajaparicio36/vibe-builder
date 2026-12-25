import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { autoShape, cloneDraft, gridHash, loadRegistry, type Registry } from "@vibe-builder/core";
import { afterAll, describe, expect, it } from "vitest";
import { capWarnings, handlers, type Ctx, type ToolName, type ToolOutput } from "./handlers.js";
import { DraftStore } from "./store.js";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-handlers-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});
const reg: Registry = loadRegistry();

function ctx(): Ctx {
  const work = mkdtempSync(join(tmp, "w-"));
  return { reg, store: new DraftStore(reg, work), work };
}

function call(c: Ctx, name: ToolName, args: Record<string, unknown>): ToolOutput {
  const h = handlers[name];
  if (!h) throw new Error(`no handler ${name}`);
  return h(args, c);
}

function text(o: ToolOutput): string {
  const first = o.content[0];
  if (first?.type !== "text") throw new Error("expected text content");
  return first.text;
}

function json(o: ToolOutput): unknown {
  return JSON.parse(text(o));
}

interface Fixture {
  size: [number, number, number];
  palette: Record<string, string>;
  ops: unknown[];
}
const fixture = JSON.parse(
  readFileSync(new URL("../../../spec/fixtures/wall-and-door.ops.json", import.meta.url), "utf8"),
) as Fixture;

function newDraft(c: Ctx, name = "wall"): string {
  const o = call(c, "new_draft", { name, type: "other", size: fixture.size, palette: fixture.palette });
  expect(o.isError).toBeUndefined();
  return (json(o) as { draft: string }).draft;
}

describe("blocks", () => {
  it("search_blocks returns ids with properties", () => {
    const r = json(call(ctx(), "search_blocks", { query: "oak_door", limit: 3 })) as {
      id: string;
      properties: Record<string, string[]>;
    }[];
    expect(r.length).toBeGreaterThan(0);
    expect(r.length).toBeLessThanOrEqual(3);
    expect(r[0]).toHaveProperty("id");
    expect(r[0]).toHaveProperty("properties");
  });

  it("block_info returns properties, default and tags; unknown block is an error", () => {
    const r = json(call(ctx(), "block_info", { id: "minecraft:oak_door" })) as Record<string, unknown>;
    expect(r["properties"]).toHaveProperty("facing");
    expect(r).toHaveProperty("default");
    expect(r).toHaveProperty("tags");
    const bad = call(ctx(), "block_info", { id: "minecraft:not_a_block" });
    expect(bad.isError).toBe(true);
  });
});

describe("draft ops", () => {
  it("builds wall-and-door through apply_ops with zero lint errors and the fixture hash", () => {
    const c = ctx();
    const id = newDraft(c);
    const o = call(c, "apply_ops", { draft: id, ops: fixture.ops });
    const { results } = json(o) as { results: { ok: boolean }[] };
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    const l = json(call(c, "lint", { draft: id })) as { errors: number };
    expect(l.errors).toBe(0);
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    const expected = readFileSync(new URL("../../../spec/fixtures/wall-and-door.hash", import.meta.url), "utf8").trim();
    expect(gridHash(e.value.draft, reg)).toBe(expected);
  });

  it("a bad op does not stop the good ones and is reported", () => {
    const c = ctx();
    const id = newDraft(c);
    const bad = { op: "fill", from: [0, 0, 0], to: [1, 1, 0], block: "@wall" };
    const good = fixture.ops[0];
    const { results } = json(call(c, "apply_ops", { draft: id, ops: [bad, good, bad] })) as {
      results: { ok: boolean; error?: { code: string; message: string } }[];
    };
    expect(results.map((r) => r.ok)).toEqual([false, true, false]);
    expect(results[0]?.error?.message).toMatch(/mode/);
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    expect(e.value.editSeq).toBe(1);
  });

  it("editSeq increments only on success", () => {
    const c = ctx();
    const id = newDraft(c);
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    const seq0 = e.value.editSeq;
    const fail = call(c, "fill", { draft: id, from: [0, 0, 0], to: [1, 1, 0], block: "@wall" });
    expect(fail.isError).toBe(true);
    expect(e.value.editSeq).toBe(seq0);
    const ok = call(c, "fill", { draft: id, from: [0, 0, 0], to: [1, 1, 0], block: "@wall", mode: "solid" });
    expect(ok.isError).toBeUndefined();
    expect(json(ok)).toMatchObject({ changed: 4 });
    expect(e.value.editSeq).toBe(seq0 + 1);
    const none = call(c, "apply_ops", { draft: id, ops: [{ op: "nope" }] });
    expect(none.isError).toBeUndefined();
    expect(e.value.editSeq).toBe(seq0 + 1);
  });

  it("unknown draft id is a not_found error output", () => {
    const o = call(ctx(), "stats", { draft: "ghost" });
    expect(o.isError).toBe(true);
    expect(text(o)).toMatch(/^not_found:/);
  });
});

describe("inspect and history", () => {
  it("checkpoint, revert and diff", () => {
    const c = ctx();
    const id = newDraft(c);
    call(c, "fill", { draft: id, from: [0, 0, 0], to: [6, 0, 0], block: "@wall", mode: "solid" });
    const cp = json(call(c, "checkpoint", { draft: id, name: "base" })) as { checkpoints: string[] };
    expect(cp.checkpoints).toContain("base");
    const live = c.store.get(id);
    if (!live.ok) throw new Error("missing");
    const atBase = gridHash(live.value.draft, reg);
    call(c, "fill", { draft: id, from: [0, 1, 0], to: [6, 1, 0], block: "@wall", mode: "solid" });
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    const afterSecond = gridHash(e.value.draft, reg);
    expect(afterSecond).not.toBe(atBase);
    expect(json(call(c, "diff", { draft: id, checkpoint: "base" }))).toMatchObject({ changed: 7 });
    const seq = e.value.editSeq;
    const r = call(c, "revert", { draft: id, name: "base" });
    expect(r.isError).toBeUndefined();
    expect(e.value.editSeq).toBe(seq + 1);
    expect(gridHash(e.value.draft, reg)).toBe(atBase);
    expect(json(call(c, "diff", { draft: id, checkpoint: "base" }))).toMatchObject({ changed: 0 });
    expect(call(c, "revert", { draft: id, name: "missing" }).isError).toBe(true);
    expect(call(c, "diff", { draft: id, checkpoint: "missing" }).isError).toBe(true);
  });

  it("checkpoint does not bump editSeq", () => {
    const c = ctx();
    const id = newDraft(c);
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    call(c, "checkpoint", { draft: id, name: "a" });
    expect(e.value.editSeq).toBe(0);
  });

  it("slice returns plain text and rejects an index past the axis", () => {
    const c = ctx();
    const id = newDraft(c);
    call(c, "fill", { draft: id, from: [0, 0, 0], to: [6, 4, 0], block: "@wall", mode: "solid" });
    const ok = call(c, "slice", { draft: id, axis: "z", index: 0 });
    expect(ok.isError).toBeUndefined();
    expect(text(ok)).toMatch(/^[\x20-\x7e\n]+$/);
    const bad = call(c, "slice", { draft: id, axis: "z", index: 5 });
    expect(bad.isError).toBe(true);
    expect(text(bad)).toMatch(/^out_of_bounds:/);
  });
});

describe("render", () => {
  it("returns a PNG and does not mutate the live draft", () => {
    const c = ctx();
    const o = call(c, "new_draft", { name: "fence", type: "other", size: [4, 2, 1], palette: { f: "minecraft:oak_fence" } });
    const id = (json(o) as { draft: string }).draft;
    call(c, "fill", { draft: id, from: [0, 0, 0], to: [3, 0, 0], block: "@f", mode: "solid" });
    const e = c.store.get(id);
    if (!e.ok) throw new Error("missing");
    const before = gridHash(e.value.draft, reg);
    const shaped = cloneDraft(e.value.draft);
    autoShape(shaped, reg);
    expect(gridHash(shaped, reg)).not.toBe(before);
    const seq = e.value.editSeq;
    const r = call(c, "render", { draft: id, view: "iso_ne" });
    expect(r.isError).toBeUndefined();
    const [img, meta] = r.content;
    if (img?.type !== "image") throw new Error("expected image");
    expect(img.mimeType).toBe("image/png");
    const bytes = Buffer.from(img.data, "base64");
    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(meta?.type === "text" && JSON.parse(meta.text)).toMatchObject({ view: "iso_ne" });
    expect(gridHash(e.value.draft, reg)).toBe(before);
    expect(e.value.editSeq).toBe(seq);
  });
});

describe("warnings", () => {
  it("capWarnings keeps 20 and counts the rest", () => {
    const list = Array.from({ length: 25 }, (_, i) => `w${i}`);
    const capped = capWarnings(list);
    expect(capped).toHaveLength(21);
    expect(capped[20]).toBe("and 5 more");
    expect(capWarnings(list.slice(0, 20))).toHaveLength(20);
  });
});
