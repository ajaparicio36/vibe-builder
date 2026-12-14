import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { exportSchematic, findInstances, pickInstance } from "./export.js";
import type { ExportCtx, FileStat, Instance } from "./export.js";
import type { McpResult } from "./files.js";

const tmp = mkdtempSync(join(tmpdir(), "vb-mcp-export-"));
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

interface FakeOpts {
  readonly platform?: NodeJS.Platform;
  readonly wsl?: boolean;
  readonly home?: string;
  readonly env?: Record<string, string | undefined>;
  readonly dirs?: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
}

/** In-memory ctx: every file's parents count as directories. */
function fake(o: FakeOpts): ExportCtx {
  const files = o.files ?? {};
  const dirs = new Set(o.dirs ?? []);
  for (const f of Object.keys(files)) {
    for (let i = f.lastIndexOf("/"); i > 0; i = f.lastIndexOf("/", i - 1)) dirs.add(f.slice(0, i));
  }
  for (const d of [...dirs]) {
    for (let i = d.lastIndexOf("/"); i > 0; i = d.lastIndexOf("/", i - 1)) dirs.add(d.slice(0, i));
  }
  return {
    home: o.home ?? "/home/u",
    env: o.env ?? {},
    platform: o.platform ?? "linux",
    wsl: o.wsl ?? false,
    exists: (p) => p in files || dirs.has(p),
    readFile: (p): string => {
      const t = files[p];
      if (t === undefined) throw Object.assign(new Error(`ENOENT ${p}`), { code: "ENOENT" });
      return t;
    },
    listDir: (p): string[] => {
      const pre = `${p}/`;
      const names = new Set<string>();
      for (const k of [...Object.keys(files), ...dirs]) {
        if (k.startsWith(pre)) names.add(k.slice(pre.length).split("/")[0] ?? "");
      }
      return [...names];
    },
    stat: (p): FileStat | undefined => {
      const t = files[p];
      if (t !== undefined) return { size: t.length, mtimeMs: 0, isFile: true, isDir: false };
      return dirs.has(p) ? { size: 0, mtimeMs: 0, isFile: false, isDir: true } : undefined;
    },
  };
}

const sha8 = (s: string): string => createHash("sha1").update(s).digest("hex").slice(0, 8);
const igJson = (entries: unknown[]): string => JSON.stringify({ instances: entries });
const ok = <T>(r: McpResult<T>): T => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};

