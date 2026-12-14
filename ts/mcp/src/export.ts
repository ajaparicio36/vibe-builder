import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { atomicWrite, isDeviceName, mfail, mok, NAME_RE } from "./files.js";
import type { McpResult } from "./files.js";

export interface FileStat {
  readonly size: number;
  readonly mtimeMs: number;
  readonly isFile: boolean;
  readonly isDir: boolean;
}

export interface ExportCtx {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly wsl: boolean;
  exists(p: string): boolean;
  /** Throws like fs (ENOENT etc.). */
  readFile(p: string): string;
  listDir(p: string): string[];
  stat(p: string): FileStat | undefined;
}

export interface Instance {
  readonly id: string;
  readonly path: string;
  readonly minecraftVersion?: string;
  readonly dataVersion?: number;
  readonly source: "instances.json" | "VIBE_MC_DIR" | "default";
}

export function defaultCtx(): ExportCtx {
  const env = process.env;
  const platform = process.platform;
  let wsl = false;
  if (platform === "linux") {
    wsl = (env["WSL_DISTRO_NAME"] ?? "") !== "";
    if (!wsl) {
      try {
        wsl = readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
      } catch {
        // not Linux proc: not WSL
      }
    }
  }
  return {
    home: homedir(),
    env,
    platform,
    wsl,
    exists: (p) => existsSync(p),
    readFile: (p) => readFileSync(p, "utf8"),
    listDir: (p) => readdirSync(p),
    stat: (p): FileStat | undefined => {
      const s = statSync(p, { throwIfNoEntry: false });
      return s === undefined
        ? undefined
        : { size: s.size, mtimeMs: s.mtimeMs, isFile: s.isFile(), isDir: s.isDirectory() };
    },
  };
}

const MAX_INSTANCES_JSON = 1024 * 1024;
const WSL_SKIP_USERS = new Set(["public", "default", "default user", "all users"]);
const WIN_DRIVE_RE = /^([A-Za-z]):[\\/]/;

function pathLib(ctx: ExportCtx): typeof path.posix {
  return ctx.platform === "win32" ? path.win32 : path.posix;
}

