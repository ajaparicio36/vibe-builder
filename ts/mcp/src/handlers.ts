import {
  applyOp,
  autoShape,
  checkpoint,
  cloneDraft,
  checklist,
  cropDraft,
  isBuildType,
  diff,
  lint,
  listCheckpoints,
  parseOp,
  parseState,
  render,
  revert,
  searchBlocks,
  slice,
  stats,
  type Axis,
  type Op,
  type OpResult,
  type Registry,
  type RenderOptions,
  type Result,
  type Vec3,
  type View,
} from "@vibe-builder/core";
import { validateOp } from "./catalog.js";
import { trimCheckpoints, type DraftStore, type Entry } from "./store.js";

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: "image/png" };

export interface ToolOutput {
  content: Content[];
  isError?: boolean;
}

export interface Ctx {
  reg: Registry;
  store: DraftStore;
  work: string;
}

/** Synchronous on purpose: no await between `store.get` and `store.save`. */
export type Handler = (args: Record<string, unknown>, ctx: Ctx) => ToolOutput;

export type ToolName =
  | "search_blocks"
  | "block_info"
  | "new_draft"
  | "set_blocks"
  | "apply_ops"
  | "fill"
  | "replace"
  | "shape"
  | "roof"
  | "place"
  | "transform"
  | "clear"
  | "stats"
  | "slice"
  | "lint"
  | "diff"
  | "render"
  | "checkpoint"
  | "revert"
  | "plan_parts"
  | "submit_for_review"
  | "record_verdict"
  | "finalize"
  | "export_to_minecraft"
  | "load_schematic"
  | "list_schematics";

const MAX_WARNINGS = 20;

export function errorOutput(e: { code: string; message: string; allowed?: readonly string[] }): ToolOutput {
  const allowed = e.allowed && e.allowed.length > 0 ? `\nallowed: ${e.allowed.join(", ")}` : "";
  return { content: [{ type: "text", text: `${e.code}: ${e.message}${allowed}` }], isError: true };
}

/** Compact JSON text; extra lines (warnings, notes) are appended as further text blocks. */
export function textOutput(value: unknown, ...extra: (string | undefined)[]): ToolOutput {
  const content: Content[] = [{ type: "text", text: JSON.stringify(value) }];
  for (const line of extra) if (line !== undefined) content.push({ type: "text", text: line });
  return { content };
}

export function capWarnings(list: readonly string[]): string[] {
  return list.length <= MAX_WARNINGS
    ? [...list]
    : [...list.slice(0, MAX_WARNINGS), `and ${list.length - MAX_WARNINGS} more`];
}

function str(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  return typeof v === "string" ? v : "";
}

export function withDraft(args: Record<string, unknown>, ctx: Ctx, fn: (e: Entry) => ToolOutput): ToolOutput {
  const e = ctx.store.get(str(args, "draft"));
  return e.ok ? fn(e.value) : errorOutput(e.error);
}

function opResult(r: OpResult): { changed: number; warnings: string[] } {
  return { changed: r.changed, warnings: capWarnings(r.warnings) };
}

function without(args: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter(([k]) => k !== key));
}

function editOp(name: Exclude<ToolName, "apply_ops">): Handler {
  return (args, ctx) =>
    withDraft(args, ctx, (entry) => {
      const op = parseOp({ op: name, ...without(args, "draft") });
      if (!op.ok) return errorOutput(op.error);
      const r = applyOp(entry.draft, op.value, ctx.reg);
      if (!r.ok) return errorOutput(r.error);
      return textOutput(opResult(r.value), ctx.store.markEdited(entry));
    });
}

type ApplyItem =
  | ({ ok: true } & ReturnType<typeof opResult>)
  | { ok: false; error: { code: string; message: string; allowed?: readonly string[] } };

function runOne(entry: Entry, raw: unknown, ctx: Ctx): ApplyItem {
  const fail = (e: { code: string; message: string; allowed?: readonly string[] }): ApplyItem => ({
    ok: false,
    error: e,
  });
  const v = validateOp(raw);
  if (!v.ok) return fail(v.error);
  const op: Result<Op> = parseOp(v.value);
  if (!op.ok) return fail(op.error);
  const r = applyOp(entry.draft, op.value, ctx.reg);
  return r.ok ? { ok: true, ...opResult(r.value) } : fail(r.error);
}

const applyOps: Handler = (args, ctx) =>
  withDraft(args, ctx, (entry) => {
    const ops = Array.isArray(args["ops"]) ? (args["ops"] as unknown[]) : [];
    const results = ops.map((raw) => runOne(entry, raw, ctx));
    const warning = results.some((r) => r.ok) ? ctx.store.markEdited(entry) : undefined;
    return textOutput({ results }, warning);
  });

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isInteger(n));
}

