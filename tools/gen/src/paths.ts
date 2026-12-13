import path from "node:path";

/** Repo root, independent of cwd. */
export const REPO_ROOT: string = path.resolve(import.meta.dirname, "../../..");
export const SPEC_DIR: string = path.join(REPO_ROOT, "spec");

export function cacheDir(version: string): string {
  return path.join(REPO_ROOT, ".cache", "mc", version);
}
