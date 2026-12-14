// Fails when plugin/server is not byte-identical to a fresh build. Not part of `pnpm test` on purpose.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const live = resolve(here, "../../plugin/server");
const fresh = mkdtempSync(join(tmpdir(), "vb-plugin-check-"));

const files = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true })
        .map((f) => String(f).replaceAll("\\", "/"))
        .filter((f) => statSync(join(dir, f)).isFile())
        .sort()
    : [];

try {
  execFileSync(process.execPath, ["build.mjs", "--outdir", fresh], { cwd: here, stdio: "pipe" });
  const a = files(fresh);
  const b = files(live);
  const diff = [
    ...a.filter((f) => !b.includes(f)).map((f) => `missing in plugin/server: ${f}`),
    ...b.filter((f) => !a.includes(f)).map((f) => `extra in plugin/server: ${f}`),
    ...a.filter((f) => b.includes(f) && !readFileSync(join(fresh, f)).equals(readFileSync(join(live, f)))).map((f) => `differs: ${f}`),
  ];
  if (diff.length > 0) {
    process.stderr.write(`${diff.join("\n")}\nplugin/server is stale: run pnpm plugin:build\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`plugin/server is fresh (${a.length} files)\n`);
  }
} catch (e) {
  process.stderr.write(`plugin:check failed: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
} finally {
  rmSync(fresh, { recursive: true, force: true });
}
