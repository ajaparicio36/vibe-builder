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
  it("region reviews show only that box, in draft coordinates, and do not count as the full review", async () => {
    const { client, work } = await start();
    const d = await call(client, "new_draft", { name: "wide", type: "other", size: [60, 6, 6], palette: { wall: "stone" } });
    const id = json(d)["draft"] as string;
    await call(client, "apply_ops", { draft: id, ops: [{ op: "fill", from: [0, 0, 0], to: [59, 0, 5], block: "@wall" }] });
    const s = await call(client, "submit_for_review", { draft: id, brief: "a long wall", region: { from: [50, 0, 0], to: [20, 5, 5] } });
    expect(s.isError, text(s)).toBeUndefined();
    expect(json(s)).toMatchObject({ section: 1, region: { from: [20, 0, 0], to: [50, 5, 5] } });
    expect(readdirSync(join(work, ".vibe", "reviews")).filter((f) => f.includes("-s1-"))).toHaveLength(7);
    expect(text(await call(client, "finalize", { draft: id, name: "wide" }))).toContain("call submit_for_review after your last edit");
    expect(json(await call(client, "submit_for_review", { draft: id, brief: "a long wall" }))).toMatchObject({ round: 1 });
    expect((await call(client, "finalize", { draft: id, name: "wide" })).isError).toBeUndefined();
  }, 60_000);

  it("a four-part hall: every part must pass, joins are checked, then the whole", async () => {
    const e = mkEnv();
    let client = await connect(e);
    const brief = "a big hall";
    const d = await call(client, "new_draft", { name: "hall", type: "hall", size: [128, 12, 128], palette: { wall: "stone_bricks", light: "sea_lantern" } });
    expect(text(d)).toContain("Checklist for a hall");
    const id = json(d)["draft"] as string;
    const review = (args: Record<string, unknown> = {}): Promise<Reply> => call(client, "submit_for_review", { draft: id, brief, ...args });
    const verdict = (part: string, v: "pass" | "fail"): Promise<Reply> => call(client, "record_verdict", { draft: id, part, verdict: v });
    const ops = async (list: Record<string, unknown>[]): Promise<void> => {
      const r = await call(client, "apply_ops", { draft: id, ops: list });
      expect(text(r)).not.toContain('"ok":false');
    };

    expect(text(await review())).toContain("call plan_parts");
    const plan = json(await call(client, "plan_parts", { draft: id }))["parts"] as { name: string; from: number[]; to: number[] }[];
    expect(plan.map((p) => [p.name, p.from, p.to])).toEqual([
      ["p1", [0, 0, 0], [63, 11, 63]],
      ["p2", [64, 0, 0], [127, 11, 63]],
      ["p3", [0, 0, 64], [63, 11, 127]],
      ["p4", [64, 0, 64], [127, 11, 127]],
    ]);
    expect(text(await review({ part: "p1" }))).toContain('part "p1" is empty');

    // p1 and p2 first: floor, outer walls and roof over the north half, p2's north wall 1 block off
    const light = [16, 32, 48].flatMap((x) => [16, 32, 48].map((z) => ({ x, y: 10, z, state: "@light" })));
    await ops([
      { op: "fill", from: [0, 0, 0], to: [127, 0, 63], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 11, 0], to: [127, 11, 63], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 1, 0], to: [0, 10, 63], block: "@wall", mode: "solid" },
      { op: "fill", from: [127, 1, 0], to: [127, 10, 63], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 1, 0], to: [63, 10, 0], block: "@wall", mode: "solid" },
      { op: "fill", from: [64, 1, 1], to: [127, 10, 1], block: "@wall", mode: "solid" },
      { op: "set_blocks", entries: light },
    ]);
    const p1 = await review({ part: "p1" });
    expect(json(p1)).toMatchObject({ part: "p1", review: 1, maxReviews: 4, region: { from: [0, 0, 0], to: [63, 11, 63] } });
    expect(text(p1)).not.toContain("Joins between parts"); // no neighbour reviewed yet
    expect(text(await review())).toContain("p1: reviewed, but the critic's verdict is not recorded");
    expect(text(await verdict("p1", "fail"))).toContain("p1: failed its last review");
    expect(text(await verdict("p1", "pass"))).toContain("no review waiting");
    await review({ part: "p1" });
    await verdict("p1", "pass");

    const p2 = await review({ part: "p2" });
    expect(text(p2)).toMatch(/offset: p1-p2 at 63,1,0\.\.64,10,0: 10 cells of p1 continue in p2 but shifted by 1 on z/);
    await verdict("p2", "pass");
    expect(text(await review())).toContain("Planned parts with no blocks in them: p3, p4");

    // the south half, with a door
    await ops([
      { op: "fill", from: [0, 0, 64], to: [127, 0, 127], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 11, 64], to: [127, 11, 127], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 1, 64], to: [0, 10, 127], block: "@wall", mode: "solid" },
      { op: "fill", from: [127, 1, 64], to: [127, 10, 127], block: "@wall", mode: "solid" },
      { op: "fill", from: [0, 1, 127], to: [127, 10, 127], block: "@wall", mode: "solid" },
      { op: "place", feature: "door", at: [30, 1, 127], facing: "south" },
    ]);
    expect(text(await review())).toMatch(/p3: not reviewed\np4: not reviewed/);
    client = await connect(e); // the plan and the verdicts survive a restart
    for (const p of ["p3", "p4"]) {
      await review({ part: p });
      await verdict(p, "pass");
    }
    expect(text(await call(client, "finalize", { draft: id, name: "hall" }))).toContain("call submit_for_review");
    const full = await review();
    expect(full.isError, text(full)).toBeUndefined();
    expect(text(full)).toContain("offset: p1-p2");
    expect(readdirSync(join(e.work, ".vibe", "reviews")).filter((f) => f.includes("-r2-join-p1-p2"))).toHaveLength(2);
    // line the walls up: the finding goes away
    await ops([
      { op: "fill", from: [64, 1, 0], to: [127, 10, 0], block: "@wall", mode: "solid" },
      { op: "fill", from: [64, 1, 1], to: [126, 10, 1], block: "minecraft:air", mode: "solid" },
    ]);
    expect(text(await review())).not.toContain("Joins between parts");
    const done = await call(client, "finalize", { draft: id, name: "hall" });
    expect(done.isError, text(done)).toBeUndefined();
  }, 120_000);

  it("lists the 26 tools", async () => {
    const { client } = await start();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(26);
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
