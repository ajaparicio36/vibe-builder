import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  autoParts,
  checkParts,
  createDraft,
  deserializeDraft,
  isBuildType,
  serializeDraft,
  type BuildType,
  type Part,
  type Draft,
  type Registry,
  type Vec3,
} from "@vibe-builder/core";
import { atomicWrite, isDeviceName, mfail, mok, NAME_RE, type McpResult } from "./files.js";

export interface Entry {
  draft: Draft;
  editSeq: number;
  /** -1 = never reviewed. */
  reviewSeq: number;
  rounds: number;
  /** Section reviews (submit_for_review with a region) so far. */
  sectionRounds: number;
  /** What is being built; picks the lint rules and the critic checklist. */
  type: BuildType;
  /** A new draft bigger than one part: the full review waits until every part passed. Not set for loaded schematics. */
  needsParts: boolean;
  parts: PartState[];
}

export type Verdict = "none" | "pending" | "pass" | "fail";
export interface PartState extends Part {
  /** Reviews so far. */
  readonly reviews: number;
  /** The critic's answer to the last review, as the builder recorded it. */
  readonly verdict: Verdict;
}

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => isInt(n, 0));
}

/** Parts from a draft file; undefined when the list is damaged. */
function readParts(v: unknown, size: Vec3): PartState[] | undefined {
  if (v === undefined) return []; // saved before parts existed
  if (!Array.isArray(v)) return undefined;
  const out: PartState[] = [];
  for (const raw of v as unknown[]) {
    if (typeof raw !== "object" || raw === null) return undefined;
    const { name, from, to, reviews, verdict } = raw as Record<string, unknown>;
    if (typeof name !== "string" || !NAME_RE.test(name) || !isVec3(from) || !isVec3(to) || !isInt(reviews, 0)) return undefined;
    if (verdict !== "none" && verdict !== "pending" && verdict !== "pass" && verdict !== "fail") return undefined;
    out.push({ name, from, to, reviews, verdict });
  }
  return checkParts(size, out).ok ? out : undefined;
}

export const MAX_CHECKPOINTS = 32;
/** Checkpoints copy the whole grid: keep their total under ~128 MB (64M cells at 2 bytes), but always at least 4. */
const CHECKPOINT_CELLS = 64 * 1024 * 1024;
const MIN_CHECKPOINTS = 4;

/** How many checkpoints a draft of this size keeps. */
export function checkpointLimit(d: Draft): number {
  const cells = d.size[0] * d.size[1] * d.size[2];
  return Math.max(MIN_CHECKPOINTS, Math.min(MAX_CHECKPOINTS, Math.floor(CHECKPOINT_CELLS / cells)));
}

function errCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
    ? e.code
    : undefined;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isInt(v: unknown, min: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= min;
}

/** Drops the oldest checkpoints beyond checkpointLimit; returns a note for the reply when any were dropped. */
export function trimCheckpoints(d: Draft): string | undefined {
  const limit = checkpointLimit(d);
  const dropped: string[] = [];
  for (const name of d.checkpoints.keys()) {
    if (d.checkpoints.size <= limit) break;
    d.checkpoints.delete(name);
    dropped.push(name);
  }
  return dropped.length > 0
    ? `note: a draft this size keeps at most ${limit} checkpoints; dropped the oldest: ${dropped.join(", ")}.`
    : undefined;
}

/** Drafts live in memory and under `<work>/.vibe/drafts/<id>.json`; all methods are synchronous. */
export class DraftStore {
  private readonly dir: string;
  private readonly mem = new Map<string, Entry>();

  constructor(
    private readonly reg: Registry,
    work: string,
  ) {
    this.dir = join(work, ".vibe", "drafts");
  }

