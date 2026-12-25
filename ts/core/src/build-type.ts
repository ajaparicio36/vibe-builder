import type { LintIssue, LintRule } from "./lint.js";
import type { Vec3 } from "./types.js";
import { storeys, type WalkMap } from "./walk.js";

export const BUILD_TYPES = ["house", "hall", "castle", "tower", "bridge", "decoration", "other"] as const;
export type BuildType = (typeof BUILD_TYPES)[number];

export function isBuildType(v: unknown): v is BuildType {
  return BUILD_TYPES.some((t) => t === v);
}

/** What the critic judges by eye for each type; what code can measure is in typeIssues. */
const TYPE_CHECKLIST: Readonly<Record<BuildType, readonly string[]>> = {
  house: [
    "The front door is easy to spot from outside, with a path or steps leading to it.",
    "Every storey has windows.",
    "The rooms are furnished enough to tell what they are for, and each is big enough to walk around in.",
  ],
  hall: [
    "The main entrance is at least 2 blocks wide, or framed so it stands out from the wall.",
    "Inside there is one large main space, taller than an ordinary room.",
    "The building's purpose (barn, church, shop, station) shows from outside.",
  ],
  castle: [
    "The gate is the most prominent opening and can be found from outside at a glance.",
    "The outer walls have battlements and a walkway behind them.",
    "Towers or corners rise above the walls and break up the outline.",
  ],
  tower: [
    "It is clearly taller than it is wide, and the base looks solid enough to carry it.",
    "The top is different from the shaft: a lookout, battlements or a roof that overhangs.",
    "Openings or bands break up the shaft every 5 to 8 blocks.",
  ],
  bridge: [
    "Both sides of the deck have railings.",
    "Piers, arches or cables visibly carry the span.",
    "Both ends meet the land without a drop or a jump, and the deck is at least 3 blocks wide.",
  ],
  decoration: [
    "The subject is recognisable from the front and from both isometric views.",
    "It stands on something: a base, a plinth or the ground.",
  ],
  other: [],
};

/** The type's checklist as the critic gets it; undefined for "other". */
export function checklist(type: BuildType): string | undefined {
  const items = TYPE_CHECKLIST[type];
  return items.length > 0 ? `Checklist for a ${type}:\n${items.map((t, i) => `${i + 1}. ${t}`).join("\n")}` : undefined;
}

const ENTERED: ReadonlySet<BuildType> = new Set(["house", "hall", "castle", "tower"]);
/** Smaller unreached spaces are voids such as a chimney flue or a wall gap. */
const ROOM_MIN = 4;
/** An unreached space this big is a whole storey, not an attic corner. */
const ROOM_BIG = 40;
const LIGHT_REACH = 9;

/** Rules that only make sense once the whole build is there. */
export const WHOLE_BUILD_RULES: ReadonlySet<LintRule> = new Set([
  "no_entrance",
  "no_interior",
  "unreachable_room",
  "dark_storey",
  "no_way_up",
  "broken_deck",
]);

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const text = (p: Vec3): string => p.join(",");

interface Grid {
  readonly n: number;
  readonly at: (x: number, y: number, z: number) => number;
  readonly pos: (i: number) => Vec3;
}

/** Cells of the draft plus one ring outside it and one level on top, where feet can be. */
function grid([W, H, L]: Vec3): Grid {
  const w = W + 2;
  const l = L + 2;
  return {
    n: w * l * (H + 1),
    at: (x, y, z): number => (x < -1 || z < -1 || x > W || z > L || y < 0 || y > H ? -1 : x + 1 + (z + 1) * w + y * w * l),
    pos: (i): Vec3 => [(i % w) - 1, Math.floor(i / (w * l)), (Math.floor(i / w) % l) - 1],
  };
}

interface Reach {
  readonly has: (x: number, y: number, z: number) => boolean;
  readonly top: number;
}

/** Every place a player reaches on foot from `seeds`: steps up 1, drops up to `drop`, ladders, doors. */
function walkFrom(m: WalkMap, seeds: readonly Vec3[], drop: number, allowed: (x: number, y: number, z: number) => boolean): Reach {
  const g = grid(m.size);
  const seen = new Uint8Array(g.n);
  const queue: number[] = [];
  let top = 0;
  const visit = (x: number, y: number, z: number): void => {
    const i = g.at(x, y, z);
    if (i < 0 || seen[i] === 1 || !m.stand(x, y, z) || !allowed(x, y, z)) return;
    seen[i] = 1;
    top = Math.max(top, y);
    queue.push(i);
  };
  for (const s of seeds) visit(...s);
  for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
    const [x, y, z] = g.pos(i);
    for (const [dx, dz] of SIDES) {
      const nx = x + dx;
      const nz = z + dz;
      if (m.free(x, y + 2, z)) visit(nx, y + 1, nz);
      // walk level or fall: the neighbour column must be open at head and feet, then all the way down
      for (let k = 0; k <= drop && m.free(nx, y + 1, nz) && m.free(nx, y - k, nz); k++) visit(nx, y - k, nz);
    }
    if (m.climb(x, y, z)) visit(x, y + 1, z);
    if (m.climb(x, y - 1, z)) visit(x, y - 1, z);
  }
  return {
    top,
    has: (x, y, z): boolean => {
      const i = g.at(x, y, z);
      return i >= 0 && seen[i] === 1;
    },
  };
}

