import { expect, test } from "vitest";
import * as core from "./index.js";

test("exports the version", () => {
  expect(core.VERSION).toBe("0.0.0");
});

test("barrel exposes the key API", () => {
  for (const name of ["applyOps", "applyOp", "autoShape", "lint", "gridHash", "createDraft", "parseOp", "slice"]) {
    expect(typeof (core as Record<string, unknown>)[name], name).toBe("function");
  }
});