  private file(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  /** Reserves `<name>-<n>` (smallest free n >= 1) by creating its file with flag `wx`; truncates name to fit 64. */
  allocateId(name: string): McpResult<string> {
    if (!NAME_RE.test(name)) return mfail("bad_params", `draft name "${name}" must match ${NAME_RE.source}.`);
    try {
      mkdirSync(this.dir, { recursive: true });
      for (let n = 1; ; n++) {
        const suffix = `-${n}`;
        const id = name.slice(0, 64 - suffix.length) + suffix;
        try {
          closeSync(openSync(this.file(id), "wx"));
          return mok(id);
        } catch (e) {
          if (errCode(e) !== "EEXIST") throw e;
        }
      }
    } catch (e) {
      return mfail("bad_params", `could not reserve a draft id in ${this.dir}: ${errMsg(e)}`);
    }
  }

  create(name: string, size: Vec3, palette: Record<string, string>, type: BuildType = "other"): McpResult<Entry> {
    const id = this.allocateId(name);
    if (!id.ok) return id;
    const d = createDraft(id.value, name, size, palette, this.reg);
    if (!d.ok) {
      try {
        unlinkSync(this.file(id.value));
      } catch {
        // reservation is an empty file; leaving it only burns an id
      }
      return mfail(d.error.code, d.error.message, d.error.allowed);
    }
    return this.add(d.value, type, autoParts(size).length > 1);
  }

  /** Registers a draft whose id came from allocateId (e.g. a loaded schematic) and writes it. */
  add(draft: Draft, type: BuildType = "other", needsParts = false): McpResult<Entry> {
    const e: Entry = { draft, editSeq: 0, reviewSeq: -1, rounds: 0, sectionRounds: 0, type, needsParts, parts: [] };
    this.mem.set(draft.id, e);
    this.save(e); // best effort: the caller's next save reports a persistent failure
    return mok(e);
  }

  get(id: string): McpResult<Entry> {
    const notFound = (): McpResult<Entry> => mfail("not_found", `No draft "${id}".`, [...this.mem.keys()]);
    if (!NAME_RE.test(id) || isDeviceName(id)) return notFound();
    const hit = this.mem.get(id);
    if (hit) return mok(hit);
    const path = this.file(id);
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (e) {
      return errCode(e) === "ENOENT"
        ? notFound()
        : mfail("bad_params", `could not read ${path}: ${errMsg(e)}`);
    }
    const bad = (why: string): McpResult<Entry> => mfail("bad_params", `corrupt draft file ${path}: ${why}`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (e) {
      return bad(errMsg(e));
    }
    if (typeof json !== "object" || json === null || Array.isArray(json)) return bad("expected an object.");
    const rec = json as Record<string, unknown>;
    const { version, editSeq, reviewSeq, rounds } = rec;
    const sectionRounds = rec["sectionRounds"] ?? 0; // absent in drafts saved before section reviews
    if (version !== 1) return bad("unsupported version.");
    if (!isInt(editSeq, 0) || !isInt(reviewSeq, -1) || !isInt(rounds, 0) || !isInt(sectionRounds, 0)) {
      return bad("editSeq, reviewSeq, rounds and sectionRounds must be integers.");
    }
    const d = deserializeDraft(rec["draft"], this.reg);
    if (!d.ok) return bad(d.error.message);
    if (d.value.id !== id) return bad(`draft id "${d.value.id}" does not match the file name.`);
    const type = isBuildType(rec["type"]) ? rec["type"] : "other"; // absent in drafts saved before build types
    const parts = readParts(rec["parts"], d.value.size);
    if (!parts) return bad("damaged part plan.");
    const e: Entry = { draft: d.value, editSeq, reviewSeq, rounds, sectionRounds, type, needsParts: rec["needsParts"] === true, parts };
    this.mem.set(id, e);
    return mok(e);
  }

  /** Atomic write; returns a `warning: ...` line on failure, never throws. */
  save(e: Entry): string | undefined {
    try {
      const r = atomicWrite(
        this.file(e.draft.id),
        JSON.stringify({
          version: 1,
          draft: serializeDraft(e.draft),
          editSeq: e.editSeq,
          reviewSeq: e.reviewSeq,
          rounds: e.rounds,
          sectionRounds: e.sectionRounds,
          type: e.type,
          needsParts: e.needsParts,
          parts: e.parts,
        }),
      );
      return r.ok ? undefined : `warning: autosave failed: ${r.error.message}`;
    } catch (err) {
      return `warning: autosave failed: ${errMsg(err)}`;
    }
  }

  markEdited(e: Entry): string | undefined {
    e.editSeq++;
    return this.save(e);
  }
}
