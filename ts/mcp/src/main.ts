import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { setSpecDir } from "@vibe-builder/core";
import { createServer } from "./server.js";

/** VIBE_SPEC_DIR, else `spec/` beside the bundle, else the repo's `spec/` (running from ts/mcp/src). */
function findSpecDir(): string | undefined {
  const env = process.env["VIBE_SPEC_DIR"];
  if (env !== undefined && env !== "") return env;
  const here = dirname(fileURLToPath(import.meta.url));
  return [join(here, "spec"), join(here, "..", "..", "..", "spec")].find((d) => existsSync(join(d, "tools.json")));
}

const specDir = findSpecDir();
if (specDir === undefined) {
  process.stderr.write("vibe-builder: cannot find the spec folder (tools.json); set VIBE_SPEC_DIR.\n");
  process.exit(1);
}
setSpecDir(specDir);
await createServer().connect(new StdioServerTransport());
