import type { Draft } from "./draft.js";
import { isAirKey, keyId } from "./inspect.js";
import type { Registry } from "./registry.js";
import { fail, ok, type Result, type Vec3 } from "./types.js";

/** One box of a big draft, built and reviewed on its own. Corners are inclusive draft coordinates. */
export interface Part {
  readonly name: string;
  readonly from: Vec3;
  readonly to: Vec3;
}

/** Largest part autoParts makes, [x, y, z]. A draft no bigger than this needs no plan. */
export const PART_SIZE: Vec3 = [64, 48, 64];
/** Largest side of a hand-made part: bigger ones are too small to read in a render. */
const PART_LIMIT = 64;
export const MAX_PARTS = 64;

/** Splits a side into even pieces of at most `max`, so 130 becomes 44+43+43 and not 64+64+2. */
function split(length: number, max: number): [number, number][] {
  const n = Math.ceil(length / max);
  return Array.from({ length: n }, (_, i) => [Math.round((i * length) / n), Math.round(((i + 1) * length) / n) - 1]);
}

/** An even grid over the draft, ground level first. */
export function autoParts([w, h, l]: Vec3): Part[] {
  const out: Part[] = [];
  for (const [y0, y1] of split(h, PART_SIZE[1])) {
    for (const [z0, z1] of split(l, PART_SIZE[2])) {
      for (const [x0, x1] of split(w, PART_SIZE[0])) out.push({ name: `p${out.length + 1}`, from: [x0, y0, z0], to: [x1, y1, z1] });
    }
  }
  return out;
}

const overlaps = (a: Part, b: Part): boolean => ([0, 1, 2] as const).every((i) => a.from[i] <= b.to[i] && b.from[i] <= a.to[i]);

/** Puts corners in order and checks a hand-made plan: names, bounds, size and overlaps. */
export function checkParts(size: Vec3, parts: readonly Part[]): Result<Part[]> {
  const out: Part[] = [];
  if (parts.length > MAX_PARTS) return fail("bad_params", `A plan has at most ${MAX_PARTS} parts (got ${parts.length}).`);
  for (const p of parts) {
    const lo = ([0, 1, 2] as const).map((i) => Math.min(p.from[i], p.to[i]));
    const hi = ([0, 1, 2] as const).map((i) => Math.max(p.from[i], p.to[i]));
    const part: Part = { name: p.name, from: [lo[0] ?? 0, lo[1] ?? 0, lo[2] ?? 0], to: [hi[0] ?? 0, hi[1] ?? 0, hi[2] ?? 0] };
    for (const i of [0, 1, 2] as const) {
      if (part.to[i] >= size[i]) return fail("out_of_bounds", `Part "${p.name}" ends at ${"xyz"[i]}=${part.to[i]}, outside the draft (0..${size[i] - 1}).`);
      const side = part.to[i] - part.from[i] + 1;
      if (side > PART_LIMIT) return fail("too_large", `Part "${p.name}" is ${side} long on ${"xyz"[i]}; a part has at most ${PART_LIMIT} per side.`);
    }
    for (const q of out) {
      if (q.name === part.name) return fail("bad_params", `Two parts are named "${p.name}".`);
      if (overlaps(q, part)) return fail("bad_params", `Parts "${q.name}" and "${p.name}" overlap.`);
    }
    out.push(part);
  }
  return ok(out);
}

/** Non-air test per cell index, cached per state. */
function occupied(d: Draft, reg: Registry): (i: number) => boolean {
  const air = d.table.keys.map((k) => isAirKey(k, reg));
  return (i) => air[d.cells[i] ?? 0] === false;
}

