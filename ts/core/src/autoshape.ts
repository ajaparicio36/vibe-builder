import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getBlock, setBlock, type Draft } from "./draft.js";
import type { Registry } from "./registry.js";
import { facingVector, oppositeFacing, rotateFacing } from "./rotate.js";
import { withProps } from "./state.js";
import type { BlockState, Facing, OpResult } from "./types.js";

export type RuleKind = "fence" | "pane" | "wall" | "stairs" | "redstone" | "leaves";

export interface ConnectRule {
  readonly kind: RuleKind;
  readonly match: readonly string[];
  readonly families?: readonly (readonly string[])[];
  readonly connectsTo?: readonly string[];
  readonly notes: string;
}

export interface ConnectRules {
  readonly fullTypes: readonly string[];
  readonly partialTypes: readonly string[];
  readonly solidExceptions: readonly string[];
  readonly rules: readonly ConnectRule[];
}

const KINDS = ["fence", "pane", "wall", "stairs", "redstone", "leaves"] as const satisfies readonly RuleKind[];
const FACINGS = ["north", "east", "south", "west"] as const satisfies readonly Facing[];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string");
}

function isRule(v: unknown): v is ConnectRule {
  if (!isRecord(v)) return false;
  const { kind, match, families, connectsTo, notes } = v;
  return (
    typeof kind === "string" &&
    (KINDS as readonly string[]).includes(kind) &&
    isStringArray(match) &&
    (families === undefined || (Array.isArray(families) && families.every(isStringArray))) &&
    (connectsTo === undefined || isStringArray(connectsTo)) &&
    typeof notes === "string"
  );
}

function parseRules(raw: unknown): ConnectRules {
  if (
    !isRecord(raw) ||
    !isStringArray(raw["fullTypes"]) ||
    !isStringArray(raw["partialTypes"]) ||
    !isStringArray(raw["solidExceptions"]) ||
    !Array.isArray(raw["rules"]) ||
    !raw["rules"].every(isRule)
  ) {
    throw new Error("corrupt spec/connect-rules.json: expected { fullTypes, partialTypes, solidExceptions, rules }");
  }
  return {
    fullTypes: raw["fullTypes"],
    partialTypes: raw["partialTypes"],
    solidExceptions: raw["solidExceptions"],
    rules: raw["rules"],
  };
}

let rulesCache: ConnectRules | undefined;

export function loadConnectRules(): ConnectRules {
  if (rulesCache) return rulesCache;
  const file = fileURLToPath(new URL("../../../spec/connect-rules.json", import.meta.url));
  rulesCache = parseRules(JSON.parse(readFileSync(file, "utf8")) as unknown);
  return rulesCache;
}

type Matcher = (id: string) => boolean;
type Face = Facing | "up" | "down";

function matcher(list: readonly string[], reg: Registry): Matcher {
  const ids = new Set<string>();
  for (const e of list) {
    if (e.startsWith("#")) for (const id of reg.byTag(e.slice(1))) ids.add(id);
    else ids.add(e);
  }
  return (id) => ids.has(id);
}

function isFacing(v: string | undefined): v is Facing {
  return v === "north" || v === "east" || v === "south" || v === "west";
}

function axisOf(f: string | undefined): "x" | "z" | undefined {
  if (f === "north" || f === "south") return "z";
  if (f === "east" || f === "west") return "x";
  return undefined;
}

// Redstone-conductor approximation: full blocks that are not glass-like, slimy or icy.
const NON_CONDUCTOR_TYPES: ReadonlySet<string> = new Set([
  "minecraft:transparent",
  "minecraft:stained_glass",
  "minecraft:tinted_glass",
  "minecraft:half_transparent",
  "minecraft:waterlogged_transparent",
  "minecraft:ice",
  "minecraft:frosted_ice",
  "minecraft:brittle_ice",
  "minecraft:slime",
  "minecraft:honey",
]);

/**
 * Recomputes every connection-driven property (fence/pane/wall arms, wall posts, stairs shape,
 * redstone sides, leaves persistent) from the neighbouring blocks. Idempotent: results depend only
 * on neighbour block ids and facing/half props, never on the connection props themselves, except
 * the wall above (cells are processed top to bottom so it is already final).
 */
