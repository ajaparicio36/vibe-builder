import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";
import { afterAll, describe, expect, it } from "vitest";
import { atomicWrite, isDeviceName, NAME_RE, sanitizeName, workDir } from "./files.js";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-foundation-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});
const mcpDir = fileURLToPath(new URL("..", import.meta.url));
const abs = (...p: string[]): string => resolve(tmp, ...p);

describe("workDir", () => {
  const cwd = abs("cwd");
  it("prefers VIBE_WORKDIR, then CLAUDE_PROJECT_DIR, then cwd", () => {
    expect(workDir({ VIBE_WORKDIR: abs("a"), CLAUDE_PROJECT_DIR: abs("b") }, cwd)).toBe(abs("a"));
    expect(workDir({ CLAUDE_PROJECT_DIR: abs("b") }, cwd)).toBe(abs("b"));
    expect(workDir({}, cwd)).toBe(cwd);
  });
  it("ignores empty, relative and unexpanded values", () => {
    expect(workDir({ VIBE_WORKDIR: "", CLAUDE_PROJECT_DIR: abs("b") }, cwd)).toBe(abs("b"));
    expect(workDir({ VIBE_WORKDIR: "rel/dir", CLAUDE_PROJECT_DIR: "${CLAUDE_PROJECT_DIR}" }, cwd)).toBe(cwd);
    expect(workDir({ CLAUDE_PROJECT_DIR: `${abs("x")}${sep}\${HOME}` }, cwd)).toBe(cwd);
  });
});

describe("atomicWrite", () => {
  it("creates parent dirs, replaces an existing file and leaves no .tmp", () => {
    const file = abs("w", "deep", "a.json");
    expect(atomicWrite(file, "one").ok).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("one");
    expect(atomicWrite(file, new Uint8Array([1, 2, 3])).ok).toBe(true);
    expect([...readFileSync(file)]).toEqual([1, 2, 3]);
    expect(readdirSync(abs("w", "deep"))).toEqual(["a.json"]);
  });
  it("fails without throwing and cleans up when the target is a directory", () => {
    const dir = abs("w", "isdir.schem");
    mkdirSync(dir, { recursive: true });
    const r = atomicWrite(dir, "x");
    expect(r.ok).toBe(false);
    expect(readdirSync(abs("w")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});

describe("names", () => {
  it("rejects Windows device names", () => {
    for (const n of ["con", "NUL", "com1", "lpt9", "aux.txt", "prn."]) expect(isDeviceName(n), n).toBe(true);
    for (const n of ["console", "com0", "lpt10", "my-con", "house"]) expect(isDeviceName(n), n).toBe(false);
  });
  it("sanitizeName", () => {
    expect(sanitizeName("My House!.v2")).toBe("my_house__v2");
    expect(sanitizeName("")).toBe("draft");
    expect(sanitizeName("a".repeat(100))).toHaveLength(64);
    expect(NAME_RE.test(sanitizeName("Ünï cöde"))).toBe(true);
  });
});

describe("SDK", () => {
  it("handshake: Server tools/list over a linked InMemoryTransport pair", async () => {
    const server = new Server({ name: "t", version: "0" }, { capabilities: { tools: {} } });
    server.setRequestHandler("tools/list", () => ({
      tools: [{ name: "dummy", description: "d", inputSchema: { type: "object" } }],
    }));
    server.setRequestHandler("tools/call", () => ({ content: [{ type: "text", text: "hi" }] }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "c", version: "0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["dummy"]);
    const res = await client.callTool({ name: "dummy", arguments: {} });
    expect(res.content).toEqual([{ type: "text", text: "hi" }]);
    await client.close();
  }, 30_000);

  it("exposes StdioServerTransport", async () => {
    const m = await import("@modelcontextprotocol/server/stdio");
    expect(typeof m.StdioServerTransport).toBe("function");
  });
});

describe("build.mjs", () => {
  it("bundles an entry and copies the runtime spec files", () => {
    const entry = abs("e.ts");
    writeFileSync(entry, 'export const x: number = 1;\nprocess.stdout.write(String(x));\n');
    const out = abs("out");
    execFileSync(process.execPath, [join(mcpDir, "build.mjs"), "--entry", entry, "--outdir", out], {
      stdio: "pipe",
    });
    expect(existsSync(join(out, "vibe-builder-mcp.mjs"))).toBe(true);
    expect(readFileSync(join(out, "vibe-builder-mcp.mjs"), "utf8")).toContain("__vbCreateRequire");
    expect(JSON.parse(readFileSync(join(out, "spec", "tools.json"), "utf8"))).toBeTypeOf("object");
    expect(existsSync(join(out, "spec", "prompts", "critic.md"))).toBe(true);
    for (const f of ["blocks-26.4.json", "palette-26.4.json", "shapes.json", "connect-rules.json", "block-items.json"])
      expect(existsSync(join(out, "spec", f)), f).toBe(true);
  }, 60_000);

  it("exits non-zero for a missing entry", () => {
    expect(() =>
      execFileSync(process.execPath, [join(mcpDir, "build.mjs"), "--entry", abs("nope.ts"), "--outdir", abs("out2")], {
        stdio: "pipe",
      }),
    ).toThrow();
  }, 60_000);
});
