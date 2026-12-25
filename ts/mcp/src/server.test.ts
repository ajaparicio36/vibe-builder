import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { gridHash, loadRegistry, readSchem } from "@vibe-builder/core";
import { afterAll, describe, expect, it } from "vitest";
import type { ExportCtx, FileStat } from "./export.js";
import { createServer } from "./server.js";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-server-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});
const reg = loadRegistry();
const fixDir = new URL("../../../spec/fixtures/", import.meta.url);
const fixture = JSON.parse(readFileSync(new URL("wall-and-door.ops.json", fixDir), "utf8")) as {
  size: [number, number, number];
  palette: Record<string, string>;
  ops: unknown[];
};
const expectedHash = readFileSync(new URL("wall-and-door.hash", fixDir), "utf8").trim();

interface Env {
  client: Client;
  work: string;
  game: string;
}

/** Real fs, temp home, empty env: nothing leaks from the host. */
function fsCtx(home: string): ExportCtx {
  return {
    home,
    env: {},
    platform: process.platform,
    wsl: false,
    exists: (p) => existsSync(p),
    readFile: (p) => readFileSync(p, "utf8"),
    listDir: (p) => readdirSync(p),
    stat: (p): FileStat | undefined => {
      const s = statSync(p, { throwIfNoEntry: false });
      return s === undefined ? undefined : { size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile(), isDir: s.isDirectory() };
    },
  };
}

/** Real temp dirs; one registered game instance; `env: {}` so nothing leaks from the host. */
function mkEnv(): { work: string; game: string; exportCtx: ExportCtx } {
  const root = mkdtempSync(join(tmp, "e-"));
  const work = join(root, "work");
  const game = join(root, "game");
  const home = join(root, "home");
  mkdirSync(game, { recursive: true });
  mkdirSync(join(home, ".vibe-builder"), { recursive: true });
  writeFileSync(join(home, ".vibe-builder", "instances.json"), JSON.stringify({ instances: [{ path: game }] }));
  return { work, game, exportCtx: fsCtx(home) };
}

