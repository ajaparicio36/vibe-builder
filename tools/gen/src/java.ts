import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const DEFAULT_JAVA = "C:/Program Files/Java/jdk-26.0.1/bin/java";

export function pickJava(): string {
  const env = process.env["JAVA"];
  if (env) return env;
  if (existsSync(`${DEFAULT_JAVA}.exe`) || existsSync(DEFAULT_JAVA)) return DEFAULT_JAVA;
  return "java";
}

/** Fail with a clear message when `java` is older than the version json demands. */
export function checkJava(java: string, needMajor: number): void {
  const r = spawnSync(java, ["-version"], { encoding: "utf8" });
  if (r.error) throw new Error(`cannot run ${java}: ${r.error.message}`);
  const m = /version "(\d+)/.exec(`${r.stderr}${r.stdout}`);
  const major = m?.[1] === undefined ? 0 : Number(m[1]);
  if (major < needMajor) {
    throw new Error(`${java} is Java ${major}, need >= ${needMajor}; set JAVA to a newer java binary`);
  }
}

/** Run Minecraft's data generator with cwd = `cwd` (the bundler extracts libraries/ etc. there). */
export function runDataGenerator(java: string, cwd: string): void {
  const r = spawnSync(
    java,
    ["-DbundlerMainClass=net.minecraft.data.Main", "-jar", "server.jar", "--reports", "--output", "generated"],
    { cwd, stdio: "inherit" },
  );
  if (r.status !== 0) throw new Error(`data generator exited with ${String(r.status)}`);
}
