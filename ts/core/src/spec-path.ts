import { join } from "node:path";
import { fileURLToPath } from "node:url";

let override: string | undefined;

/** Pins the spec data directory (undefined resets to env / default). */
export function setSpecDir(dir: string | undefined): void {
  override = dir;
}

/** Resolution order: setSpecDir, then env VIBE_SPEC_DIR (read per call), then the repo `spec/`. */
export function specDir(): string {
  if (override) return override;
  const env = process.env["VIBE_SPEC_DIR"];
  if (env) return env;
  return fileURLToPath(new URL("../../../spec/", import.meta.url));
}

export function specPath(file: string): string {
  return join(specDir(), file);
}
