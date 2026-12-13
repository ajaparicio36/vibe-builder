import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { asNumber, asRecord, asString, asArray } from "./json.ts";

const MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";

export interface JarInfo {
  url: string;
  sha1: string;
}

export interface VersionInfo {
  server: JarInfo;
  client: JarInfo;
  javaMajor: number;
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
  return (await res.json()) as unknown;
}

function jarInfo(downloads: Record<string, unknown>, key: string): JarInfo {
  const d = asRecord(downloads[key], `downloads.${key}`);
  return { url: asString(d["url"], `${key}.url`), sha1: asString(d["sha1"], `${key}.sha1`) };
}

export async function fetchVersionInfo(version: string): Promise<VersionInfo> {
  const manifest = asRecord(await getJson(MANIFEST_URL), "manifest");
  const entry = asArray(manifest["versions"], "manifest.versions")
    .map((v) => asRecord(v, "manifest entry"))
    .find((v) => v["id"] === version);
  if (!entry) throw new Error(`version ${version} not in manifest`);
  const vj = asRecord(await getJson(asString(entry["url"], "entry.url")), "version json");
  const downloads = asRecord(vj["downloads"], "downloads");
  const java = asRecord(vj["javaVersion"], "javaVersion");
  return {
    server: jarInfo(downloads, "server"),
    client: jarInfo(downloads, "client"),
    javaMajor: asNumber(java["majorVersion"], "javaVersion.majorVersion"),
  };
}

function sha1Of(file: string): string {
  return createHash("sha1").update(readFileSync(file)).digest("hex");
}

/** Download `info.url` to `dest` unless a file with the right SHA1 is already there. */
export async function ensureJar(info: JarInfo, dest: string): Promise<void> {
  if (existsSync(dest) && sha1Of(dest) === info.sha1) return;
  mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(info.url);
  if (!res.ok) throw new Error(`GET ${info.url}: ${res.status}`);
  const tmp = `${dest}.part`;
  writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
  const actual = sha1Of(tmp);
  if (actual !== info.sha1) {
    rmSync(tmp, { force: true });
    throw new Error(`SHA1 mismatch for ${info.url}: expected ${info.sha1}, got ${actual}`);
  }
  renameSync(tmp, dest);
}