/** Where a visitor starts: the ground around the draft, and natural ground at its edge that is open to the sky. */
function outside(m: WalkMap): Vec3[] {
  const [W, H, L] = m.size;
  const out: Vec3[] = [];
  for (let x = -1; x <= W; x++) for (let z = -1; z <= L; z++) if (x < 0 || z < 0 || x === W || z === L) out.push([x, 0, z]);
  for (let x = 0; x < W; x++) {
    for (let z = 0; z < L; z++) {
      if (x > 0 && z > 0 && x < W - 1 && z < L - 1) continue;
      for (let y = 1; y <= H; y++) if (m.soil(x, y - 1, z) && !m.covered(x, y, z)) out.push([x, y, z]);
    }
  }
  return out;
}

interface Room {
  cells: number;
  min: [number, number, number];
  max: [number, number, number];
  /** Next to open sky: a balcony or ledge, not a closed room. */
  ledge: boolean;
}

/** Connected roofed standing room that `reached` does not cover, biggest first; plus the count of all roofed cells. */
function lostRooms(m: WalkMap, reached: (x: number, y: number, z: number) => boolean): { rooms: Room[]; roofed: number } {
  const [W, H, L] = m.size;
  const g = grid(m.size);
  const seen = new Uint8Array(g.n);
  const lost = (x: number, y: number, z: number): boolean => m.covered(x, y, z) && m.stand(x, y, z) && !reached(x, y, z);
  const rooms: Room[] = [];
  let roofed = 0;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        if (!m.covered(x, y, z) || !m.stand(x, y, z)) continue;
        roofed++;
        if (seen[g.at(x, y, z)] === 1 || reached(x, y, z)) continue;
        const room: Room = { cells: 0, min: [x, y, z], max: [x, y, z], ledge: false };
        const stack = [g.at(x, y, z)];
        seen[stack[0] ?? 0] = 1;
        for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
          const p = g.pos(i);
          room.cells++;
          for (const k of [0, 1, 2] as const) {
            room.min[k] = Math.min(room.min[k], p[k]);
            room.max[k] = Math.max(room.max[k], p[k]);
          }
          room.ledge ||= SIDES.some(([dx, dz]) => m.free(p[0] + dx, p[1], p[2] + dz) && !m.covered(p[0] + dx, p[1], p[2] + dz));
          const near: Vec3[] = [[p[0], p[1] + 1, p[2]], [p[0], p[1] - 1, p[2]]];
          for (const [dx, dz] of SIDES) for (const dy of [-1, 0, 1]) near.push([p[0] + dx, p[1] + dy, p[2] + dz]);
          for (const q of near) {
            const j = g.at(...q);
            if (j < 0 || seen[j] === 1 || !lost(...q)) continue;
            seen[j] = 1;
            stack.push(j);
          }
        }
        if (room.cells >= ROOM_MIN) rooms.push(room);
      }
    }
  }
  return { rooms: rooms.sort((a, b) => b.cells - a.cells), roofed };
}

/** Storeys where more than 40% of the roofed floor is out of reach of any light block. */
function darkStoreys(m: WalkMap): { y: number; dark: number; total: number }[] {
  const [W, , L] = m.size;
  return storeys(m).flatMap((y) => {
    const lit = new Uint8Array(W * L);
    for (const [lx, ly, lz] of m.lights) {
      if (ly < y - 1 || ly > y + 6) continue;
      for (let z = Math.max(0, lz - LIGHT_REACH); z <= Math.min(L - 1, lz + LIGHT_REACH); z++) {
        const span = LIGHT_REACH - Math.abs(z - lz);
        lit.fill(1, Math.max(0, lx - span) + z * W, Math.min(W - 1, lx + span) + 1 + z * W);
      }
    }
    let total = 0;
    let dark = 0;
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++) {
        if (!m.covered(x, y, z) || !m.stand(x, y, z)) continue;
        total++;
        if (lit[x + z * W] !== 1) dark++;
      }
    }
    return dark > total * 0.4 ? [{ y, dark, total }] : [];
  });
}

