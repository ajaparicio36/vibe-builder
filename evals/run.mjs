// Eval runner: headless `claude -p` per prompt, with the plugin loaded from this repo.
// Spends Claude usage on every real run. See evals/README.md.
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  appendFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PLUGIN_DIR = join(REPO, "plugin");
const OUT_ROOT = join(REPO, "evals", "out");
const TOOL_PREFIX = "mcp__plugin_vibe-builder_vibe-builder__";
export const DEFAULTS = { maxTurns: 40, budgetUsd: 3, timeoutMin: 20 };
const USAGE =
  "usage: node evals/run.mjs (--only <id> | --all) [--max-turns 40] [--budget-usd 3] [--timeout-min 20] [--dry-run]\n";

function loadPrompts() {
  return JSON.parse(readFileSync(join(REPO, "evals", "prompts.json"), "utf8"));
}

// Every tool in spec/tools.json except export_to_minecraft, plus Read and Agent (the critic subagent).
function allowedTools() {
  const { tools } = JSON.parse(readFileSync(join(REPO, "spec", "tools.json"), "utf8"));
  const names = tools.map((t) => t.name).filter((n) => n !== "export_to_minecraft");
  return [...names.map((n) => TOOL_PREFIX + n), "Read", "Agent"];
}

// The prompt is one argv element. --setting-sources drops user settings, plugins, hooks and MCP servers.
export function buildArgs(prompt, opts = {}) {
  const { maxTurns = DEFAULTS.maxTurns, budgetUsd = DEFAULTS.budgetUsd, pluginDir = PLUGIN_DIR } = opts;
  return [
    "-p",
    `/vibe-builder:vibe-build ${prompt}`,
    "--plugin-dir",
    pluginDir,
    "--setting-sources",
    "project,local",
    "--output-format",
    "stream-json",
    "--verbose",
    "--max-turns",
    String(maxTurns),
    "--max-budget-usd",
    String(budgetUsd),
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    allowedTools().join(","),
    "--no-session-persistence",
  ];
}

function resolveClaude() {
  const exts = process.platform === "win32" ? (process.env["PATHEXT"] ?? ".EXE;.CMD").split(";") : [""];
  for (const dir of (process.env["PATH"] ?? "").split(delimiter)) {
    for (const ext of exts) {
      const p = join(dir, "claude" + ext.toLowerCase());
      if (existsSync(p) && statSync(p).isFile()) return p;
    }
  }
  throw new Error("claude not found on PATH");
}

function killTree(child) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGINT");
    setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
  }
}

const norm = (p) => {
  let r = p;
  try {
    r = realpathSync(p);
  } catch {
    /* compare the raw path */
  }
  r = resolve(r).replaceAll("\\", "/");
  return process.platform === "win32" ? r.toLowerCase() : r;
};

// Returns a list of problems; any problem aborts the whole run.
function checkInit(ev) {
  const problems = [];
  if (Array.isArray(ev.plugin_errors) && ev.plugin_errors.length) problems.push(`plugin_errors: ${JSON.stringify(ev.plugin_errors)}`);
  if (Array.isArray(ev.mcp_server_errors) && ev.mcp_server_errors.length) problems.push(`mcp_server_errors: ${JSON.stringify(ev.mcp_server_errors)}`);
  const servers = Array.isArray(ev.mcp_servers) ? ev.mcp_servers : [];
  if (!servers.some((s) => String(s?.name).includes("vibe-builder") && s?.status === "connected"))
    problems.push("vibe-builder MCP server is not connected");
  const plugins = Array.isArray(ev.plugins) ? ev.plugins : [];
  if (!plugins.some((p) => String(p?.name) === "vibe-builder" && typeof p?.path === "string" && norm(p.path) === norm(PLUGIN_DIR)))
    problems.push(`vibe-builder plugin not loaded from ${PLUGIN_DIR}`);
  return problems;
}

function onEvent(ev, st, kill) {
  if (ev?.type === "system" && ev.subtype === "init") {
    st.init = ev;
    st.abort = checkInit(ev);
    if (st.abort.length) kill();
  } else if (ev?.type === "assistant") {
    for (const b of ev.message?.content ?? []) {
      if (b?.type !== "tool_use") continue;
      if (String(b.name).startsWith(TOOL_PREFIX)) st.toolCalls++;
      if (b.name === TOOL_PREFIX + "finalize") st.finalizeIds.add(b.id);
      if ((b.name === "Agent" || b.name === "Task") && /critic/.test(JSON.stringify(b.input))) st.critics++;
    }
  } else if (ev?.type === "user") {
    for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
      if (b?.type === "tool_result" && st.finalizeIds.has(b.tool_use_id) && !b.is_error) st.finalized = true;
    }
  } else if (ev?.type === "result") {
    st.result = ev;
  }
}

const safeList = (dir) => (existsSync(dir) ? readdirSync(dir) : []);

