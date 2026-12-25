import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, describe, expect, it } from "vitest";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-stdio-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});
const mcpDir = fileURLToPath(new URL("..", import.meta.url));

interface Reply {
  content: { type: string; text?: string; data?: string }[];
  isError?: boolean;
}

describe("stdio bundle", () => {
  it("builds, starts without VIBE_SPEC_DIR, lists tools and renders a PNG", async () => {
    const out = join(tmp, "dist");
    const work = join(tmp, "work");
    mkdirSync(work, { recursive: true });
    execFileSync(process.execPath, [join(mcpDir, "build.mjs"), "--outdir", out], { stdio: "pipe" });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(out, "vibe-builder-mcp.mjs")],
      env: { PATH: process.env["PATH"] ?? "", VIBE_WORKDIR: work },
      cwd: tmp,
    });
    const client = new Client({ name: "t", version: "0" });
    await client.connect(transport);
    try {
      expect((await client.listTools()).tools).toHaveLength(24);
      const made = (await client.callTool({
        name: "new_draft",
        arguments: { name: "box", type: "other", size: [3, 3, 3], palette: { wall: "minecraft:stone" } },
      })) as unknown as Reply;
      const first = made.content[0];
      if (first?.type !== "text" || first.text === undefined) throw new Error("expected text");
      const draft = (JSON.parse(first.text) as { draft: string }).draft;
      await client.callTool({
        name: "fill",
        arguments: { draft, from: [0, 0, 0], to: [2, 2, 2], block: "@wall", mode: "solid" },
      });
      const img = (await client.callTool({ name: "render", arguments: { draft, view: "iso_se" } })) as unknown as Reply;
      expect(img.isError).toBeUndefined();
      const png = img.content.find((c) => c.type === "image");
      if (png?.data === undefined) throw new Error("no image block");
      expect([...Buffer.from(png.data, "base64").subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    } finally {
      await client.close();
    }
  }, 60_000);
});