function errCode(e: unknown): string | undefined {
  return typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
    ? e.code
    : undefined;
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Absolute, non-UNC, existing directory (WSL: a `C:\` path maps to `/mnt/c/...`); else undefined. */
function usableDir(raw: unknown, ctx: ExportCtx): string | undefined {
  if (typeof raw !== "string" || raw === "" || raw.startsWith("\\\\") || raw.startsWith("//")) {
    return undefined;
  }
  const p = pathLib(ctx);
  let abs: string;
  const drive = WIN_DRIVE_RE.exec(raw);
  if (ctx.wsl && drive?.[1] !== undefined) {
    abs = path.posix.normalize(`/mnt/${drive[1].toLowerCase()}/${raw.slice(3).replaceAll("\\", "/")}`);
  } else if (p.isAbsolute(raw)) {
    abs = p.normalize(raw);
  } else {
    return undefined;
  }
  return ctx.stat(abs)?.isDir === true ? abs : undefined;
}

function makeInstance(
  p: string,
  source: Instance["source"],
  meta?: { minecraftVersion?: unknown; dataVersion?: unknown },
): Instance {
  const id = createHash("sha1").update(p).digest("hex").slice(0, 8);
  const mv = meta?.minecraftVersion;
  const dv = meta?.dataVersion;
  return {
    id,
    path: p,
    source,
    ...(typeof mv === "string" && mv !== "" ? { minecraftVersion: mv } : {}),
    ...(typeof dv === "number" && Number.isFinite(dv) ? { dataVersion: dv } : {}),
  };
}

/** ENOENT = no file (ok, empty); unreadable or corrupt = error. */
function readInstancesFile(file: string, ctx: ExportCtx): McpResult<Instance[]> {
  let text: string;
  try {
    const st = ctx.stat(file);
    if (st === undefined) return mok([]);
    if (!st.isFile || st.size > MAX_INSTANCES_JSON) {
      return mfail("bad_params", `${file} is not a regular file under 1 MiB`);
    }
    text = ctx.readFile(file);
  } catch (e) {
    return errCode(e) === "ENOENT" ? mok([]) : mfail("bad_params", `cannot read ${file}: ${errMsg(e)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return mfail("bad_params", `${file} is not valid JSON: ${errMsg(e)}`);
  }
  if (!isRecord(json) || !Array.isArray(json["instances"])) {
    return mfail("bad_params", `${file} has no "instances" array`);
  }
  const out: Instance[] = [];
  for (const entry of json["instances"] as unknown[]) {
    if (!isRecord(entry)) continue;
    const dir = usableDir(entry["path"], ctx);
    if (dir !== undefined) out.push(makeInstance(dir, "instances.json", entry));
  }
  return mok(out);
}

/** WSL: `/mnt/c/Users/<user>` folders, minus the system profiles. */
function wslUserDirs(ctx: ExportCtx): string[] {
  const root = "/mnt/c/Users";
  try {
    return ctx
      .listDir(root)
      .filter((u) => !WSL_SKIP_USERS.has(u.toLowerCase()))
      .map((u) => path.posix.join(root, u))
      .filter((d) => ctx.stat(d)?.isDir === true);
  } catch {
    return [];
  }
}

function dedupe(list: Instance[]): Instance[] {
  const seen = new Set<string>();
  return list.filter((i) => (seen.has(i.path) ? false : (seen.add(i.path), true)));
}

export function findInstances(ctx: ExportCtx): McpResult<Instance[]> {
  const p = pathLib(ctx);
  const own = readInstancesFile(p.join(ctx.home, ".vibe-builder", "instances.json"), ctx);
  if (!own.ok) return own;
  let found = own.value;
  if (found.length === 0 && ctx.wsl) {
    for (const user of wslUserDirs(ctx)) {
      const r = readInstancesFile(path.posix.join(user, ".vibe-builder", "instances.json"), ctx);
      if (!r.ok) return r;
      found = found.concat(r.value);
    }
  }
  if (found.length > 0) return mok(dedupe(found));

  const fromEnv = usableDir(ctx.env["VIBE_MC_DIR"], ctx);
  if (fromEnv !== undefined) return mok([makeInstance(fromEnv, "VIBE_MC_DIR")]);

  const defaults: string[] = [];
  if (ctx.platform === "win32") {
    const appdata = ctx.env["APPDATA"];
    if (appdata !== undefined && appdata !== "") defaults.push(path.win32.join(appdata, ".minecraft"));
  } else if (ctx.platform === "darwin") {
    defaults.push(path.posix.join(ctx.home, "Library", "Application Support", "minecraft"));
  } else if (ctx.wsl) {
    for (const user of wslUserDirs(ctx)) defaults.push(path.posix.join(user, "AppData", "Roaming", ".minecraft"));
  } else {
    defaults.push(path.posix.join(ctx.home, ".minecraft"));
  }
  const dirs = defaults.flatMap((d) => usableDir(d, ctx) ?? []);
  return mok(dedupe(dirs.map((d) => makeInstance(d, "default"))));
}

const NO_INSTANCES =
  "no Minecraft instance found. Register one by launching it once with the Vibe Builder mod " +
  "(it writes ~/.vibe-builder/instances.json), or set VIBE_MC_DIR to the game folder, " +
  "or use the default folder (%APPDATA%\\.minecraft on Windows, ~/Library/Application Support/minecraft " +
  "on macOS, ~/.minecraft on Linux).";

export function pickInstance(
  list: readonly Instance[],
  instance?: string,
): McpResult<Instance | { choose: Instance[] }> {
  if (list.length === 0) return mfail("bad_params", NO_INSTANCES);
  if (instance !== undefined) {
    const hit = list.find((i) => i.id === instance || i.path === instance);
    return hit
      ? mok(hit)
      : mfail("not_found", `unknown instance "${instance}"`, list.map((i) => i.id));
  }
  const [only] = list;
  return list.length === 1 && only !== undefined ? mok(only) : mok({ choose: [...list] });
}

export function exportSchematic(
  srcFile: string,
  name: string,
  inst: Instance,
  ctx: ExportCtx,
  regDataVersion: number,
): McpResult<{ path: string; warnings: string[] }> {
  if (!NAME_RE.test(name)) return mfail("bad_params", `invalid schematic name "${name}"`);
  if (isDeviceName(name)) return mfail("bad_params", `"${name}" is a reserved device name`);
  const p = pathLib(ctx);
  // The instance root is never created: it must already be there.
  if (ctx.stat(inst.path)?.isDir !== true) {
    return mfail("not_found", `game folder ${inst.path} no longer exists`);
  }
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(srcFile);
  } catch (e) {
    return mfail("not_found", `cannot read ${srcFile}: ${errMsg(e)}`);
  }
  const target = p.join(inst.path, "schematics", "vibe", `${name}.schem`);
  const written = atomicWrite(target, bytes);
  if (!written.ok) return written;
  const warnings: string[] = [];
  if (inst.dataVersion !== undefined && inst.dataVersion < regDataVersion) {
    warnings.push(
      `instance data version ${inst.dataVersion} is older than ${regDataVersion}: the mod there will refuse this file; update Minecraft to 26.4`,
    );
  }
  if (ctx.stat(p.join(inst.path, "mods"))?.isDir !== true) {
    warnings.push(`${inst.path} has no mods/ folder: is this the right instance?`);
  }
  return mok({ path: target, warnings });
}
