import type { Draft } from "./draft.js";
import { clear, fill, replace, setBlocks } from "./ops/basic.js";
import type { Op } from "./ops/inputs.js";
import { place } from "./ops/place.js";
import { roof } from "./ops/roof.js";
import { shape } from "./ops/shape.js";
import { transform } from "./ops/transform.js";
import type { Registry } from "./registry.js";
import { fail, type OpResult, type Result } from "./types.js";

/** Apply one op (atomic: each op function commits only on success). */
export function applyOp(d: Draft, op: Op, reg: Registry): Result<OpResult> {
  switch (op.op) {
    case "set_blocks":
      return setBlocks(d, op, reg);
    case "fill":
      return fill(d, op, reg);
    case "replace":
      return replace(d, op, reg);
    case "clear":
      return clear(d, op, reg);
    case "shape":
      return shape(d, op, reg);
    case "transform":
      return transform(d, op, reg);
    case "roof":
      return roof(d, op, reg);
    case "place":
      return place(d, op, reg);
    default: {
      const unreachable: never = op;
      return fail("unknown_op", `unknown op ${JSON.stringify(unreachable)}`);
    }
  }
}

/** Run every op in order; a failed op leaves the draft as it was and the rest still run. */
export function applyOps(d: Draft, ops: readonly Op[], reg: Registry): { results: Result<OpResult>[] } {
  return { results: ops.map((op) => applyOp(d, op, reg)) };
}
