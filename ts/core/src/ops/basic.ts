import { getBlock, getKey, setBlock, transact, type Draft } from "../draft.js";
import type { Registry } from "../registry.js";
import { formatState } from "../state.js";
import { fail, ok, type BlockState, type CoreError, type OpResult, type Result, type Vec3 } from "../types.js";
import {
  checkPoint,
  checkRegion,
  forBox,
  normRegion,
  resolveBlock,
  type ClearInput,
  type FillInput,
  type ReplaceInput,
  type SetBlocksInput,
} from "./inputs.js";

const AIR: BlockState = { id: "minecraft:air", props: {} };

/** Writes s at (x,y,z) unless the cell already holds `key`; true when it changed. */
function put(d: Draft, x: number, y: number, z: number, s: BlockState, key: string): boolean {
  const p: Vec3 = [x, y, z];
  if (getKey(d, p) === key) return false;
  setBlock(d, p, s);
  return true;
}

// ---- set_blocks ----

export function setBlocks(d: Draft, input: SetBlocksInput, reg: Registry): Result<OpResult> {
  const { entries } = input;
  if (entries.length === 0) return fail("bad_params", "entries must contain at least one { x, y, z, state }.");
  return transact(d, (work) => {
    const warnings: string[] = [];
    const errors: CoreError[] = [];
    const cache = new Map<string, Result<BlockState>>();
    const original = new Map<string, { p: Vec3; key: string }>(); // before this op: gives a net `changed`
    let applied = 0;

    entries.forEach((e, i) => {
      const p: Vec3 = [e.x, e.y, e.z];
      let state = cache.get(e.state);
      if (!state) {
        state = resolveBlock(work, e.state, reg, "state");
        cache.set(e.state, state);
      }
      const at = checkPoint(work, p, "position");
      const err = !at.ok ? at.error : !state.ok ? state.error : undefined;
      if (err) {
        errors.push(err);
        warnings.push(`#${i} (${p.join(",")}): ${err.message}`);
        return;
      }
      if (!state.ok) return;
      const cell = p.join(",");
      if (!original.has(cell)) original.set(cell, { p, key: getKey(work, p) });
      setBlock(work, p, state.value);
      applied++;
    });

    const [first] = errors;
    if (applied === 0 && first) return { ok: false, error: first };
    let changed = 0;
    for (const { p, key } of original.values()) if (getKey(work, p) !== key) changed++;
    if (warnings.length > 0) warnings.push(`applied ${applied} of ${entries.length} entries.`);
    return ok({ changed, warnings });
  });
}

// ---- fill ----

export function fill(d: Draft, input: FillInput, reg: Registry): Result<OpResult> {
  const a = checkPoint(d, input.from, "from");
  if (!a.ok) return a;
  const b = checkPoint(d, input.to, "to");
  if (!b.ok) return b;
  const block = resolveBlock(d, input.block, reg, "block");
  if (!block.ok) return block;
  const { min, max } = normRegion({ from: input.from, to: input.to });
  const key = formatState(block.value, reg);
  const { mode } = input;
  const airKey = formatState(AIR, reg);

  const act = (x: number, y: number, z: number): "block" | "air" | "skip" => {
    const side = x === min[0] || x === max[0] || z === min[2] || z === max[2];
    const shell = side || y === min[1] || y === max[1];
    switch (mode) {
      case "solid":
        return "block";
      case "walls":
        return side ? "block" : "skip";
      case "outline":
        return shell ? "block" : "skip";
      case "hollow":
        return shell ? "block" : "air";
    }
  };

  return transact(d, (work) => {
    let changed = 0;
    forBox(min, max, (x, y, z) => {
      const what = act(x, y, z);
      if (what === "skip") return;
      if (what === "block" ? put(work, x, y, z, block.value, key) : put(work, x, y, z, AIR, airKey)) changed++;
    });
    return ok({ changed, warnings: [] });
  });
}

// ---- replace ----

/** Properties written inside `[...]` of a literal block text (no defaults); empty for ids and roles. */
function listedProps(text: string): Record<string, string> {
  const open = text.indexOf("[");
  if (text.trim().startsWith("@") || open < 0) return {};
  const body = text.slice(open + 1, text.lastIndexOf("]"));
  const out: Record<string, string> = {};
  for (const tok of body.split(",")) {
    const [k, v] = tok.split("=").map((s) => s.trim());
    if (k && v) out[k] = v;
  }
  return out;
}

export function replace(d: Draft, input: ReplaceInput, reg: Registry): Result<OpResult> {
  let box: { min: Vec3; max: Vec3 };
  if (input.region) {
    const r = checkRegion(d, input.region, "region");
    if (!r.ok) return r;
    box = r.value;
  } else {
    box = { min: [0, 0, 0], max: [d.size[0] - 1, d.size[1] - 1, d.size[2] - 1] };
  }

  // from: validate the text, then match by id (role or bare id) or by the listed properties only.
  const from = resolveBlock(d, input.from, reg, "from");
  if (!from.ok) return from;
  const fromText = input.from.trim();
  const fromProps = listedProps(fromText);
  const subset = Object.entries(fromProps);
  const matches = (s: BlockState): boolean =>
    s.id === from.value.id && subset.every(([k, v]) => s.props[k] === v);

  const to = resolveBlock(d, input.to, reg, "to");
  if (!to.ok) return to;
  const explicit = listedProps(input.to);
  const toDef = reg.def(to.value.id);

  /** Target state for a source cell: the source's valid properties carry over unless `to` wrote them. */
  const target = (src: BlockState): { state: BlockState; key: string } => {
    const props: Record<string, string> = { ...to.value.props };
    for (const [k, v] of Object.entries(src.props)) {
      if (!Object.hasOwn(explicit, k) && toDef?.properties[k]?.includes(v)) props[k] = v;
    }
    const state: BlockState = { id: to.value.id, props };
    return { state, key: formatState(state, reg) };
  };

  return transact(d, (work) => {
    const memo = new Map<string, { state: BlockState; key: string } | null>();
    let changed = 0;
    forBox(box.min, box.max, (x, y, z) => {
      const p: Vec3 = [x, y, z];
      const before = getKey(work, p);
      let t = memo.get(before);
      if (t === undefined) {
        const src = getBlock(work, p);
        t = matches(src) ? target(src) : null;
        memo.set(before, t);
      }
      if (t && put(work, x, y, z, t.state, t.key)) changed++;
    });
    return ok({ changed, warnings: [] });
  });
}

// ---- clear ----

export function clear(d: Draft, input: ClearInput, reg: Registry): Result<OpResult> {
  const r = checkRegion(d, input.region, "region");
  if (!r.ok) return r;
  const airKey = formatState(AIR, reg);
  return transact(d, (work) => {
    let changed = 0;
    forBox(r.value.min, r.value.max, (x, y, z) => {
      if (put(work, x, y, z, AIR, airKey)) changed++;
    });
    return ok({ changed, warnings: [] });
  });
}
