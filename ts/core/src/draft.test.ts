import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  LOAD_MAX_SIZE,
  MAX_SIZE,
  checkpoint,
  checkpointDraft,
  cloneDraft,
  createDraft,
  cropDraft,
  deserializeDraft,
  draftFromGrid,
  forEachCell,
  getBlock,
  getKey,
  inBounds,
  listCheckpoints,
  resolveRef,
  revert,
  serializeDraft,
  setBlock,
  transact,
  type Draft,
} from "./draft.js";
import { gridHash } from "./hash.js";
import { loadRegistry } from "./registry.js";
import { nbt } from "./schem/nbt.js";
import { parseState } from "./state.js";
import { fail, ok, type BlockState, type Vec3 } from "./types.js";

const reg = loadRegistry();

function st(text: string): BlockState {
  const r = parseState(text, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

function mk(size: Vec3 = [3, 2, 4], palette: Record<string, string> = { wall: "spruce_planks" }): Draft {
  const r = createDraft("d1", "test", size, palette, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const STAIRS = "minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]";

describe("createDraft", () => {
  test("canonicalizes palette values and starts as air", () => {
    const d = mk([2, 2, 2], { "@wall": "oak_stairs[facing=east]" });
    expect(d.palette).toEqual({ wall: STAIRS });
    expect(getBlock(d, [1, 1, 1]).id).toBe("minecraft:air");
    expect(getKey(d, [0, 0, 0])).toBe("minecraft:air");
  });

  test("size limits", () => {
    expect(MAX_SIZE).toEqual([256, 192, 256]);
    for (const big of [[257, 1, 1], [1, 193, 1], [1, 1, 257]] as const) {
      const r = createDraft("d", "n", big, {}, reg);
      expect(r.ok || r.error.code).toBe("too_large");
    }
    expect(createDraft("d", "n", MAX_SIZE, {}, reg).ok).toBe(true);
    for (const bad of [[0, 1, 1], [1, 1.5, 1], [1, 1, -2]] as const) {
      const r = createDraft("d", "n", bad, {}, reg);
      expect(r.ok || r.error.code).toBe("bad_params");
    }
  });

  test("rejects a bad palette state with the role named", () => {
    const r = createDraft("d", "n", [1, 1, 1], { wall: "minecraft:nope" }, reg);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("unknown_block");
      expect(r.error.message).toContain("@wall");
    }
  });
});

describe("cells", () => {
  test("setBlock/getBlock/getKey round trip and bounds", () => {
    const d = mk();
    setBlock(d, [2, 1, 3], st("oak_stairs[facing=east]"));
    expect(getBlock(d, [2, 1, 3]).props["facing"]).toBe("east");
    expect(getKey(d, [2, 1, 3])).toBe(STAIRS);
    expect(inBounds(d, [2, 1, 3])).toBe(true);
    expect(inBounds(d, [3, 0, 0])).toBe(false);
    expect(inBounds(d, [0, -1, 0])).toBe(false);
    expect(inBounds(d, [0, 0.5, 0])).toBe(false);
    expect(getBlock(d, [9, 9, 9]).id).toBe("minecraft:air");
    expect(() => setBlock(d, [3, 0, 0], st("stone"))).toThrow();
  });

  test("forEachCell visits in x + z*W + y*W*L order", () => {
    const d = mk([2, 2, 2]);
    const seen: string[] = [];
    forEachCell(d, (x, y, z) => seen.push(`${x}${y}${z}`));
    expect(seen).toEqual(["000", "100", "001", "101", "010", "110", "011", "111"]);
    setBlock(d, [1, 0, 1], st("stone"));
    const keys: string[] = [];
    forEachCell(d, (_x, _y, _z, k) => keys.push(k));
    expect(keys[3]).toBe("minecraft:stone");
  });
});

describe("resolveRef", () => {
  test("role, literal, unknown role", () => {
    const d = mk();
    const role = resolveRef(d, "@wall", reg);
    expect(role.ok && role.value.id).toBe("minecraft:spruce_planks");
    const lit = resolveRef(d, " minecraft:stone ", reg);
    expect(lit.ok && lit.value.id).toBe("minecraft:stone");
    const bad = resolveRef(d, "@roof", reg);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.code).toBe("unknown_role");
      expect(bad.error.message).toContain("@wall");
    }
    expect(resolveRef(d, "@toString", reg).ok).toBe(false);
    const nonsense = resolveRef(d, "nonsense", reg);
    expect(nonsense.ok || nonsense.error.code).toBe("unknown_block");
  });
});

describe("clone and checkpoints", () => {
  test("clone is independent", () => {
    const d = mk();
    setBlock(d, [0, 0, 0], st("stone"));
    const c = cloneDraft(d);
    setBlock(c, [0, 0, 0], st("dirt"));
    c.palette["wall"] = "minecraft:dirt";
    expect(getKey(d, [0, 0, 0])).toBe("minecraft:stone");
    expect(d.palette["wall"]).toBe("minecraft:spruce_planks");
  });

  test("checkpoint, revert, list, unknown", () => {
    const d = mk();
    setBlock(d, [0, 0, 0], st("stone"));
    checkpoint(d, "a");
    setBlock(d, [0, 0, 0], st("dirt"));
    d.palette["wall"] = "minecraft:dirt";
    checkpoint(d, "b");
    expect(listCheckpoints(d)).toEqual(["a", "b"]);
    expect(revert(d, "a").ok).toBe(true);
    expect(getKey(d, [0, 0, 0])).toBe("minecraft:stone");
    expect(d.palette["wall"]).toBe("minecraft:spruce_planks");
    expect(listCheckpoints(d)).toEqual(["a", "b"]);
    const e = revert(d, "zzz");
    expect(e.ok).toBe(false);
    if (!e.ok) {
      expect(e.error.code).toBe("unknown_checkpoint");
      expect(e.error.allowed).toEqual(["a", "b"]);
    }
    const snap = checkpointDraft(d, "b");
    expect(snap.ok && getKey(snap.value, [0, 0, 0])).toBe("minecraft:dirt");
    expect(checkpointDraft(d, "zzz").ok).toBe(false);
  });
});

describe("serialize", () => {
  test("round trip keeps grid, palette, checkpoints and hash", () => {
    const d = mk();
    setBlock(d, [0, 0, 0], st("stone"));
    setBlock(d, [1, 0, 0], st("stone"));
    setBlock(d, [2, 1, 3], st("oak_stairs[facing=west]"));
    checkpoint(d, "first");
    setBlock(d, [0, 0, 0], st("dirt"));
    const json = serializeDraft(d);
    const back = deserializeDraft(JSON.parse(JSON.stringify(json)) as unknown, reg);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(gridHash(back.value, reg)).toBe(gridHash(d, reg));
    expect(back.value.palette).toEqual(d.palette);
    expect(listCheckpoints(back.value)).toEqual(["first"]);
    expect(revert(back.value, "first").ok).toBe(true);
    expect(getKey(back.value, [0, 0, 0])).toBe("minecraft:stone");
    expect(serializeDraft(back.value)).toEqual(serializeDraft(back.value));
    // runs are compact: 24 cells, 4 runs at most here
    expect(json.cells.length).toBeLessThan(8);
  });

  test("rejects malformed input", () => {
    const json = serializeDraft(mk());
    const cases: unknown[] = [
      null,
      { ...json, size: [1, 2] },
      { ...json, states: ["minecraft:stone"] },
      { ...json, cells: [[0, 5]] },
      { ...json, cells: [[7, 24]] },
      { ...json, states: ["minecraft:air", "minecraft:nope"] },
      { ...json, size: [99, 1, 1] },
    ];
    for (const c of cases) expect(deserializeDraft(c, reg).ok).toBe(false);
  });
});

describe("gridHash", () => {
  test("matches the documented formula and ignores state-table order", () => {
    const a = mk([2, 1, 1]);
    setBlock(a, [0, 0, 0], st("stone"));
    setBlock(a, [1, 0, 0], st("dirt"));
    const b = mk([2, 1, 1]);
    setBlock(b, [1, 0, 0], st("dirt"));
    setBlock(b, [0, 0, 0], st("stone"));
    expect(a.table.keys).not.toEqual(b.table.keys);
    expect(gridHash(a, reg)).toBe(gridHash(b, reg));
    const expected = createHash("sha1").update("2,1,1\nminecraft:stone\nminecraft:dirt").digest("hex");
    expect(gridHash(a, reg)).toBe(expected);
    setBlock(b, [0, 0, 0], st("granite"));
    expect(gridHash(a, reg)).not.toBe(gridHash(b, reg));
  });
});

describe("transact", () => {
  test("commits on ok, including palette and checkpoints", () => {
    const d = mk();
    const r = transact(d, (w) => {
      setBlock(w, [0, 0, 0], st("stone"));
      w.palette["x"] = "minecraft:stone";
      checkpoint(w, "inside");
      return ok({ changed: 1, warnings: [] });
    });
    expect(r.ok && r.value.changed).toBe(1);
    expect(getKey(d, [0, 0, 0])).toBe("minecraft:stone");
    expect(d.palette["x"]).toBe("minecraft:stone");
    expect(listCheckpoints(d)).toEqual(["inside"]);
  });

  test("leaves the draft untouched on failure", () => {
    const d = mk();
    const before = gridHash(d, reg);
    const r = transact(d, (w) => {
      setBlock(w, [0, 0, 0], st("stone"));
      return fail("bad_params", "nope");
    });
    expect(r.ok).toBe(false);
    expect(gridHash(d, reg)).toBe(before);
    expect(d.table.keys).toEqual(["minecraft:air"]);
  });
});

describe("loaded drafts and block entities", () => {
  const chest = { block: "minecraft:chest", id: "minecraft:chest", data: nbt.compound({ Lock: nbt.string("k") }) };

  test("createDraft takes a larger maxSize; deserialize accepts up to LOAD_MAX_SIZE", () => {
    expect(createDraft("d", "n", [1, LOAD_MAX_SIZE, 1], {}, reg).ok).toBe(false);
    expect(createDraft("d", "n", [1, LOAD_MAX_SIZE, 1], {}, reg, LOAD_MAX_SIZE).ok).toBe(true);
    const r = createDraft("d", "n", [LOAD_MAX_SIZE + 1, 1, 1], {}, reg, LOAD_MAX_SIZE);
    expect(!r.ok && r.error.code).toBe("too_large");
  });

  test("draftFromGrid interns states and rejects a mismatched grid", () => {
    const d = draftFromGrid("i", "n", [2, 1, 1], [st("stone"), st("glass")], Uint16Array.of(1, 0), new Map(), reg);
    if (!d.ok) throw new Error(d.error.message);
    expect(getKey(d.value, [0, 0, 0])).toBe("minecraft:glass");
    expect(getKey(d.value, [1, 0, 0])).toBe("minecraft:stone");
    expect(d.value.blockEntities.size).toBe(0);
    expect(draftFromGrid("i", "n", [2, 1, 1], [st("stone")], Uint16Array.of(0), new Map(), reg).ok).toBe(false);
  });

  test("blockEntities default empty, round trip, and are omitted from JSON when empty", () => {
    const d = mk();
    expect(d.blockEntities.size).toBe(0);
    expect("blockEntities" in serializeDraft(d)).toBe(false);
    const loaded = { ...d, blockEntities: new Map([["1,0,2", chest]]) };
    const json = JSON.parse(JSON.stringify(serializeDraft(loaded))) as unknown;
    const back = deserializeDraft(json, reg);
    if (!back.ok) throw new Error(back.error.message);
    expect(back.value.blockEntities.get("1,0,2")).toEqual(chest);
  });

  test("deserialize rejects bad blockEntities", () => {
    const base = JSON.parse(JSON.stringify(serializeDraft(mk()))) as Record<string, unknown>;
    for (const bad of [5, "!!!", "AAAA", Buffer.from("not nbt").toString("base64")]) {
      expect(deserializeDraft({ ...base, blockEntities: bad }, reg).ok).toBe(false);
    }
    const out = { ...mk(), blockEntities: new Map([["9,9,9", chest]]) };
    expect(deserializeDraft(JSON.parse(JSON.stringify(serializeDraft(out))), reg).ok).toBe(false);
  });

  test("clone, checkpoint and transact keep the same blockEntities", () => {
    const d = { ...mk(), blockEntities: new Map([["0,0,0", chest]]) };
    expect(cloneDraft(d).blockEntities).toBe(d.blockEntities);
    checkpoint(d, "a");
    const cp = checkpointDraft(d, "a");
    expect(cp.ok && cp.value.blockEntities).toBe(d.blockEntities);
    transact(d, (w) => {
      setBlock(w, [0, 0, 0], st("stone"));
      return ok({ changed: 1, warnings: [] });
    });
    expect(d.blockEntities.get("0,0,0")).toBe(chest);
  });
});

describe("cropDraft", () => {
  test("copies the box with its own origin, clips to the draft and rejects a box outside it", () => {
    const d = mk([6, 4, 5]);
    setBlock(d, [3, 2, 4], st("minecraft:stone"));
    const r = cropDraft(d, [9, 3, 4], [2, 1, 2]);
    if (!r.ok) throw new Error(r.error.message);
    const c = r.value;
    expect(c.origin).toEqual([2, 1, 2]);
    expect(c.draft.size).toEqual([4, 3, 3]);
    expect(getKey(c.draft, [1, 1, 2])).toBe("minecraft:stone");
    expect(getKey(c.draft, [0, 0, 0])).toBe("minecraft:air");
    const out = cropDraft(d, [10, 0, 0], [12, 1, 1]);
    expect(!out.ok && out.error.code).toBe("out_of_bounds");
  });
});
