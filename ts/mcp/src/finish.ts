import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import {
  MAX_SIZE,
  type Vec3,
  VERSION,
  WHOLE_BUILD_RULES,
  autoShape,
  checklist,
  cloneDraft,
  cropDraft,
  isBuildType,
  lint,
  materials,
  materialsMarkdown,
  readSchem,
  render,
  specPath,
  storeys,
  walkMap,
  writeSchem,
  type RenderOptions,
  type View,
} from "@vibe-builder/core";
import {
  exportSchematic,
  findInstances,
  pickInstance,
  type ExportCtx,
  type Instance,
} from "./export.js";
import { atomicWrite, isDeviceName, NAME_RE, sanitizeName } from "./files.js";
import {
  capWarnings,
  errorOutput,
  regionArg,
  textOutput,
  withDraft,
  type Content,
  type Ctx,
  type Handler,
  type ToolName,
  type ToolOutput,
} from "./handlers.js";

export type FinishCtx = Ctx & { exportCtx: ExportCtx };

const MAX_ROUNDS = 6;
// shortcut: a flat cap on section reviews per draft, not per section; raise it if huge builds run out
const MAX_SECTION_REVIEWS = 30;
const OUTSIDE_VIEWS = ["iso_se", "iso_nw", "front", "back", "side", "side_west"] as const satisfies readonly View[];
/** Doors named in the reply and marked on the plan views. */
const MAX_DOORS = 24;

/** Longest PNG edge for a review view: enough for 8 px per block in isometrics and 10 px straight on, within 768..1536. */
export function reviewSize([w, h, l]: Vec3, view: View): number {
  const iso = view.startsWith("iso") || view === "cutaway";
  const pixels = iso ? 8 * Math.max(w + l, h + (w + l) / 2) : 10 * Math.max(w, h, l);
  return Math.min(1536, Math.max(768, Math.ceil(pixels / 0.88) + 2));
}
const MAX_LOAD_BYTES = 32 * 1024 * 1024;
const MAX_LISTED = 200;
const FILE_RE = /^[A-Za-z0-9 _.()-]{1,64}$/;
const SAFE_WARNING_RE = /^[a-z0-9_.-]+:[a-z0-9_./-]+(\[[a-z0-9_=,.-]*\])?$/;

