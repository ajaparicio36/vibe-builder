import type { Registry } from "./registry.js";
import { searchBlocks } from "./search.js";
import { fail, ok, type BlockState, type Result } from "./types.js";

const STATE_RE = /^\s*(?:([a-z0-9_.-]+):)?([a-z0-9_./-]+)\s*(?:\[(.*)\])?\s*$/s;

/** Default state of a block id, or undefined when the registry does not know it. */
export function defaultState(id: string, reg: Registry): BlockState | undefined {
  const def = reg.def(id);
  return def ? { id, props: { ...def.default } } : undefined;
}

function checkProps(
  id: string,
  def: NonNullable<ReturnType<Registry["def"]>>,
  given: Readonly<Record<string, string>>,
): Result<BlockState> {
  for (const [k, v] of Object.entries(given)) {
    const allowed = def.properties[k];
    if (!allowed) {
      const names = Object.keys(def.properties);
      return fail(
        "unknown_property",
        names.length > 0
          ? `${id} has no property "${k}". Its properties: ${names.map((n) => `${n}=${(def.properties[n] ?? []).join("|")}`).join(", ")}.`
          : `${id} has no properties; write it as plain ${id}.`,
        names,
      );
    }
    if (!allowed.includes(v)) {
      return fail("bad_value", `${k} must be ${allowed.join("|")} (got "${v}") for ${id}.`, allowed);
    }
  }
  return ok({ id, props: { ...def.default, ...given } });
}

export function parseState(text: string, reg: Registry): Result<BlockState> {
  const m = STATE_RE.exec(text);
  if (!m) {
    return fail("bad_syntax", `Cannot parse block "${text}". Write ns:id[key=value,...], e.g. minecraft:oak_stairs[facing=north].`);
  }
  const id = `${m[1] ?? "minecraft"}:${m[2] ?? ""}`;
  const def = reg.def(id);
  if (!def) {
    const near = searchBlocks(m[2] ?? "", 5, reg).map((b) => b.id);
    return fail(
      "unknown_block",
      `Unknown block "${id}".${near.length > 0 ? ` Did you mean: ${near.join(", ")}?` : ""} Use search_blocks to find ids.`,
      near,
    );
  }
  const given: Record<string, string> = {};
  const body = m[3]?.trim() ?? "";
  if (body !== "") {
    for (const tok of body.split(",")) {
      const [k, v, ...rest] = tok.split("=").map((s) => s.trim());
      if (!k || !v || rest.length > 0) {
        return fail("bad_syntax", `Bad property "${tok.trim()}" in "${text}". Use key=value pairs separated by commas.`);
      }
      if (k in given) return fail("bad_syntax", `Duplicate property "${k}" in "${text}".`);
      given[k] = v;
    }
  }
  return checkProps(id, def, given);
}

/** Canonical form: properties in the registry's key order (alphabetical); no brackets when none. */
export function formatState(s: BlockState, reg: Registry): string {
  const order = Object.keys(reg.def(s.id)?.properties ?? {});
  const extra = Object.keys(s.props).filter((k) => !order.includes(k)).sort();
  const pairs = [...order, ...extra].filter((k) => k in s.props).map((k) => `${k}=${s.props[k] ?? ""}`);
  return pairs.length > 0 ? `${s.id}[${pairs.join(",")}]` : s.id;
}

export const stateKey: typeof formatState = formatState;

export function withProps(
  s: BlockState,
  patch: Readonly<Record<string, string>>,
  reg: Registry,
): Result<BlockState> {
  const def = reg.def(s.id);
  if (!def) return fail("unknown_block", `Unknown block "${s.id}". Use search_blocks to find ids.`);
  return checkProps(s.id, def, { ...s.props, ...patch });
}