/** Names of the parts that hold blocks, and the first block no part covers. */
export function partContents(d: Draft, reg: Registry, parts: readonly Part[]): { filled: Set<string>; loose: Vec3 | undefined } {
  const [W, H, L] = d.size;
  const occ = occupied(d, reg);
  const owner = new Uint8Array(d.cells.length); // 0 = no part; MAX_PARTS < 255
  parts.forEach(({ from, to }, n) => {
    for (let y = from[1]; y <= to[1]; y++) {
      for (let z = from[2]; z <= to[2]; z++) owner.fill(n + 1, from[0] + z * W + y * W * L, to[0] + 1 + z * W + y * W * L);
    }
  });
  const filled = new Set<string>();
  let loose: Vec3 | undefined;
  for (let y = 0, i = 0; y < H; y++) {
    for (let z = 0; z < L; z++) {
      for (let x = 0; x < W; x++, i++) {
        if (!occ(i)) continue;
        const part = parts[(owner[i] ?? 0) - 1];
        if (part) filled.add(part.name);
        else loose ??= [x, y, z];
      }
    }
  }
  return { filled, loose };
}

export interface JoinIssue {
  readonly parts: readonly [string, string];
  /** offset: continues 1 or 2 blocks to the side. stops: ends at the join. material: changes block at the join. */
  readonly kind: "offset" | "stops" | "material";
  readonly from: Vec3;
  readonly to: Vec3;
  readonly message: string;
}

/** Structure must run this deep into the join to count as leading up to it. */
const RUN = 3;
const MIN_GROUP = 4;
const MAX_OFFSET = 2;

/** 8-connected groups of cells on a join plane. */
function groups(cells: ReadonlyMap<number, string>, width: number): number[][] {
  const left = new Set(cells.keys());
  const out: number[][] = [];
  for (const start of cells.keys()) {
    if (!left.delete(start)) continue;
    const group = [start];
    for (const c of group) {
      const u = c % width;
      for (let dv = -1; dv <= 1; dv++) {
        for (let du = -1; du <= 1; du++) {
          if (u + du < 0 || u + du >= width) continue;
          const j = c + du + dv * width;
          if (cells.get(j) === cells.get(c) && left.delete(j)) group.push(j);
        }
      }
    }
    out.push(group);
  }
  return out;
}

/**
 * Looks across every face two parts share for walls, floors and roofs that do not carry on.
 * These are hints for the critic, not errors: an overhang or a wing that ends at the join can be meant.
 */
