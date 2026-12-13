import { VERSION } from "@vibe-builder/core";
import { expect, test } from "vitest";
import { CORE_VERSION, SERVER_NAME } from "./index.js";

test("imports core across packages", () => {
  expect(SERVER_NAME).toBe("vibe-builder");
  expect(CORE_VERSION).toBe(VERSION);
});