async function connect(e: { work: string; exportCtx: ExportCtx }): Promise<Client> {
  const server = createServer({ work: e.work, exportCtx: e.exportCtx, reg });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function start(): Promise<Env> {
  const e = mkEnv();
  return { client: await connect(e), work: e.work, game: e.game };
}

interface Reply {
  content: { type: string; text?: string; data?: string }[];
  isError?: boolean;
}

async function call(c: Client, name: string, args: Record<string, unknown>): Promise<Reply> {
  return (await c.callTool({ name, arguments: args })) as unknown as Reply;
}

function json(r: Reply): Record<string, unknown> {
  const first = r.content[0];
  if (first?.type !== "text" || first.text === undefined) throw new Error("expected text first");
  return JSON.parse(first.text) as Record<string, unknown>;
}

function text(r: Reply): string {
  return r.content.map((c) => c.text ?? "").join("\n");
}

async function build(c: Client, name = "wall"): Promise<string> {
  const d = await call(c, "new_draft", { name, type: "other", size: fixture.size, palette: fixture.palette });
  expect(d.isError).toBeUndefined();
  const id = json(d)["draft"] as string;
  const r = await call(c, "apply_ops", { draft: id, ops: fixture.ops });
  expect(r.isError).toBeUndefined();
  return id;
}

const tweak = (c: Client, id: string): Promise<Reply> =>
  call(c, "set_blocks", { draft: id, entries: [{ x: 0, y: 0, z: 0, state: "@wall" }] });

describe("server", () => {
  it("section reviews render only the region, keep the round count and do not unlock finalize", async () => {
    const { client, work } = await start();
    const d = await call(client, "new_draft", { name: "big", type: "other", size: [80, 6, 6], palette: { wall: "stone" } });
    const id = json(d)["draft"] as string;
    await call(client, "apply_ops", { draft: id, ops: [{ op: "fill", from: [0, 0, 0], to: [79, 0, 5], block: "@wall" }] });
    const s = await call(client, "submit_for_review", { draft: id, brief: "a long wall", region: { from: [70, 0, 0], to: [20, 5, 5] } });
    expect(s.isError, text(s)).toBeUndefined();
    expect(json(s)).toMatchObject({ section: 1, origin: [20, 0, 0], region: { from: [20, 0, 0], to: [70, 5, 5] } });
    expect(text(s)).toContain("add 20,0,0 to get draft coordinates");
    expect(readdirSync(join(work, ".vibe", "reviews")).filter((f) => f.includes("-s1-"))).toHaveLength(7);
    const blocked = await call(client, "finalize", { draft: id, name: "big" });
    expect(text(blocked)).toContain("call submit_for_review after your last edit");
    const full = await call(client, "submit_for_review", { draft: id, brief: "a long wall" });
    expect(json(full)).toMatchObject({ round: 1 });
    const done = await call(client, "finalize", { draft: id, name: "big" });
    expect(done.isError).toBeUndefined();
    const r = await call(client, "render", { draft: id, view: "top", region: { from: [0, 0, 0], to: [9, 5, 5] } });
    expect(JSON.parse(r.content[1]?.text ?? "{}")).toMatchObject({ origin: [0, 0, 0] });
  }, 60_000);

  it("lists the 24 tools", async () => {
    const { client } = await start();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(24);
    expect(tools.every((t) => t.inputSchema.type === "object")).toBe(true);
  }, 30_000);

  it("turns unknown tools and bad params into readable isError results", async () => {
    const { client } = await start();
    const unknown = await call(client, "nope", {});
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain("unknown tool");
    const big = await call(client, "new_draft", { name: "x", type: "other", size: [257, 1, 1], palette: {} });
    expect(big.isError).toBe(true);
    expect(text(big)).toContain("bad_params");
  }, 30_000);

  it("A2: review, finalize, export, load and list on wall-and-door", async () => {
    const { client, work, game } = await start();
    const id = await build(client);

    const review = await call(client, "submit_for_review", { draft: id, brief: "a wall with a door" });
    expect(review.isError).toBeUndefined();
    expect(review.content.map((c) => c.type)).toEqual(["text", "text", "image"]);
    expect(json(review)).toMatchObject({ round: 1, maxRounds: 6 });
    const pngs = readdirSync(join(work, ".vibe", "reviews"));
    expect(pngs).toHaveLength(7); // two isometrics, four walls, top; no storey: nothing is roofed
    expect(text(review)).toMatch(/1\. minecraft:oak_door at \d+,\d+,\d+/);
    expect(pngs.every((f) => f.endsWith(".png"))).toBe(true);

    const fin = await call(client, "finalize", { draft: id, name: "wall-and-door" });
    expect(fin.isError).toBeUndefined();
    const schem = join(work, "schematics", "wall-and-door.schem");
    expect(json(fin)["path"]).toBe(schem);
    expect(existsSync(join(work, "schematics", "wall-and-door.materials.md"))).toBe(true);
    const back = readSchem(readFileSync(schem), reg, "x", "wall-and-door");
    if (!back.ok) throw new Error(back.error.message);
    expect(gridHash(back.value.draft, reg)).toBe(expectedHash);

    const exp = await call(client, "export_to_minecraft", { name: "wall-and-door" });
    expect(exp.isError).toBeUndefined();
    const dir = join(game, "schematics", "vibe");
    expect(readdirSync(dir)).toEqual(["wall-and-door.schem"]);

    const list = json(await call(client, "list_schematics", {})) as {
      working: { name: string }[];
      game: { name: string; instance: string }[];
    };
    expect(list.working.map((w) => w.name)).toContain("wall-and-door");
    expect(list.game).toHaveLength(1);
    const g = list.game[0];
    if (g === undefined) throw new Error("no game entry");
    expect(g.name).toMatch(/^[0-9a-f]{8}:wall-and-door$/);

    for (const name of ["wall-and-door", g.name]) {
      const loaded = await call(client, "load_schematic", { name });
      expect(loaded.isError, text(loaded)).toBeUndefined();
      const draft = json(loaded)["draft"] as string;
      const st = await call(client, "stats", { draft });
      expect(st.isError).toBeUndefined();
    }
  }, 30_000);

  it("A3: finalize needs a review after the last edit; six rounds are the cap", async () => {
    const { client } = await start();
    const id = await build(client);

    const early = await call(client, "finalize", { draft: id, name: "gate" });
    expect(early.isError).toBe(true);
    expect(text(early)).toContain("submit_for_review");

    expect((await call(client, "submit_for_review", { draft: id, brief: "b" })).isError).toBeUndefined();
    expect((await tweak(client, id)).isError).toBeUndefined();
    const stale = await call(client, "finalize", { draft: id, name: "gate" });
    expect(stale.isError).toBe(true);

    for (let i = 2; i <= 6; i++) {
      expect((await call(client, "submit_for_review", { draft: id, brief: "b" })).isError).toBeUndefined();
    }
    const seventh = await call(client, "submit_for_review", { draft: id, brief: "b" });
    expect(seventh.isError).toBe(true);

    await tweak(client, id);
    const ok = await call(client, "finalize", { draft: id, name: "gate" });
    expect(ok.isError, text(ok)).toBeUndefined();
  }, 60_000);

  it("rejects device names and unknown sources", async () => {
    const { client } = await start();
    const id = await build(client);
    await call(client, "submit_for_review", { draft: id, brief: "b" });
    expect((await call(client, "finalize", { draft: id, name: "con" })).isError).toBe(true);
    const exp = await call(client, "export_to_minecraft", { name: "never-made" });
    expect(exp.isError).toBe(true);
    expect(text(exp)).toContain("finalize");
    const load = await call(client, "load_schematic", { name: "ffffffff:ghost" });
    expect(load.isError).toBe(true);
  }, 30_000);

  it("restart: a new server on the same work dir still knows the old draft", async () => {
    const e = mkEnv();
    const first = await connect(e);
    const id = await build(first);
    await first.close();
    const second = await connect(e);
    const st = await call(second, "stats", { draft: id });
    expect(st.isError, text(st)).toBeUndefined();
  }, 30_000);
});