export function autoShape(d: Draft, reg: Registry, rules: ConnectRules = loadConnectRules()): OpResult {
  const full = new Set(rules.fullTypes);
  const solidEx = matcher(rules.solidExceptions, reg);
  const isGate = matcher(["#minecraft:fence_gates"], reg);
  const postOverride = matcher(["#minecraft:wall_post_override"], reg);
  const compiled = rules.rules.map((r) => ({ rule: r, test: matcher(r.match, reg) }));
  const kindCache = new Map<string, RuleKind | undefined>();
  const kindOf = (id: string): RuleKind | undefined => {
    if (!kindCache.has(id)) kindCache.set(id, compiled.find((c) => c.test(id))?.rule.kind);
    return kindCache.get(id);
  };
  const ruleOf = (kind: RuleKind): ConnectRule | undefined => rules.rules.find((r) => r.kind === kind);
  const families = (ruleOf("fence")?.families ?? []).map((f) => matcher(f, reg));
  const wireLinks = matcher(ruleOf("redstone")?.connectsTo ?? [], reg);
  const typeOf = (s: BlockState): string => reg.def(s.id)?.type ?? "";

  const isAir = (s: BlockState): boolean => typeOf(s) === "minecraft:air";
  const isStair = (s: BlockState): boolean => kindOf(s.id) === "stairs";
  const isWire = (s: BlockState): boolean => kindOf(s.id) === "redstone";
  const isArmBlock = (s: BlockState): boolean => {
    const k = kindOf(s.id);
    return k === "fence" || k === "pane" || k === "wall";
  };
  const hasArm = (s: BlockState, dir: Facing): boolean =>
    isArmBlock(s) && (s.props[dir] === "true" || s.props[dir] === "low" || s.props[dir] === "tall");

  /** Block face fully filled (neighbour.isFaceSturdy). Ignores solidExceptions; callers apply them. */
  const sturdy = (s: BlockState, face: Face): boolean => {
    const type = typeOf(s);
    if (full.has(type)) return true;
    if (type === "minecraft:slab") {
      const t = s.props["type"];
      return t === "double" || (t === "bottom" && face === "down") || (t === "top" && face === "up");
    }
    if (type === "minecraft:stair") {
      const f = s.props["facing"];
      const flat = s.props["half"] === "top" ? "up" : "down";
      return face === flat || (isFacing(f) && face === oppositeFacing(f));
    }
    return false;
  };

  const neighbour = (x: number, y: number, z: number, dir: Facing): BlockState => {
    const [dx, dz] = facingVector(dir);
    return getBlock(d, [x + dx, y, z + dz]);
  };

  const gateConnects = (n: BlockState, dir: Facing): boolean =>
    isGate(n.id) && axisOf(n.props["facing"]) !== undefined && axisOf(n.props["facing"]) !== axisOf(dir);
  const sturdyJoin = (n: BlockState, dir: Facing): boolean => !solidEx(n.id) && sturdy(n, oppositeFacing(dir));
  const sameFence = (a: BlockState, b: BlockState): boolean =>
    kindOf(b.id) === "fence" && families.every((f) => f(a.id) === f(b.id));

  const fenceConnects = (s: BlockState, n: BlockState, dir: Facing): boolean =>
    sturdyJoin(n, dir) || sameFence(s, n) || gateConnects(n, dir);
  const paneConnects = (n: BlockState, dir: Facing): boolean =>
    sturdyJoin(n, dir) || kindOf(n.id) === "pane" || kindOf(n.id) === "wall";
  const wallConnects = (n: BlockState, dir: Facing): boolean =>
    kindOf(n.id) === "wall" || sturdyJoin(n, dir) || kindOf(n.id) === "pane" || gateConnects(n, dir);

  /** Collision of `above` fills its underside across the arm test strip. */
  const coversArm = (above: BlockState, dir: Facing): boolean =>
    sturdy(above, "down") || kindOf(above.id) === "leaves" || hasArm(above, dir);
  const coversPost = (above: BlockState): boolean =>
    sturdy(above, "down") ||
    kindOf(above.id) === "leaves" ||
    kindOf(above.id) === "fence" ||
    kindOf(above.id) === "pane";

  const wallProps = (x: number, y: number, z: number): Record<string, string> => {
    const above = getBlock(d, [x, y + 1, z]);
    const out: Record<string, string> = {};
    for (const dir of FACINGS) {
      const n = neighbour(x, y, z, dir);
      out[dir] = !wallConnects(n, dir) ? "none" : coversArm(above, dir) ? "tall" : "low";
    }
    const none = (dir: Facing): boolean => out[dir] === "none";
    const tall = (dir: Facing): boolean => out[dir] === "tall";
    let up: boolean;
    if (kindOf(above.id) === "wall" && above.props["up"] === "true") up = true;
    else if (
      (none("north") && none("south") && none("east") && none("west")) ||
      none("north") !== none("south") ||
      none("east") !== none("west")
    ) {
      up = true;
    } else if (
      (tall("north") && tall("south") && none("east") && none("west")) ||
      (tall("east") && tall("west") && none("north") && none("south"))
    ) {
      up = false;
    } else up = postOverride(above.id) || coversPost(above);
    out["up"] = String(up);
    return out;
  };

  const stairShape = (x: number, y: number, z: number, s: BlockState): string => {
    const facing = s.props["facing"];
    if (!isFacing(facing)) return "straight";
    const left = rotateFacing(facing, 3);
    const sameStair = (a: BlockState, b: BlockState): boolean =>
      isStair(b) && a.props["half"] === b.props["half"];
    const canTake = (dir: Facing): boolean => {
      const o = neighbour(x, y, z, dir);
      return !isStair(o) || o.props["facing"] !== facing || o.props["half"] !== s.props["half"];
    };
    const behind = neighbour(x, y, z, facing);
    const bf = behind.props["facing"];
    if (sameStair(s, behind) && isFacing(bf) && axisOf(bf) !== axisOf(facing) && canTake(oppositeFacing(bf))) {
      return bf === left ? "outer_left" : "outer_right";
    }
    const front = neighbour(x, y, z, oppositeFacing(facing));
    const ff = front.props["facing"];
    if (sameStair(s, front) && isFacing(ff) && axisOf(ff) !== axisOf(facing) && canTake(ff)) {
      return ff === left ? "inner_left" : "inner_right";
    }
    return "straight";
  };

  const conductor = (s: BlockState): boolean => {
    const type = typeOf(s);
    return full.has(type) && !NON_CONDUCTOR_TYPES.has(type) && !solidEx(s.id);
  };
  const wireLinksTo = (n: BlockState, dir: Facing): boolean => {
    if (isWire(n)) return true;
    if (n.id === "minecraft:repeater") return axisOf(n.props["facing"]) === axisOf(dir);
    if (n.id === "minecraft:observer") return n.props["facing"] === dir;
    return wireLinks(n.id);
  };
  const wireSide = (x: number, y: number, z: number, dir: Facing): string => {
    const n = neighbour(x, y, z, dir);
    const [dx, dz] = facingVector(dir);
    const holdsWire = sturdy(n, "up") || typeOf(n) === "minecraft:trap_door" || typeOf(n) === "minecraft:hopper";
    if (
      !conductor(getBlock(d, [x, y + 1, z])) &&
      holdsWire &&
      isWire(getBlock(d, [x + dx, y + 1, z + dz]))
    ) {
      return sturdy(n, oppositeFacing(dir)) ? "up" : "side";
    }
    if (wireLinksTo(n, dir) || (!conductor(n) && isWire(getBlock(d, [x + dx, y - 1, z + dz])))) return "side";
    return "none";
  };
  const wireProps = (x: number, y: number, z: number): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const dir of FACINGS) out[dir] = wireSide(x, y, z, dir);
    const on = (dir: Facing): boolean => out[dir] !== "none";
    // A wire with no arm along an axis extends to both sides of it (vanilla; a lone wire becomes a cross).
    const noNS = !on("north") && !on("south");
    const noEW = !on("east") && !on("west");
    if (noNS) for (const dir of ["east", "west"] as const) if (!on(dir)) out[dir] = "side";
    if (noEW) for (const dir of ["north", "south"] as const) if (!on(dir)) out[dir] = "side";
    return out;
  };

  let changed = 0;
  const write = (x: number, y: number, z: number, s: BlockState, patch: Readonly<Record<string, string>>): void => {
    if (Object.entries(patch).every(([k, v]) => s.props[k] === v)) return;
    const r = withProps(s, patch, reg);
    if (!r.ok) return; // block does not allow that value
    setBlock(d, [x, y, z], r.value);
    changed++;
  };

  const [W, H, L] = d.size;
  for (let y = H - 1; y >= 0; y--) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        const s = getBlock(d, [x, y, z]);
        if (isAir(s)) continue;
        const kind = kindOf(s.id);
        if (kind === undefined) continue;
        const bool = (f: (dir: Facing) => boolean): Record<string, string> =>
          Object.fromEntries(FACINGS.map((dir) => [dir, String(f(dir))]));
        switch (kind) {
          case "fence":
            write(x, y, z, s, bool((dir) => fenceConnects(s, neighbour(x, y, z, dir), dir)));
            break;
          case "pane":
            write(x, y, z, s, bool((dir) => paneConnects(neighbour(x, y, z, dir), dir)));
            break;
          case "wall":
            write(x, y, z, s, wallProps(x, y, z));
            break;
          case "stairs":
            write(x, y, z, s, { shape: stairShape(x, y, z, s) });
            break;
          case "redstone":
            write(x, y, z, s, wireProps(x, y, z));
            break;
          case "leaves":
            write(x, y, z, s, { persistent: "true" });
            break;
          default: {
            const never: never = kind;
            throw new Error(`unhandled rule kind ${String(never)}`);
          }
        }
      }
    }
  }
  return { changed, warnings: [] };
}
