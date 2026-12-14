import { Server } from "@modelcontextprotocol/server";
import { VERSION, loadRegistry, type Registry } from "@vibe-builder/core";
import { listTools, validateArgs } from "./catalog.js";
import { defaultCtx, type ExportCtx } from "./export.js";
import { workDir } from "./files.js";
import { finishHandlers, type FinishCtx } from "./finish.js";
import { errorOutput, handlers, type Handler, type ToolOutput } from "./handlers.js";
import { DraftStore } from "./store.js";

export interface ServerOptions {
  work?: string;
  exportCtx?: ExportCtx;
  reg?: Registry;
}

export function createServer(opts: ServerOptions = {}): Server {
  const work = opts.work ?? workDir();
  const reg = opts.reg ?? loadRegistry();
  const ctx: FinishCtx = { reg, work, store: new DraftStore(reg, work), exportCtx: opts.exportCtx ?? defaultCtx() };
  const all: Partial<Record<string, Handler>> = { ...handlers, ...finishHandlers };

  const run = (name: string, raw: unknown): ToolOutput => {
    try {
      const handler = all[name];
      if (handler === undefined) return errorOutput({ code: "bad_params", message: `unknown tool ${name}` });
      const args = validateArgs(name, raw);
      if (!args.ok) return errorOutput(args.error);
      return handler(args.value, ctx);
    } catch (e) {
      return errorOutput({ code: "internal", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const server = new Server({ name: "vibe-builder", version: VERSION }, { capabilities: { tools: {} } });
  server.setRequestHandler("tools/list", () => ({
    tools: listTools().map((t) => ({ ...t, inputSchema: { ...t.inputSchema, type: "object" as const } })),
  }));
  server.setRequestHandler("tools/call", (request) => ({ ...run(request.params.name, request.params.arguments) }));
  return server;
}
