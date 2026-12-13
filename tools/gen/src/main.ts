import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildBlockItems, loadOverrides } from "./items.ts";
import { checkJava, pickJava, runDataGenerator } from "./java.ts";
import { stableStringify } from "./json.ts";
import { ensureJar, fetchVersionInfo } from "./mojang.ts";
import { AssetReader, buildPalette, loadPaletteData } from "./palette.ts";
import { cacheDir, SPEC_DIR } from "./paths.ts";
import {
  buildBlocksFile,
  innerServerJar,
  readBlockTags,
  readBlockTypes,
  readDataVersion,
  readReports,
} from "./reports.ts";

function argValue(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function writeSpec(name: string, data: unknown): void {
  mkdirSync(SPEC_DIR, { recursive: true });
  writeFileSync(path.join(SPEC_DIR, name), stableStringify(data));
  console.log(`wrote spec/${name}`);
}

const version = argValue("--version") ?? "26.4";
const cache = cacheDir(version);
mkdirSync(cache, { recursive: true });

const info = await fetchVersionInfo(version);
await ensureJar(info.server, path.join(cache, "server.jar"));
await ensureJar(info.client, path.join(cache, "client.jar"));

const java = pickJava();
checkJava(java, info.javaMajor);
runDataGenerator(java, cache);

const inner = innerServerJar(cache, version);
const reports = readReports(cache);
const blockIds = new Set(reports.blockKeys);

const types = readBlockTypes(java, cache, version, path.resolve(import.meta.dirname, "../java/BlockClasses.java"));
const tags = readBlockTags(inner, blockIds);
const blocksFile = buildBlocksFile(version, readDataVersion(inner), reports, types, tags);
writeSpec(`blocks-${version}.json`, blocksFile);

const overrides = loadOverrides(path.resolve(import.meta.dirname, "item-overrides.json"));
writeSpec("block-items.json", buildBlockItems(reports.blockKeys, reports.itemIds, overrides));

writeSpec(
  `palette-${version}.json`,
  buildPalette(version, blocksFile.blocks, new AssetReader(path.join(cache, "client.jar")), loadPaletteData()),
);