function str(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === "string" ? v : "";
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const fail = (code: "bad_params" | "not_found" | "too_large", message: string): ToolOutput =>
  errorOutput({ code, message });

const exportCtx = (ctx: Ctx): ExportCtx => (ctx as FinishCtx).exportCtx;

const pathLib = (x: ExportCtx): typeof path.posix => (x.platform === "win32" ? path.win32 : path.posix);

function submitForReview(args: Record<string, unknown>, ctx: Ctx): ToolOutput {
  return withDraft(args, ctx, (entry) => {
    const region = regionArg(args);
    if (!region && entry.rounds >= MAX_ROUNDS) {
      return fail(
        "bad_params",
        `review cap reached (${MAX_ROUNDS} rounds): finalize the best state and report what still fails`,
      );
    }
    if (region && entry.sectionRounds >= MAX_SECTION_REVIEWS) {
      return fail(
        "bad_params",
        `section review cap reached (${MAX_SECTION_REVIEWS}): do a full review (no region) and finalize`,
      );
    }
    autoShape(entry.draft, ctx.reg); // saved with the commit below, but this is not an edit
    const report = lint(entry.draft, ctx.reg, entry.type);
    let target = entry.draft;
    let origin: Vec3 = [0, 0, 0];
    if (region) {
      const c = cropDraft(entry.draft, region.from, region.to);
      if (!c.ok) return errorOutput(c.error);
      target = c.value.draft;
      origin = c.value.origin;
    }
    const inside = (p: Vec3): boolean =>
      p[0] >= origin[0] && p[0] < origin[0] + target.size[0] &&
      p[1] >= origin[1] && p[1] < origin[1] + target.size[1] &&
      p[2] >= origin[2] && p[2] < origin[2] + target.size[2];
    // A section is reviewed before the rest exists, so rules about the whole build wait for the full review.
    const issues = region ? report.issues.filter((i) => inside(i.pos) && !WHOLE_BUILD_RULES.has(i.rule)) : report.issues;
    const round = region ? entry.sectionRounds + 1 : entry.rounds + 1;
    const tag = region ? `s${round}` : `r${round}`;
    const to: Vec3 = [origin[0] + target.size[0] - 1, origin[1] + target.size[1] - 1, origin[2] + target.size[2] - 1];
    const local = ([x, y, z]: Vec3): Vec3 => [x - origin[0], y - origin[1], z - origin[2]];
    const map = walkMap(entry.draft, ctx.reg); // the whole draft: a section's roof may lie above the section
    const doors = map.doors.filter((d) => inside(d.pos)).map((d, i) => ({ ...d, pos: local(d.pos), label: String(i + 1) }));
    const shots: { name: string; opts: RenderOptions }[] = OUTSIDE_VIEWS.map((view) => ({ name: view, opts: { view } }));
    shots.push({ name: "top", opts: { view: "top", marks: doors.slice(0, MAX_DOORS) } });
    for (const floor of storeys(map, origin, to)) {
      const y = floor - origin[1];
      const marks = doors.slice(0, MAX_DOORS).filter((d) => Math.abs(d.pos[1] - y) <= 1);
      // cut above head height: the walls and doors of this storey stay, its ceiling goes
      shots.push({ name: `floor-y${floor}`, opts: { view: "cutaway", cutY: Math.min(y + 1, target.size[1] - 1), marks } });
    }
    const files: { path: string; png: Uint8Array }[] = [];
    for (const { name, opts } of shots) {
      const r = render(target, ctx.reg, { ...opts, size: reviewSize(target.size, opts.view) });
      if (!r.ok) return errorOutput(r.error);
      files.push({ path: path.join(ctx.work, ".vibe", "reviews", `${entry.draft.id}-${tag}-${name}.png`), png: r.value.png });
    }
    for (const f of files) {
      const w = atomicWrite(f.path, f.png);
      if (!w.ok) return errorOutput(w.error);
    }
    let critic: string;
    try {
      critic = readFileSync(specPath("prompts/critic.md"), "utf8");
    } catch (e) {
      return fail("not_found", `cannot read prompts/critic.md: ${errMsg(e)}`);
    }
    if (region) {
      entry.sectionRounds = round;
    } else {
      entry.rounds = round;
      entry.reviewSeq = entry.editSeq;
    }
    const warning = ctx.store.save(entry);
    // One picture for the builder; the critic reads all of them from disk, so they are not paid for twice.
    const images: Content[] = files.slice(0, 1).map((f) => ({
      type: "image",
      data: Buffer.from(f.png).toString("base64"),
      mimeType: "image/png",
    }));
    const errors = issues.filter((i) => i.severity === "error").length;
    const lintOut = { errors, warnings: issues.length - errors, issues: issues.slice(0, 50) };
    const head = textOutput(
      region
        ? { section: round, maxSections: MAX_SECTION_REVIEWS, origin, region: { from: origin, to }, lint: lintOut }
        : { round, maxRounds: MAX_ROUNDS, lint: lintOut },
    );
    const notes = [
      `Review images:\n${files.map((f) => f.path).join("\n")}`,
      region
        ? `Section review of ${origin.join(",")}..${to.join(",")}. Coordinates in these renders are local to the section: add ${origin.join(",")} to get draft coordinates. Tell the critic it is a section review. This is not the review finalize needs.`
        : undefined,
      doors.length > 0
        ? `Doors, numbered as on the top and floor renders:\n${doors
            .slice(0, MAX_DOORS)
            .map((d) => `${d.label}. ${d.id} at ${d.pos.join(",")}`)
            .join("\n")}${doors.length > MAX_DOORS ? `\nand ${doors.length - MAX_DOORS} more` : ""}`
        : "Doors: none",
      checklist(entry.type),
      `Brief:\n${str(args, "brief")}`,
      `Critic prompt:\n${critic}`,
      warning,
    ]
      .filter((s) => s !== undefined)
      .join("\n\n");
    return { content: [...head.content, { type: "text", text: notes }, ...images] };
  });
}

function finalize(args: Record<string, unknown>, ctx: Ctx): ToolOutput {
  const name = str(args, "name");
  if (!NAME_RE.test(name) || isDeviceName(name)) return fail("bad_params", `invalid schematic name "${name}"`);
  return withDraft(args, ctx, (entry) => {
    if (!(entry.rounds >= MAX_ROUNDS || entry.reviewSeq === entry.editSeq)) {
      return fail("bad_params", "call submit_for_review after your last edit");
    }
    const clone = cloneDraft(entry.draft);
    autoShape(clone, ctx.reg);
    const report = lint(clone, ctx.reg, entry.type);
    if (report.errors > 0) {
      const lines = report.issues.filter((i) => i.severity === "error").map((i) => `${i.rule}: ${i.message}`);
      return fail("bad_params", `lint found ${report.errors} errors; fix them and submit_for_review again:\n${lines.slice(0, 50).join("\n")}`);
    }
    const bytes = writeSchem(clone, ctx.reg, { name, date: Date.now(), generator: `vibe-builder ${VERSION}` });
    if (!bytes.ok) return errorOutput(bytes.error);
    const dir = path.join(ctx.work, "schematics");
    const file = path.join(dir, `${name}.schem`);
    const w = atomicWrite(file, bytes.value.bytes);
    if (!w.ok) return errorOutput(w.error);
    const markdown = materialsMarkdown(materials(clone, ctx.reg), name);
    const md = atomicWrite(path.join(dir, `${name}.materials.md`), markdown);
    entry.draft = clone;
    const notes = [ctx.store.save(entry), md.ok ? undefined : `warning: materials list not written: ${md.error.message}`];
    return textOutput({ path: file, materials: markdown, warnings: capWarnings(bytes.value.warnings) }, ...notes);
  });
}

function exportToMinecraft(args: Record<string, unknown>, ctx: Ctx): ToolOutput {
  const name = str(args, "name");
  if (!NAME_RE.test(name) || isDeviceName(name)) return fail("bad_params", `invalid schematic name "${name}"`);
  const src = path.join(ctx.work, "schematics", `${name}.schem`);
  if (!existsSync(src)) return fail("not_found", `no finalized schematic "${name}": finalize first`);
  const x = exportCtx(ctx);
  const found = findInstances(x);
  if (!found.ok) return errorOutput(found.error);
  const instance = typeof args["instance"] === "string" ? args["instance"] : undefined;
  const picked = pickInstance(found.value, instance);
  if (!picked.ok) return errorOutput(picked.error);
  if ("choose" in picked.value) {
    return textOutput({
      choose: picked.value.choose.map(({ id, path: p, minecraftVersion }) => ({ id, path: p, minecraftVersion })),
    });
  }
  const r = exportSchematic(src, name, picked.value, x, ctx.reg.dataVersion);
  return r.ok ? textOutput({ path: r.value.path, warnings: capWarnings(r.value.warnings) }) : errorOutput(r.error);
}

interface Listed {
  name: string;
  bytes: number;
  modified: string;
  instance?: string;
}

interface Scan {
  listed: Listed[];
  skipped: number;
  truncated: boolean;
}

function scan(
  names: string[],
  stat: (n: string) => { size: number; mtimeMs: number; isFile: boolean } | undefined,
  label: (base: string) => Pick<Listed, "name" | "instance">,
  seen: Set<string>,
): Scan {
  const out: Scan = { listed: [], skipped: 0, truncated: false };
  for (const n of [...names].sort()) {
    if (!n.endsWith(".schem")) continue;
    if (!FILE_RE.test(n)) {
      out.skipped++;
      continue;
    }
    const s = stat(n);
    if (s?.isFile !== true) continue;
    const l = label(n.slice(0, -".schem".length));
    if (seen.has(l.name)) continue;
    if (out.listed.length >= MAX_LISTED) {
      out.truncated = true;
      break;
    }
    seen.add(l.name);
    out.listed.push({ ...l, bytes: s.size, modified: new Date(s.mtimeMs).toISOString() });
  }
  return out;
}

function tryList(x: ExportCtx, dir: string): string[] {
  try {
    return x.listDir(dir);
  } catch {
    return [];
  }
}

function listSchematics(_args: Record<string, unknown>, ctx: Ctx): ToolOutput {
  const dir = path.join(ctx.work, "schematics");
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    // no schematics folder yet
  }
  const working = scan(
    names,
    (n) => {
      try {
        const s = statSync(path.join(dir, n));
        return { size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile() };
      } catch {
        return undefined;
      }
    },
    (base) => ({ name: base }),
    new Set(),
  );
  const x = exportCtx(ctx);
  const found = findInstances(x);
  const game: Listed[] = [];
  let skipped = working.skipped;
  let truncated = working.truncated;
  if (found.ok) {
    const p = pathLib(x);
    for (const inst of found.value) {
      const seen = new Set<string>();
      for (const sub of [p.join(inst.path, "schematics", "vibe"), p.join(inst.path, "schematics")]) {
        const s = scan(
          tryList(x, sub),
          (n) => x.stat(p.join(sub, n)),
          (base) => ({ name: `${inst.id}:${base}`, instance: inst.id }),
          seen,
        );
        game.push(...s.listed);
        skipped += s.skipped;
        truncated ||= s.truncated;
      }
    }
  }
  game.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const extra = {
    ...(skipped > 0 ? { skipped: `${skipped} .schem files with unsupported names are not listed` } : {}),
    ...(truncated ? { truncated: `at most ${MAX_LISTED} files are listed per folder` } : {}),
  };
  return textOutput({ working: working.listed, game, ...extra });
}