/**
 * Can you walk the length of the bridge? Starts from every standing place at one end.
 * shortcut: placed terrain that climbs in single steps under the deck also counts; tell deck and terrain apart if that bites.
 */
function deckIssue(m: WalkMap): string | undefined {
  const [W, H, L] = m.size;
  const alongX = W >= L;
  const cell = (a: number, y: number, b: number): Vec3 => (alongX ? [a, y, b] : [b, y, a]);
  const length = alongX ? W : L;
  const ends: Vec3[][] = [];
  for (const [from, step] of [[0, 1], [length - 1, -1]] as const) {
    let found: Vec3[] = [];
    for (let a = from; a >= 0 && a < length && found.length === 0; a += step) {
      found = [];
      for (let y = 1; y <= H; y++) for (let b = 0; b < (alongX ? L : W); b++) if (m.stand(...cell(a, y, b))) found.push(cell(a, y, b));
    }
    ends.push(found);
  }
  const [start = [], end = []] = ends;
  if (start.length === 0 || end.length === 0) return "The bridge has no deck to stand on.";
  const walk = walkFrom(m, start, 1, (x, y, z) => y > 0 && x >= 0 && z >= 0 && x < W && z < L && !m.climb(x, y, z));
  if (end.some((p) => walk.has(...p))) return undefined;
  let far = 0;
  for (let a = 0; a < length; a++) for (let y = 1; y <= H; y++) for (let b = 0; b < (alongX ? L : W); b++) if (walk.has(...cell(a, y, b))) far = a;
  return `Nobody can walk from one end of the bridge to the other: the way stops at ${alongX ? "x" : "z"}=${far}. Close the gap, clear the block in the way or make the step 1 block high.`;
}

/** Checks a player on foot would care about. Whole-build rules run only for types that need them. */
export function typeIssues(m: WalkMap, type: BuildType): LintIssue[] {
  const out: LintIssue[] = [];
  const add = (severity: "error" | "warning", rule: LintRule, pos: Vec3, message: string): void => {
    out.push({ severity, rule, pos, message });
  };
  const entered = ENTERED.has(type);

  for (const { pos, facing, id } of m.doors) {
    const [x, y, z] = pos;
    const [dx, dz] = facing === "north" || facing === "south" ? [0, 1] : [1, 0];
    for (const s of [1, -1]) {
      const [sx, sz] = [x + s * dx, z + s * dz];
      const hit = [y, y + 1].find((h) => m.solid(sx, h, sz));
      if (hit === undefined) continue;
      add(entered ? "error" : "warning", "blocked_door", pos, `${id} at ${text(pos)} is blocked by a block at ${sx},${hit},${sz}. Clear that cell so the door can be walked through.`);
    }
  }

  if (type === "bridge") {
    const issue = deckIssue(m);
    if (issue !== undefined) add("error", "broken_deck", [0, 0, 0], issue);
  }
  if (!entered) return out;

  const walk = walkFrom(m, outside(m), 3, () => true);
  const { rooms, roofed } = lostRooms(m, walk.has);
  if (roofed < ROOM_MIN) {
    add("error", "no_interior", [0, 0, 0], `A ${type} needs room inside, but no roofed space here is 2 blocks high with a floor. Hollow it out, or start the draft with type decoration if nobody should enter.`);
    return out;
  }
  for (const r of rooms) {
    const where = `${text(r.min)}..${text(r.max)} (${r.cells} floor cells)`;
    if (r.cells * 2 >= roofed) {
      add("error", "no_entrance", r.min, `Nobody can walk into ${where} from outside. Give it a door or a 2-high opening at ground level, with steps no higher than 1 block leading up to it.`);
    } else {
      add(r.cells >= ROOM_BIG && !r.ledge ? "error" : "warning", "unreachable_room", r.min, r.ledge
        ? `Nobody can reach the balcony or ledge at ${where} on foot. Give it a door if people should use it.`
        : `Nobody can reach ${where} on foot. Add a door, stairs or a ladder with an opening, or fill the space in.`);
    }
  }
  for (const s of darkStoreys(m)) {
    add("warning", "dark_storey", [0, s.y, 0], `The storey at y=${s.y} is dark: ${s.dark} of ${s.total} floor cells have no light within ${LIGHT_REACH} blocks, so mobs spawn there. Add lanterns, torches or hidden light blocks.`);
  }
  if (type === "tower" && !out.some((i) => i.rule === "no_entrance") && walk.top < m.top * 0.6) {
    add("error", "no_way_up", [0, walk.top, 0], `The highest place anyone can reach is y=${walk.top}, but the tower is ${m.top} high. Add stairs or a ladder to a floor or lookout near the top.`);
  }
  return out;
}