async function runOne(entry, opts, stamp) {
  const t0 = Date.now();
  const outDir = join(OUT_ROOT, stamp, entry.id);
  mkdirSync(outDir, { recursive: true });
  const streamFile = join(outDir, "stream.jsonl");
  writeFileSync(streamFile, "");
  const tmp = mkdtempSync(join(tmpdir(), `vb-eval-${entry.id}-`));
  const seeded = entry.id === "remix" ? "small-cabin.schem" : null;
  if (seeded) {
    mkdirSync(join(tmp, "schematics"));
    copyFileSync(join(REPO, "spec", "fixtures", seeded), join(tmp, "schematics", seeded));
  }
  const st = { init: null, result: null, abort: null, error: null, timedOut: false, toolCalls: 0, critics: 0, finalized: false, finalizeIds: new Set(), stderr: "" };
  try {
    const exe = resolveClaude();
    const args = buildArgs(entry.prompt, opts);
    const env = { ...process.env, CLAUDE_PROJECT_DIR: tmp, VIBE_WORKDIR: tmp };
    const shell = /\.(cmd|bat)$/i.test(exe);
    const q = (a) => `"${a}"`; // the prompt regex in the tests guarantees no quote or shell metacharacter
    const child = shell
      ? spawn(q(exe), args.map(q), { cwd: tmp, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(exe, args, { cwd: tmp, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => killTree(child);
    const timer = setTimeout(() => {
      st.timedOut = true;
      kill();
    }, opts.timeoutMin * 60_000);
    let buf = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      appendFileSync(streamFile, chunk);
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line), st, kill);
        } catch {
          /* not a JSON line */
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => {
      st.stderr = (st.stderr + c).slice(-4000);
    });
    await new Promise((done) => {
      child.on("error", (e) => {
        st.error = e.message;
        done();
      });
      child.on("close", done);
    });
    clearTimeout(timer);
  } catch (e) {
    st.error = e instanceof Error ? e.message : String(e);
  } finally {
    const row = summarize(entry.id, st, tmp, seeded, (Date.now() - t0) / 1000);
    const reviews = join(tmp, ".vibe", "reviews");
    if (existsSync(reviews)) cpSync(reviews, join(outDir, "reviews"), { recursive: true, filter: (s) => statSync(s).isDirectory() || s.endsWith(".png") });
    if (existsSync(join(tmp, "schematics"))) cpSync(join(tmp, "schematics"), join(outDir, "schematics"), { recursive: true });
    writeFileSync(
      join(outDir, "result.json"),
      JSON.stringify({ ...row, error: st.error, abort: st.abort, init: st.init && { plugins: st.init.plugins, mcp_servers: st.init.mcp_servers, tools: st.init.tools, plugin_errors: st.init.plugin_errors, mcp_server_errors: st.init.mcp_server_errors }, stderrTail: st.stderr, result: st.result }, null, 2),
    );
    rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    st.row = row;
  }
  return st;
}

function summarize(id, st, tmp, seeded, seconds) {
  const rounds = Math.max(0, ...safeList(join(tmp, ".vibe", "reviews")).map((f) => Number(/-r(\d+)-/.exec(f)?.[1] ?? 0)));
  const finalized = st.finalized || safeList(join(tmp, "schematics")).some((f) => f.endsWith(".schem") && f !== seeded);
  const denials = st.result?.permission_denials?.length ?? 0;
  let status = "ok";
  if (st.timedOut) status = "timeout";
  else if (st.abort?.length || st.error || !st.result || st.result.is_error) status = "error";
  else if (st.toolCalls > 0 && !existsSync(join(tmp, ".vibe"))) {
    status = "error";
    st.error = "work dir did not resolve to the project";
  } else if (denials > 0 || st.critics < rounds) status = "INVALID";
  return { id, status, rounds, critics: st.critics, finalized, denials, cost: st.result?.total_cost_usd ?? null, seconds: Math.round(seconds) };
}

function printTable(rows) {
  const cols = ["id", "status", "rounds", "critics", "finalized", "denials", "cost", "seconds"];
  const cell = (r, c) => (c === "finalized" ? (r[c] ? "yes" : "no") : String(r[c] ?? "-"));
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r, c).length)));
  const line = (f) => cols.map((c, i) => f(c).padEnd(w[i])).join("  ") + "\n";
  process.stdout.write(line((c) => c) + rows.map((r) => line((c) => cell(r, c))).join(""));
}

function parseArgs(argv) {
  const o = { ...DEFAULTS, only: null, all: false, dryRun: false };
  const num = (flag, i) => {
    const n = Number(argv[i]);
    if (!(n > 0)) throw new Error(`${flag} needs a positive number`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--only") o.only = argv[++i] ?? "";
    else if (a === "--all") o.all = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--max-turns") o.maxTurns = num(a, ++i);
    else if (a === "--budget-usd") o.budgetUsd = num(a, ++i);
    else if (a === "--timeout-min") o.timeoutMin = num(a, ++i);
    else throw new Error(`unknown argument ${a}`);
  }
  if (o.all === (o.only !== null)) throw new Error("pass exactly one of --only <id> or --all");
  return o;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n${USAGE}`);
    return 2;
  }
  const prompts = loadPrompts().filter((p) => opts.all || p.id === opts.only);
  if (prompts.length === 0) {
    process.stderr.write(`no prompt with id ${opts.only}\n`);
    return 2;
  }
  if (opts.dryRun) {
    for (const p of prompts) process.stdout.write(JSON.stringify(buildArgs(p.prompt, opts)) + "\n");
    return 0;
  }
  const d = new Date().toISOString();
  const stamp = d.slice(0, 19).replaceAll("-", "").replaceAll(":", "").replace("T", "-");
  const rows = [];
  let aborted = false;
  for (const p of prompts) {
    const st = await runOne(p, opts, stamp);
    rows.push(st.row);
    if (st.abort?.length) {
      process.stderr.write(`init gate failed, aborting the run: ${st.abort.join("; ")}\n`);
      aborted = true;
      break;
    }
  }
  printTable(rows);
  process.stdout.write(`output: ${join(OUT_ROOT, stamp)}\n`);
  return aborted || rows.some((r) => r.status !== "ok") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