/** The optional `region` argument ({ from, to }), already schema-checked; undefined when absent. */
export function regionArg(args: Record<string, unknown>): { from: Vec3; to: Vec3 } | undefined {
  const r = args["region"];
  if (typeof r !== "object" || r === null) return undefined;
  const { from, to } = r as Record<string, unknown>;
  return isVec3(from) && isVec3(to) ? { from, to } : undefined;
}

function view(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key];
  return typeof v === "number" ? v : undefined;
}

const renderHandler: Handler = (args, ctx) =>
  withDraft(args, ctx, (entry) => {
    let clone = cloneDraft(entry.draft);
    autoShape(clone, ctx.reg); // before cropping: shapes depend on neighbours outside the region
    const region = regionArg(args);
    let origin: Vec3 = [0, 0, 0];
    if (region) {
      const c = cropDraft(clone, region.from, region.to);
      if (!c.ok) return errorOutput(c.error);
      clone = c.value.draft;
      origin = c.value.origin;
    }
    const opts: { -readonly [K in keyof RenderOptions]: RenderOptions[K] } = { view: str(args, "view") as View };
    const size = view(args, "size");
    const cutY = view(args, "cutY");
    const layerY = view(args, "layerY");
    if (size !== undefined) opts.size = size;
    opts.origin = origin;
    if (cutY !== undefined) opts.cutY = cutY - origin[1];
    if (layerY !== undefined) opts.layerY = layerY - origin[1];
    if (typeof args["grid"] === "boolean") opts.grid = args["grid"];
    if (typeof args["labels"] === "boolean") opts.labels = args["labels"];
    const r = render(clone, ctx.reg, opts);
    if (!r.ok) return errorOutput(r.error);
    const { png, width, height, view: v } = r.value;
    return {
      content: [
        { type: "image", data: Buffer.from(png).toString("base64"), mimeType: "image/png" },
        { type: "text", text: JSON.stringify({ view: v, width, height }) },
      ],
    };
  });

export const handlers: Partial<Record<ToolName, Handler>> = {
  search_blocks: (args, ctx) => {
    const limit = typeof args["limit"] === "number" ? args["limit"] : 10;
    return textOutput(searchBlocks(str(args, "query"), limit, ctx.reg));
  },
  block_info: (args, ctx) => {
    const s = parseState(str(args, "id"), ctx.reg);
    if (!s.ok) return errorOutput(s.error);
    const def = ctx.reg.def(s.value.id);
    if (!def) return errorOutput({ code: "unknown_block", message: `Unknown block ${s.value.id}.` });
    return textOutput({ id: s.value.id, properties: def.properties, default: def.default, tags: def.tags });
  },
  new_draft: (args, ctx) => {
    const palette =
      typeof args["palette"] === "object" && args["palette"] !== null
        ? (args["palette"] as Record<string, string>)
        : {};
    const type = isBuildType(args["type"]) ? args["type"] : "other";
    const e = ctx.store.create(str(args, "name"), args["size"] as Vec3, palette, type);
    if (!e.ok) return errorOutput(e.error);
    const { id, size, palette: p } = e.value.draft;
    return textOutput({ draft: id, size, type, palette: p }, checklist(type));
  },
  set_blocks: editOp("set_blocks"),
  apply_ops: applyOps,
  fill: editOp("fill"),
  replace: editOp("replace"),
  shape: editOp("shape"),
  roof: editOp("roof"),
  place: editOp("place"),
  transform: editOp("transform"),
  clear: editOp("clear"),
  stats: (args, ctx) => withDraft(args, ctx, (e) => textOutput(stats(e.draft, ctx.reg))),
  slice: (args, ctx) =>
    withDraft(args, ctx, (e) => {
      const r = slice(e.draft, str(args, "axis") as Axis, Number(args["index"]), ctx.reg);
      return r.ok ? { content: [{ type: "text", text: r.value }] } : errorOutput(r.error);
    }),
  lint: (args, ctx) => withDraft(args, ctx, (e) => textOutput(lint(e.draft, ctx.reg, e.type))),
  diff: (args, ctx) =>
    withDraft(args, ctx, (e) => {
      const r = diff(e.draft, str(args, "checkpoint"), ctx.reg);
      return r.ok ? textOutput(r.value) : errorOutput(r.error);
    }),
  checkpoint: (args, ctx) =>
    withDraft(args, ctx, (e) => {
      checkpoint(e.draft, str(args, "name"));
      const note = trimCheckpoints(e.draft);
      return textOutput({ checkpoint: str(args, "name"), checkpoints: listCheckpoints(e.draft) }, note, ctx.store.save(e));
    }),
  revert: (args, ctx) =>
    withDraft(args, ctx, (e) => {
      const r = revert(e.draft, str(args, "name"));
      return r.ok ? textOutput({ reverted: str(args, "name") }, ctx.store.markEdited(e)) : errorOutput(r.error);
    }),
  render: renderHandler,
};
