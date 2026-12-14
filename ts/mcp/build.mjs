import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoSpec = resolve(here, "../../spec");
const SPEC_FILES = [
  "blocks-26.4.json",
  "palette-26.4.json",
  "shapes.json",
  "connect-rules.json",
  "block-items.json",
  "tools.json",
  "prompts/critic.md",
];

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]) : join(here, fallback);
}

const entry = arg("--entry", "src/main.ts");
const outdir = arg("--outdir", "dist");

try {
  await build({
    entryPoints: [entry],
    outfile: join(outdir, "vibe-builder-mcp.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "silent",
    banner: {
      js: 'import { createRequire as __vbCreateRequire } from "node:module"; const require = __vbCreateRequire(import.meta.url);',
    },
  });
  for (const f of SPEC_FILES) {
    mkdirSync(dirname(join(outdir, "spec", f)), { recursive: true });
    copyFileSync(join(repoSpec, f), join(outdir, "spec", f));
  }
} catch (e) {
  process.stderr.write(`build failed: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