describe("findInstances: instances.json", () => {
  const ig = "/home/u/.vibe-builder/instances.json";

  it("reads one entry with metadata and a stable sha1 id", () => {
    const ctx = fake({
      dirs: ["/g/one"],
      files: { [ig]: igJson([{ path: "/g/one", minecraftVersion: "26.4", dataVersion: 4700, lastSeen: 1 }]) },
    });
    expect(ok(findInstances(ctx))).toEqual([
      { id: sha8("/g/one"), path: "/g/one", minecraftVersion: "26.4", dataVersion: 4700, source: "instances.json" },
    ]);
  });

  it("reads three entries and drops junk", () => {
    const ctx = fake({
      dirs: ["/g/a", "/g/b", "/g/c"],
      files: {
        [ig]: igJson([
          { path: "/g/a" },
          { path: "relative/dir" },
          { path: "\\\\server\\share\\mc" },
          { path: "//server/share" },
          { path: "/g/missing" },
          { path: 42 },
          { path: "" },
          "junk",
          null,
          { path: "/g/b", dataVersion: "x", minecraftVersion: 5 },
          { path: "/g/c" },
        ]),
      },
    });
    const list = ok(findInstances(ctx));
    expect(list.map((i) => i.path)).toEqual(["/g/a", "/g/b", "/g/c"]);
    expect(list[1]).not.toHaveProperty("dataVersion");
    expect(list[1]).not.toHaveProperty("minecraftVersion");
  });

  it("keeps ids stable when a new entry is inserted before them", () => {
    const base = { dirs: ["/g/a", "/g/b", "/g/0"] };
    const before = ok(findInstances(fake({ ...base, files: { [ig]: igJson([{ path: "/g/a" }, { path: "/g/b" }]) } })));
    const after = ok(
      findInstances(fake({ ...base, files: { [ig]: igJson([{ path: "/g/0" }, { path: "/g/a" }, { path: "/g/b" }]) } })),
    );
    expect(after.map((i) => i.id)).toEqual([sha8("/g/0"), ...before.map((i) => i.id)]);
  });

  it("treats a missing file as none, a corrupt or odd file as an error naming it", () => {
    expect(ok(findInstances(fake({})))).toEqual([]);
    for (const text of ["{not json", "[]", JSON.stringify({ instances: "x" })]) {
      const r = findInstances(fake({ files: { [ig]: text } }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toContain(ig);
    }
  });

  it("does not fall back to VIBE_MC_DIR when instances.json is corrupt", () => {
    const r = findInstances(fake({ dirs: ["/mc"], env: { VIBE_MC_DIR: "/mc" }, files: { [ig]: "{" } }));
    expect(r.ok).toBe(false);
  });

  it("reports an unreadable (non-ENOENT) file as an error", () => {
    const ctx: ExportCtx = {
      ...fake({ files: { [ig]: "{}" } }),
      readFile: () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    };
    expect(findInstances(ctx).ok).toBe(false);
  });
});

describe("findInstances: fallbacks", () => {
  it("uses VIBE_MC_DIR when instances.json has nothing usable", () => {
    const ctx = fake({
      dirs: ["/mc"],
      env: { VIBE_MC_DIR: "/mc" },
      files: { "/home/u/.vibe-builder/instances.json": igJson([{ path: "/gone" }]) },
    });
    expect(ok(findInstances(ctx))).toEqual([{ id: sha8("/mc"), path: "/mc", source: "VIBE_MC_DIR" }]);
  });

  it("ignores a VIBE_MC_DIR that is not an existing directory", () => {
    expect(ok(findInstances(fake({ env: { VIBE_MC_DIR: "/nope" } })))).toEqual([]);
  });

  it("uses the OS default per platform and never invents a missing one", () => {
    const linux = fake({ dirs: ["/home/u/.minecraft"] });
    expect(ok(findInstances(linux)).map((i) => [i.path, i.source])).toEqual([["/home/u/.minecraft", "default"]]);
    const mac = fake({ platform: "darwin", home: "/Users/u", dirs: ["/Users/u/Library/Application Support/minecraft"] });
    expect(ok(findInstances(mac)).map((i) => i.path)).toEqual(["/Users/u/Library/Application Support/minecraft"]);
    expect(ok(findInstances(fake({ platform: "darwin", home: "/Users/u" })))).toEqual([]);
  });

  it("uses %APPDATA%\\.minecraft on win32 (real directory)", () => {
    const appdata = join(tmp, "Roaming");
    mkdirSync(join(appdata, ".minecraft"), { recursive: true });
    const ctx = fake({ platform: "win32", home: join(tmp, "nohome"), env: { APPDATA: appdata } });
    // fake() is posix-keyed, so back it with real fs for this one
    const real: ExportCtx = {
      ...ctx,
      stat: (p) => (existsSync(p) ? { size: 0, mtimeMs: 0, isFile: false, isDir: true } : undefined),
      readFile: (p) => readFileSync(p, "utf8"),
    };
    const list = ok(findInstances(real));
    expect(list).toHaveLength(1);
    expect(list[0]?.path.toLowerCase()).toBe(join(appdata, ".minecraft").toLowerCase());
    expect(list[0]?.source).toBe("default");
  });
});

describe("findInstances: WSL", () => {
  const wsl = { platform: "linux", wsl: true, home: "/home/u" } as const;

  it("maps a Windows path from instances.json to /mnt/<drive>", () => {
    const mc = "/mnt/c/Users/a/AppData/Roaming/.minecraft";
    const ctx = fake({
      ...wsl,
      dirs: [mc],
      files: {
        "/home/u/.vibe-builder/instances.json": igJson([
          { path: "C:\\Users\\a\\AppData\\Roaming\\.minecraft", dataVersion: 1 },
          { path: "\\\\wsl$\\x" },
        ]),
      },
    });
    expect(ok(findInstances(ctx)).map((i) => i.path)).toEqual([mc]);
  });

  it("scans /mnt/c/Users/* for instances.json when home has none, skipping system profiles", () => {
    const a = "/mnt/c/Users/a/AppData/Roaming/.minecraft";
    const pub = "/mnt/c/Users/Public/.minecraft";
    const ctx = fake({
      ...wsl,
      dirs: [a, pub, "/mnt/c/Users/Default", "/mnt/c/Users/All Users"],
      files: {
        "/mnt/c/Users/a/.vibe-builder/instances.json": igJson([{ path: "C:\\Users\\a\\AppData\\Roaming\\.minecraft" }]),
        "/mnt/c/Users/Public/.vibe-builder/instances.json": igJson([{ path: "C:\\Users\\Public\\.minecraft" }]),
      },
    });
    expect(ok(findInstances(ctx)).map((i) => i.path)).toEqual([a]);
  });

  it("lists every default .minecraft under /mnt/c/Users/*, skipping Public", () => {
    const a = "/mnt/c/Users/a/AppData/Roaming/.minecraft";
    const b = "/mnt/c/Users/b/AppData/Roaming/.minecraft";
    const ctx = fake({ ...wsl, dirs: [a, b, "/mnt/c/Users/Public/AppData/Roaming/.minecraft", "/home/u/.minecraft"] });
    const list = ok(findInstances(ctx));
    expect(list.map((i) => i.path)).toEqual([a, b]);
    expect(list.every((i) => i.source === "default")).toBe(true);
  });

  it("maps a Windows VIBE_MC_DIR", () => {
    const mc = "/mnt/d/games/mc";
    const ctx = fake({ ...wsl, dirs: [mc], env: { VIBE_MC_DIR: "D:\\games\\mc" } });
    expect(ok(findInstances(ctx)).map((i) => i.path)).toEqual([mc]);
  });
});

describe("pickInstance", () => {
  const a: Instance = { id: "aaaaaaaa", path: "/g/a", source: "default" };
  const b: Instance = { id: "bbbbbbbb", path: "/g/b", source: "default" };

  it("explains an empty list", () => {
    const r = pickInstance([]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.message).toContain("instances.json");
      expect(r.error.message).toContain("VIBE_MC_DIR");
      expect(r.error.message).toContain(".minecraft");
    }
  });
  it("returns the only instance, or asks to choose among several", () => {
    expect(ok(pickInstance([a]))).toBe(a);
    expect(ok(pickInstance([a, b]))).toEqual({ choose: [a, b] });
  });
  it("matches by id or exact path, otherwise not_found listing ids", () => {
    expect(ok(pickInstance([a, b], "bbbbbbbb"))).toBe(b);
    expect(ok(pickInstance([a, b], "/g/a"))).toBe(a);
    const r = pickInstance([a, b], "zzz");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("not_found");
      expect(r.error.allowed).toEqual(["aaaaaaaa", "bbbbbbbb"]);
    }
    expect(pickInstance([a], "zzz").ok).toBe(false);
  });
});

