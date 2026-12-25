import { describe, expect, test } from "vitest";
import { createDraft, setBlock, type Draft } from "./draft.js";
import { autoParts, checkParts, joinIssues, partContents, type Part } from "./parts.js";
import { loadRegistry } from "./registry.js";
import { parseState } from "./state.js";
import type { Vec3 } from "./types.js";

const reg = loadRegistry();

function mk(size: Vec3): Draft {
  const r = createDraft("d", "d", size, {}, reg);
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}
function box(d: Draft, a: Vec3, b: Vec3, text = "minecraft:stone"): void {
  const s = parseState(text, reg);
  if (!s.ok) throw new Error(s.error.message);
  for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) setBlock(d, [x, y, z], s.value);
}

describe("planning", () => {
  test("splits evenly, ground level first, and a one-part draft stays whole", () => {
    expect(autoParts([64, 48, 64])).toHaveLength(1);
    expect(autoParts([128, 48, 128])).toHaveLength(4);
    const p = autoParts([130, 60, 10]);
    expect(p.map((q) => [q.from[0], q.to[0], q.from[1], q.to[1]])).toEqual([
      [0, 42, 0, 29], [43, 86, 0, 29], [87, 129, 0, 29],
      [0, 42, 30, 59], [43, 86, 30, 59], [87, 129, 30, 59],
    ]);
    expect(autoParts([256, 192, 256])).toHaveLength(64);
    expect(checkParts([256, 192, 256], autoParts([256, 192, 256])).ok).toBe(true);
  });

  test("rejects overlaps, repeats, parts outside the draft and parts over 64 long; orders corners", () => {
    const code = (...parts: Part[]): string => {
      const r = checkParts([100, 50, 50], parts);
      return r.ok ? "ok" : r.error.code;
    };
    expect(code({ name: "a", from: [0, 0, 0], to: [9, 9, 9] }, { name: "b", from: [9, 0, 0], to: [12, 9, 9] })).toBe("bad_params");
    expect(code({ name: "a", from: [0, 0, 0], to: [9, 9, 9] }, { name: "a", from: [20, 0, 0], to: [22, 9, 9] })).toBe("bad_params");
    expect(code({ name: "a", from: [0, 0, 0], to: [9, 50, 9] })).toBe("out_of_bounds");
    expect(code({ name: "a", from: [0, 0, 0], to: [64, 9, 9] })).toBe("too_large");
    const r = checkParts([100, 50, 50], [{ name: "a", from: [9, 9, 9], to: [0, 3, 5] }]);
    expect(r.ok && r.value).toEqual([{ name: "a", from: [0, 3, 5], to: [9, 9, 9] }]);
  });

  test("tells filled parts from empty ones and finds blocks in no part", () => {
    const d = mk([20, 4, 4]);
    const parts: Part[] = [{ name: "a", from: [0, 0, 0], to: [9, 3, 3] }, { name: "b", from: [10, 0, 0], to: [15, 3, 3] }];
    box(d, [2, 0, 0], [2, 0, 0]);
    expect(partContents(d, reg, parts)).toEqual({ filled: new Set(["a"]), loose: undefined });
    box(d, [18, 1, 2], [18, 1, 2]);
    expect(partContents(d, reg, parts).loose).toEqual([18, 1, 2]);
  });
});

describe("joins", () => {
  const parts: Part[] = [{ name: "a", from: [0, 0, 0], to: [9, 9, 9] }, { name: "b", from: [10, 0, 0], to: [19, 9, 9] }];
  const kinds = (d: Draft, p: readonly Part[] = parts): string[] => joinIssues(d, reg, p).map((j) => j.kind);

  test("a wall that carries on is fine; shifted, stopped and changed ones are found", () => {
    const d = mk([20, 10, 10]);
    box(d, [0, 0, 4], [19, 5, 4]);
    expect(kinds(d)).toEqual([]);

    const shifted = mk([20, 10, 10]);
    box(shifted, [0, 0, 4], [9, 5, 4]);
    box(shifted, [10, 0, 6], [19, 5, 6]);
    const [issue] = joinIssues(shifted, reg, parts);
    expect(kinds(shifted)).toEqual(["offset"]); // once, not once per side
    expect(issue).toMatchObject({ parts: ["a", "b"], from: [9, 0, 4], to: [10, 5, 4] });
    expect(issue?.message).toContain("shifted by 2 on z");

    const stopped = mk([20, 10, 10]);
    box(stopped, [0, 0, 4], [9, 5, 4]);
    expect(kinds(stopped)).toEqual(["stops"]);

    const changed = mk([20, 10, 10]);
    box(changed, [0, 0, 4], [9, 5, 4]);
    box(changed, [10, 0, 4], [19, 5, 4], "minecraft:oak_planks");
    expect(kinds(changed)).toEqual(["material"]);
  });

  test("a wing closed off by an end wall may end at the join", () => {
    const d = mk([20, 10, 10]);
    box(d, [0, 0, 1], [9, 6, 8]);
    box(d, [1, 1, 2], [8, 5, 7], "minecraft:air");
    expect(kinds(d)).toEqual([]);
    box(d, [9, 1, 2], [9, 5, 7], "minecraft:air"); // the end wall is missing: open to the join
    expect(kinds(d)).toEqual(["stops"]);
  });

  test("works between a lower and an upper part", () => {
    const stacked: Part[] = [{ name: "low", from: [0, 0, 0], to: [9, 9, 9] }, { name: "high", from: [0, 10, 0], to: [9, 19, 9] }];
    const d = mk([10, 20, 10]);
    box(d, [0, 0, 3], [9, 9, 3]);
    box(d, [0, 10, 4], [9, 19, 4]);
    expect(kinds(d, stacked)).toEqual(["offset"]);
  });
});