/** Resolves `name` to the file to read: a working-folder file or one inside a known instance. */
function resolveSource(name: string, ctx: Ctx): { files: string[] } | ToolOutput {
  const colon = name.indexOf(":");
  if (colon < 0) {
    if (!FILE_RE.test(name) || isDeviceName(name)) return fail("bad_params", `invalid schematic name "${name}"`);
    return { files: [path.join(ctx.work, "schematics", `${name}.schem`)] };
  }
  const x = exportCtx(ctx);
  const found = findInstances(x);
  const insts: Instance[] = found.ok ? found.value : [];
  const inst = insts.find((i) => name.startsWith(`${i.id}:`));
  if (inst === undefined) {
    return fail("not_found", `unknown schematic "${name}": use a name from list_schematics`);
  }
  const base = name.slice(inst.id.length + 1);
  if (!FILE_RE.test(base) || isDeviceName(base)) return fail("bad_params", `invalid schematic name "${name}"`);
  const p = pathLib(x);
  return {
    files: [p.join(inst.path, "schematics", "vibe", `${base}.schem`), p.join(inst.path, "schematics", `${base}.schem`)],
  };
}

function loadSchematic(args: Record<string, unknown>, ctx: Ctx): ToolOutput {
  const name = str(args, "name");
  const src = resolveSource(name, ctx);
  if (!("files" in src)) return src;
  let bytes: Uint8Array | undefined;
  for (const f of src.files) {
    let s: ReturnType<typeof statSync> | undefined;
    try {
      s = statSync(f);
    } catch {
      continue;
    }
    if (!s.isFile()) continue;
    if (s.size > MAX_LOAD_BYTES) return fail("too_large", `${name} is larger than ${MAX_LOAD_BYTES / 1024 / 1024} MiB`);
    try {
      bytes = readFileSync(f);
    } catch (e) {
      return fail("not_found", `cannot read ${name}: ${errMsg(e)}`);
    }
    break;
  }
  if (bytes === undefined) return fail("not_found", `no schematic "${name}": use a name from list_schematics`);

  const base = sanitizeName(name.slice(name.indexOf(":") + 1));
  const id = ctx.store.allocateId(base);
  if (!id.ok) return errorOutput(id.error);
  const release = (): void => {
    try {
      unlinkSync(path.join(ctx.work, ".vibe", "drafts", `${id.value}.json`));
    } catch {
      // an empty reservation file only burns an id
    }
  };
  const r = readSchem(bytes, ctx.reg, id.value, base);
  if (!r.ok) {
    release();
    return errorOutput(r.error);
  }
  const { draft, warnings } = r.value;
  if (draft.size.some((n, i) => n > (MAX_SIZE[i] ?? 0))) {
    release();
    return fail("too_large", `remix supports up to ${MAX_SIZE.join("x")}; this schematic is ${draft.size.join("x")}`);
  }
  const added = ctx.store.add(draft, isBuildType(args["type"]) ? args["type"] : "other");
  if (!added.ok) return errorOutput(added.error);
  const safe = warnings.filter((w) => w.length <= 128 && SAFE_WARNING_RE.test(w));
  const hidden = warnings.length - safe.length;
  const shown = capWarnings(hidden > 0 ? [...safe, `and ${hidden} more unreadable states`] : safe);
  return textOutput({ draft: id.value, size: draft.size, warnings: shown });
}

export const finishHandlers: Pick<
  Record<ToolName, Handler>,
  "submit_for_review" | "finalize" | "export_to_minecraft" | "list_schematics" | "load_schematic"
> = {
  submit_for_review: submitForReview,
  finalize,
  export_to_minecraft: exportToMinecraft,
  list_schematics: listSchematics,
  load_schematic: loadSchematic,
};