export function joinIssues(d: Draft, reg: Registry, parts: readonly Part[]): JoinIssue[] {
  const [W, , L] = d.size;
  const occ = occupied(d, reg);
  const ids = d.table.keys.map(keyId);
  const index = (p: readonly number[]): number => (p[0] ?? 0) + (p[2] ?? 0) * W + (p[1] ?? 0) * W * L;
  const out: JoinIssue[] = [];

  for (const a of parts) {
    for (const b of parts) {
      for (const axis of [0, 1, 2] as const) {
        if (a.to[axis] + 1 !== b.from[axis]) continue;
        const [ui, vi] = axis === 0 ? ([2, 1] as const) : axis === 1 ? ([0, 2] as const) : ([0, 1] as const);
        const [u0, u1] = [Math.max(a.from[ui], b.from[ui]), Math.min(a.to[ui], b.to[ui])];
        const [v0, v1] = [Math.max(a.from[vi], b.from[vi]), Math.min(a.to[vi], b.to[vi])];
        if (u0 > u1 || v0 > v1) continue;
        const width = u1 - u0 + 1;
        const at = a.to[axis];
        const cell = (c: number, depth: number): number => {
          const p = [0, 0, 0];
          p[axis] = depth;
          p[ui] = u0 + (c % width);
          p[vi] = v0 + Math.floor(c / width);
          return index(p);
        };
        const inA = (k: number): number => at - k;
        const inB = (k: number): number => at + 1 + k;
        const room = Math.min(a.to[axis] - a.from[axis], b.to[axis] - b.from[axis]) + 1 >= RUN;
        const run = (c: number, side: (k: number) => number): boolean => room && [0, 1, 2].every((k) => occ(cell(c, side(k))));
        const uniform = (c: number, side: (k: number) => number): string | undefined => {
          const id = ids[d.cells[cell(c, side(0))] ?? 0];
          return [1, 2].every((k) => ids[d.cells[cell(c, side(k))] ?? 0] === id) ? id : undefined;
        };

        const looseA = new Map<number, string>();
        const looseB = new Map<number, string>();
        const changed = new Map<number, string>();
        for (let c = 0; c < width * (v1 - v0 + 1); c++) {
          const [oa, ob] = [occ(cell(c, inA(0))), occ(cell(c, inB(0)))];
          if (oa && !ob && run(c, inA)) looseA.set(c, "a");
          else if (ob && !oa && run(c, inB)) looseB.set(c, "b");
          else if (oa && ob && run(c, inA) && run(c, inB)) {
            const [ia, ib] = [uniform(c, inA), uniform(c, inB)];
            if (ia !== undefined && ib !== undefined && ia !== ib) changed.set(c, `${ia}|${ib}`);
          }
        }

        const report = (kind: JoinIssue["kind"], group: readonly number[], text: string): void => {
          const us = group.map((c) => u0 + (c % width));
          const vs = group.map((c) => v0 + Math.floor(c / width));
          const corner = (depth: number, u: number, v: number): Vec3 => {
            const p: [number, number, number] = [0, 0, 0];
            p[axis] = depth;
            p[ui] = u;
            p[vi] = v;
            return p;
          };
          const from = corner(at, Math.min(...us), Math.min(...vs));
          const to = corner(at + 1, Math.max(...us), Math.max(...vs));
          out.push({ parts: [a.name, b.name], kind, from, to, message: `${a.name}-${b.name} at ${from.join(",")}..${to.join(",")}: ${text}` });
        };

        const matchedB = new Set<number>();
        const side = (mine: ReadonlyMap<number, string>, other: ReadonlyMap<number, string>, name: string, next: string, depth: number): void => {
          for (const group of groups(mine, width)) {
            if (group.length < MIN_GROUP || (mine === looseB && group.every((c) => matchedB.has(c)))) continue;
            // The shift that lines the most cells of this group up with loose cells across the join.
            let best = { n: 0, du: 0, dv: 0 };
            for (let dv = -MAX_OFFSET; dv <= MAX_OFFSET; dv++) {
              for (let du = -MAX_OFFSET; du <= MAX_OFFSET; du++) {
                const n = group.filter((c) => (c % width) + du >= 0 && (c % width) + du < width && other.has(c + du + dv * width)).length;
                if (n > best.n) best = { n, du, dv };
              }
            }
            if (best.n * 2 >= group.length) {
              for (const c of group) matchedB.add(c + best.du + best.dv * width);
              const moves = [[best.du, "xyz"[ui]], [best.dv, "xyz"[vi]]].filter(([n]) => n !== 0).map(([n, ax]) => `${Math.abs(Number(n))} on ${ax}`);
              report("offset", group, `${group.length} cells of ${name} continue in ${next} but shifted by ${moves.join(" and ")}. Line them up.`);
              continue;
            }
            const us = group.map((c) => c % width);
            const vs = group.map((c) => Math.floor(c / width));
            const [gu0, gu1, gv0, gv1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
            if (gu1 - gu0 >= 2 && gv1 - gv0 >= 2) {
              // An outline closed off by an end wall is a wing that simply ends here.
              let full = 0;
              for (let v = gv0; v <= gv1; v++) for (let u = gu0; u <= gu1; u++) if (occ(cell(u + v * width, depth))) full++;
              if (full >= 0.6 * (gu1 - gu0 + 1) * (gv1 - gv0 + 1)) continue;
            }
            report("stops", group, `${group.length} cells of ${name} stop at the join and nothing carries on in ${next}. Continue them or close the end off.`);
          }
        };
        side(looseA, looseB, a.name, b.name, at);
        side(looseB, looseA, b.name, a.name, at + 1);
        for (const group of groups(changed, width)) {
          if (group.length < MIN_GROUP) continue;
          const [ia, ib] = (changed.get(group[0] ?? 0) ?? "|").split("|");
          report("material", group, `${group.length} cells change from ${ia} to ${ib} exactly at the join.`);
        }
      }
    }
  }
  return out;
}