describe("exportSchematic", () => {
  const bytes = Uint8Array.from([0x1f, 0x8b, 1, 2, 3, 0, 255]);
  const real = (platform: NodeJS.Platform = process.platform): ExportCtx => ({
    ...fake({}),
    platform,
    exists: existsSync,
    readFile: (p) => readFileSync(p, "utf8"),
    listDir: readdirSync,
    stat: (p) => (existsSync(p) ? { size: 0, mtimeMs: 0, isFile: false, isDir: !p.endsWith(".schem") } : undefined),
  });
  const src = join(tmp, "src.schem");
  writeFileSync(src, bytes);

  function game(name: string, withMods: boolean): string {
    const dir = join(tmp, name);
    mkdirSync(join(dir, withMods ? "mods" : "saves"), { recursive: true });
    return dir;
  }

  it("copies the bytes into schematics/vibe, leaves no .tmp, no warnings with mods/ and current data", () => {
    const dir = game("g1", true);
    const inst: Instance = { id: "x", path: dir, dataVersion: 5000, source: "default" };
    const r = ok(exportSchematic(src, "castle", inst, real(), 4700));
    expect(r.path).toBe(join(dir, "schematics", "vibe", "castle.schem"));
    expect(r.warnings).toEqual([]);
    expect(readFileSync(r.path)).toEqual(Buffer.from(bytes));
    expect(readdirSync(join(dir, "schematics", "vibe"))).toEqual(["castle.schem"]);
    // overwrite
    ok(exportSchematic(src, "castle", inst, real(), 4700));
    expect(readdirSync(join(dir, "schematics", "vibe"))).toEqual(["castle.schem"]);
  });

  it("warns about an older dataVersion and a missing mods/ folder", () => {
    const dir = game("g2", false);
    const inst: Instance = { id: "x", path: dir, dataVersion: 100, source: "default" };
    const { warnings } = ok(exportSchematic(src, "castle", inst, real(), 4700));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("update Minecraft to 26.4");
    expect(warnings[1]).toContain("mods/");
  });

  it("rejects device and invalid names without writing", () => {
    const dir = game("g3", true);
    const inst: Instance = { id: "x", path: dir, source: "default" };
    for (const n of ["con", "NUL", "com1", "lpt9", "../x", "A b", ""]) {
      expect(exportSchematic(src, n, inst, real(), 1).ok, n).toBe(false);
    }
    expect(existsSync(join(dir, "schematics"))).toBe(false);
  });

  it("never creates a missing instance root", () => {
    const missing = join(tmp, "not-there");
    const inst: Instance = { id: "x", path: missing, source: "default" };
    const r = exportSchematic(src, "castle", inst, real(), 1);
    expect(r.ok).toBe(false);
    expect(existsSync(missing)).toBe(false);
  });

  it("reports a missing source", () => {
    const inst: Instance = { id: "x", path: game("g4", true), source: "default" };
    const r = exportSchematic(join(tmp, "nope.schem"), "castle", inst, real(), 1);
    expect(r.ok).toBe(false);
  });
});
