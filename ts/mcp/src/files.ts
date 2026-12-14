import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { ErrorCode } from "@vibe-builder/core";

export type McpErrorCode = ErrorCode | "not_found";
export interface McpError {
  readonly code: McpErrorCode;
  readonly message: string;
  readonly allowed?: readonly string[];
}
export type McpResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: McpError };

export function mok<T>(value: T): McpResult<T> {
  return { ok: true, value };
}

export function mfail<T = never>(
  code: McpErrorCode,
  message: string,
  allowed?: readonly string[],
): McpResult<T> {
  return { ok: false, error: allowed ? { code, message, allowed } : { code, message } };
}

export const NAME_RE: RegExp = /^[a-z0-9_-]{1,64}$/;

const DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Windows reserved device names, also with an extension or trailing dots/spaces ("con.txt", "nul "). */
export function isDeviceName(name: string): boolean {
  return DEVICE_RE.test((name.split(".")[0] ?? "").trimEnd());
}

/** For names that come from loaded files: lowercase, other chars -> `_`, max 64, empty -> `draft`. */
export function sanitizeName(s: string): string {
  const out = s.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 64);
  return out === "" ? "draft" : out;
}

/** First of VIBE_WORKDIR, CLAUDE_PROJECT_DIR that is non-empty, absolute and has no `${`; else cwd. */
export function workDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd: string = process.cwd(),
): string {
  for (const key of ["VIBE_WORKDIR", "CLAUDE_PROJECT_DIR"]) {
    const v = env[key];
    if (v !== undefined && v !== "" && isAbsolute(v) && !v.includes("${")) return v;
  }
  return cwd;
}

const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_TRIES = 5;
const RENAME_WAIT_MS = 50;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
    ? e.code
    : undefined;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** mkdir -p the parent, write `.<base>.<hex>.tmp` next to the target, rename over it (retries on Windows locks). */
export function atomicWrite(path: string, data: string | Uint8Array): McpResult<void> {
  const tmp = join(dirname(path), `.${basename(path)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, data);
    for (let i = 1; ; i++) {
      try {
        renameSync(tmp, path);
        return mok(undefined);
      } catch (e) {
        const code = errCode(e);
        if (i >= RENAME_TRIES || code === undefined || !RETRY_CODES.has(code)) throw e;
        sleepSync(RENAME_WAIT_MS);
      }
    }
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // temp may not exist; nothing more to clean up
    }
    return mfail("bad_params", `could not write ${path}: ${errMsg(e)}`);
  }
}
