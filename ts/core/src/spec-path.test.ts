import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { loadRegistry } from "./registry.js";
import { setSpecDir, specDir, specPath } from "./spec-path.js";

const saved = process.env["VIBE_SPEC_DIR"];

beforeEach(() => {
  setSpecDir(undefined);
  delete process.env["VIBE_SPEC_DIR"];
});

afterEach(() => {
  setSpecDir(undefined);
  if (saved === undefined) delete process.env["VIBE_SPEC_DIR"];
  else process.env["VIBE_SPEC_DIR"] = saved;
});

describe("specDir", () => {
  test("defaults to the repo spec dir", () => {
    expect(existsSync(specPath("tools.json"))).toBe(true);
  });

  test("env override", () => {
    process.env["VIBE_SPEC_DIR"] = resolve("/env-spec");
    expect(specDir()).toBe(resolve("/env-spec"));
    expect(specPath("a.json")).toBe(join(resolve("/env-spec"), "a.json"));
  });

  test("empty env is ignored", () => {
    process.env["VIBE_SPEC_DIR"] = "";
    expect(existsSync(specPath("tools.json"))).toBe(true);
  });

  test("setSpecDir beats env, undefined resets", () => {
    process.env["VIBE_SPEC_DIR"] = resolve("/env-spec");
    setSpecDir(resolve("/set-spec"));
    expect(specDir()).toBe(resolve("/set-spec"));
    setSpecDir(undefined);
    expect(specDir()).toBe(resolve("/env-spec"));
  });

  test("loadRegistry reads through setSpecDir and honours changes", () => {
    const real = specDir();
    setSpecDir(real);
    expect(loadRegistry().has("minecraft:stone")).toBe(true);
    setSpecDir(resolve("/does-not-exist"));
    expect(() => loadRegistry()).toThrow();
    setSpecDir(real);
    expect(loadRegistry().has("minecraft:stone")).toBe(true);
  });
});
