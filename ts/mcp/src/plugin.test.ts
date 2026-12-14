import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const at = (...p: string[]): string => join(root, ...p);
const text = (path: string): string => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const json = (path: string): unknown => JSON.parse(text(path));

type Rec = Record<string, unknown>;
function isRec(v: unknown): v is Rec {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function rec(v: unknown): Rec {
  if (!isRec(v)) throw new Error("expected an object");
  return v;
}

interface RunModule {
  buildArgs: (prompt: string, opts?: { maxTurns?: number; budgetUsd?: number; pluginDir?: string }) => string[];
}
function isRunModule(v: unknown): v is RunModule {
  return isRec(v) && typeof v["buildArgs"] === "function";
}
const runPath = at("evals", "run.mjs");

interface EvalPrompt {
  id: string;
  prompt: string;
}
function prompts(): EvalPrompt[] {
  const raw = json(at("evals", "prompts.json"));
  if (!Array.isArray(raw)) throw new Error("prompts.json must be an array");
  return raw.map((p: unknown) => {
    const r = rec(p);
    if (typeof r["id"] !== "string" || typeof r["prompt"] !== "string") throw new Error("bad prompt entry");
    return { id: r["id"], prompt: r["prompt"] };
  });
}

describe("plugin metadata", () => {
  it("marketplace, plugin.json and .mcp.json agree on the name", () => {
    const market = rec(json(at(".claude-plugin", "marketplace.json")));
    const manifest = rec(json(at("plugin", ".claude-plugin", "plugin.json")));
    const mcp = rec(json(at("plugin", ".mcp.json")));
    const listed = (market["plugins"] as unknown[]).map(rec);
    expect(market["name"]).toBe("vibe-builder");
    expect(listed).toHaveLength(1);
    expect(listed[0]?.["name"]).toBe("vibe-builder");
    expect(listed[0]?.["source"]).toBe("./plugin");
    expect(manifest["name"]).toBe("vibe-builder");
    const server = rec(rec(mcp["mcpServers"])["vibe-builder"]);
    expect(server["args"]).toEqual(["${CLAUDE_PLUGIN_ROOT}/server/vibe-builder-mcp.mjs"]);
  });

  it("the critic agent body contains spec/prompts/critic.md verbatim", () => {
    const critic = text(at("spec", "prompts", "critic.md")).trim();
    expect(text(at("plugin", "agents", "critic.md"))).toContain(critic);
  });
});

describe("eval prompts", () => {
  it("has 10 unique ids and safe, export-free prompts", () => {
    const list = prompts();
    expect(list).toHaveLength(10);
    expect(new Set(list.map((p) => p.id)).size).toBe(10);
    for (const p of list) {
      expect(p.prompt, p.id).toMatch(/^[A-Za-z0-9 ,.'()-]+$/);
      expect(p.prompt.endsWith("Do not export."), p.id).toBe(true);
    }
    expect(list.find((p) => p.id === "remix")?.prompt).toContain("small-cabin");
  });

  it("buildArgs keeps the prompt as one argv element and runs the skill", async () => {
    const mod: unknown = await import(pathToFileURL(runPath).href);
    if (!isRunModule(mod)) throw new Error("run.mjs must export buildArgs");
    for (const p of prompts()) {
      const args = mod.buildArgs(p.prompt, { maxTurns: 7, budgetUsd: 1 });
      expect(args.filter((a) => a.includes(p.prompt))).toEqual([`/vibe-builder:vibe-build ${p.prompt}`]);
      expect(args[0]).toBe("-p");
      expect(args[1]?.startsWith("/vibe-builder:vibe-build ")).toBe(true);
      expect(args[args.indexOf("--max-turns") + 1]).toBe("7");
      expect(args[args.indexOf("--setting-sources") + 1]).toBe("project,local");
      const allowed = args[args.indexOf("--allowedTools") + 1]?.split(",") ?? [];
      expect(allowed).toContain("Read");
      expect(allowed).toContain("Agent");
      expect(allowed.some((t) => t.endsWith("__export_to_minecraft"))).toBe(false);
      expect(allowed.some((t) => t.endsWith("__finalize"))).toBe(true);
    }
  });

  it("--dry-run prints one argv array per prompt without spawning claude", () => {
    const out = execFileSync(process.execPath, [runPath, "--all", "--dry-run"], { encoding: "utf8" });
    const lines = out.trim().split("\n");
    expect(lines).toHaveLength(10);
    for (const line of lines) {
      const argv: unknown = JSON.parse(line);
      expect(Array.isArray(argv)).toBe(true);
      expect((argv as string[])[1]).toMatch(/^\/vibe-builder:vibe-build /);
    }
  });

  it("refuses to run without --only or --all", () => {
    const r = spawnSync(process.execPath, [runPath], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("usage:");
  });
});

describe("plugin/server layout", () => {
  const server = at("plugin", "server", "vibe-builder-mcp.mjs");
  const tmp = mkdtempSync(join(tmpdir(), "vb-plugin-"));
  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  it.skipIf(!existsSync(server))(
    "starts without VIBE_SPEC_DIR and lists 24 tools (skipped when plugin/server is absent: run pnpm plugin:build)",
    async () => {
      const env: Record<string, string> = { PATH: process.env["PATH"] ?? "", VIBE_WORKDIR: tmp };
      if (process.platform === "win32") env["SystemRoot"] = process.env["SystemRoot"] ?? "";
      const client = new Client({ name: "t", version: "0" });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], env, cwd: tmp }));
      try {
        expect((await client.listTools()).tools).toHaveLength(24);
      } finally {
        await client.close();
      }
    },
    30_000,
  );
});
