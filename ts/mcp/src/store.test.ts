import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkpoint, loadRegistry, setBlock, parseState, type Registry } from "@vibe-builder/core";
import { afterAll, describe, expect, it } from "vitest";
import { reviewSize } from "./finish.js";
import { checkpointLimit, DraftStore, MAX_CHECKPOINTS, trimCheckpoints } from "./store.js";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-store-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});
const reg: Registry = loadRegistry();
let n = 0;
const fresh = (): string => join(tmp, `w${n++}`);
const drafts = (work: string, ...p: string[]): string => join(work, ".vibe", "drafts", ...p);

function must<T>(r: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

describe("DraftStore ids", () => {
  it("numbers duplicate names -1, -2", () => {
    const s = new DraftStore(reg, fresh());
    expect(must(s.create("house", [4, 4, 4], {})).draft.id).toBe("house-1");
    expect(must(s.create("house", [4, 4, 4], {})).draft.id).toBe("house-2");
  });

  it("keeps a 64-char name within 64 chars and still valid", () => {
    const s = new DraftStore(reg, fresh());
    const name = "a".repeat(64);
    const a = must(s.create(name, [2, 2, 2], {})).draft.id;
    const b = must(s.create(name, [2, 2, 2], {})).draft.id;
    expect(a).toBe(`${"a".repeat(62)}-1`);
    expect(b).not.toBe(a);
    for (const id of [a, b]) expect(id).toMatch(/^[a-z0-9_-]{1,64}$/);
  });

  it("rejects an invalid name and a failed create leaves no id burned on disk", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    expect(s.create("../x", [2, 2, 2], {}).ok).toBe(false);
    expect(s.create("tower", [0, 2, 2], {}).ok).toBe(false);
    expect(must(s.create("tower", [2, 2, 2], {})).draft.id).toBe("tower-1");
  });

  it("two stores on one dir never hand out the same id", () => {
    const work = fresh();
    const a = new DraftStore(reg, work);
    const b = new DraftStore(reg, work);
    const ids = new Set<string>();
    for (let i = 0; i < 6; i++) {
      ids.add(must(a.create("x", [2, 2, 2], {})).draft.id);
      ids.add(must(b.create("x", [2, 2, 2], {})).draft.id);
    }
    expect(ids.size).toBe(12);
  });
});

describe("DraftStore get", () => {
  it("returns not_found for traversal ids without reading the target", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    must(s.create("house", [2, 2, 2], {}));
    writeFileSync(join(work, ".vibe", "x.json"), "{ not json"); // what drafts/../x.json would hit
    for (const id of ["../x", "a/b", "A", "", "con", "x".repeat(65)]) {
      const r = s.get(id);
      expect(r.ok, id).toBe(false);
      if (!r.ok) expect(r.error.code, id).toBe("not_found");
    }
    const missing = s.get("nope-1");
    expect(!missing.ok && missing.error.code).toBe("not_found");
  });

  it("restart loads the saved draft with the same seqs", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    const e = must(s.create("house", [3, 3, 3], { wall: "minecraft:stone" }));
    setBlock(e.draft, [1, 1, 1], must(parseState("minecraft:stone", reg)));
    checkpoint(e.draft, "cp");
    e.reviewSeq = 1;
    e.rounds = 2;
    expect(s.markEdited(e)).toBeUndefined();
    expect(s.markEdited(e)).toBeUndefined();
    expect(e.editSeq).toBe(2);

    const back = must(new DraftStore(reg, work).get("house-1"));
    expect([back.editSeq, back.reviewSeq, back.rounds]).toEqual([2, 1, 2]);
    expect(back.draft.palette).toEqual({ wall: "minecraft:stone" });
    expect([...back.draft.checkpoints.keys()]).toEqual(["cp"]);
    expect(back.draft.cells).toEqual(e.draft.cells);
  });

  it("names the file for corrupt content, bad fields and an inner id mismatch", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    must(s.create("house", [2, 2, 2], {}));
    const text = readFileSync(drafts(work, "house-1.json"), "utf8");
    const other = (mut: (j: Record<string, unknown>) => void): string => {
      const j = JSON.parse(text) as Record<string, unknown>;
      mut(j);
      return JSON.stringify(j);
    };
    const cases: Record<string, string> = {
      "junk-1": "{ not json",
      "empty-1": "",
      "ver-1": other((j) => (j["version"] = 2)),
      "seq-1": other((j) => (j["editSeq"] = 1.5)),
      "rev-1": other((j) => (j["reviewSeq"] = -2)),
      "draft-1": other((j) => (j["draft"] = { id: "draft-1" })),
      "mismatch-1": text, // inner id is house-1
    };
    mkdirSync(drafts(work), { recursive: true });
    for (const [id, body] of Object.entries(cases)) {
      writeFileSync(drafts(work, `${id}.json`), body);
      const r = new DraftStore(reg, work).get(id);
      expect(r.ok, id).toBe(false);
      if (!r.ok) {
        expect(r.error.code, id).toBe("bad_params");
        expect(r.error.message, id).toContain(`${id}.json`);
      }
    }
  });
});

describe("DraftStore saving", () => {
  it("markEdited bumps editSeq and persists", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    const e = must(s.create("a", [2, 2, 2], {}));
    s.markEdited(e);
    const saved = JSON.parse(readFileSync(drafts(work, "a-1.json"), "utf8")) as { editSeq: number; version: number };
    expect(saved.editSeq).toBe(1);
    expect(saved.version).toBe(1);
  });

  it("returns a warning instead of throwing when the write fails", () => {
    const work = fresh();
    const s = new DraftStore(reg, work);
    const e = must(s.create("a", [2, 2, 2], {}));
    rmSync(drafts(work, "a-1.json"));
    mkdirSync(drafts(work, "a-1.json")); // a directory where the file should be
    expect(s.save(e)).toMatch(/^warning: autosave failed: /);
  });
});

describe("trimCheckpoints", () => {
  it("keeps at most 32, dropping the oldest, and says so", () => {
    const s = new DraftStore(reg, fresh());
    const { draft } = must(s.create("a", [2, 2, 2], {}));
    for (let i = 0; i < MAX_CHECKPOINTS; i++) checkpoint(draft, `c${i}`);
    expect(trimCheckpoints(draft)).toBeUndefined();
    checkpoint(draft, "new");
    const note = trimCheckpoints(draft);
    expect(note).toContain("c0");
    expect(draft.checkpoints.size).toBe(MAX_CHECKPOINTS);
    expect(draft.checkpoints.has("c0")).toBe(false);
    expect(draft.checkpoints.has("new")).toBe(true);
  });
});

describe("size-scaled limits", () => {
  const sized = (size: [number, number, number]): Parameters<typeof checkpointLimit>[0] =>
    ({ size }) as unknown as Parameters<typeof checkpointLimit>[0];

  it("keeps 32 checkpoints for small drafts and at least 4 for the largest", () => {
    expect(checkpointLimit(sized([64, 64, 64]))).toBe(MAX_CHECKPOINTS);
    expect(checkpointLimit(sized([256, 192, 256]))).toBe(5);
    expect(checkpointLimit(sized([256, 256, 256]))).toBe(4);
  });

  it("sizes review images so a whole 64x48x64 part still gets 8 px per block", () => {
    expect(reviewSize([15, 12, 11], "iso_se")).toBe(768);
    expect(Math.floor((reviewSize([64, 48, 64], "iso_se") * 0.88) / 128)).toBe(8);
    expect(reviewSize([64, 48, 64], "front")).toBe(768);
    expect(reviewSize([256, 192, 256], "iso_se")).toBe(1536);
  });
});
