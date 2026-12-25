# Vibe Builder

Turn a sentence like "a cozy spruce cabin with a stone chimney, 15 by 11" into a Minecraft build.

Vibe Builder has two parts. You can use either one alone.

- **Claude plugin** (MCP server, TypeScript). Claude Code drafts the build with block-level tools and renders it. A fresh critic subagent grades the renders, and Claude fixes what it finds until the critic passes the build. Then it writes a Sponge `.schem` v3 file and can export it straight into your Minecraft folder.
- **Fabric mod** (Minecraft Java 26.4). It loads any Sponge `.schem` and places it as a hologram. Missing blocks show as see-through copies of the right block, and wrong blocks show in red. A materials screen tracks what you still need, and creative mode can paste the whole build with one undo. The mod has no AI, no API key and no network code.

Status: usable from source. Nothing is released yet, so you build the mod yourself.

## What it can build

- Drafts up to 256 wide (x), 192 high (y) and 256 long (z). A new build bigger than 64 x 48 x 64 is split into parts. Each part must pass its own review, then the joins between them and the whole build are checked.
- Every block state is checked against the 26.4 block registry, and connecting blocks (fences, panes, walls, stairs) are shaped for you.
- Lint catches floating pieces, sand with nothing under it, torches and plants with nothing to hold them, half doors and beds, loose water, sealed rooms with no way in, and blocked doors before a build is finalized.
- Each build has a type (house, hall, castle, tower, bridge, decoration) with its own rules. Code walks through houses and towers like a player would, and across bridges from end to end.
- Windows default to full glass blocks. Ask for glass panes in your brief if you want them.

## Requirements

| To | You need |
|---|---|
| Use the plugin | [Claude Code](https://claude.com/claude-code), Node 22 or newer on your `PATH` |
| Play with the mod | Minecraft Java 26.4, Fabric Loader 0.20.1 or newer, Fabric API 0.169.3+26.4 |
| Build the mod | A JDK 25 or newer (Gradle must run on it, see below) |
| Work on the code | Node 22 or newer, pnpm 12, a JDK 25 or newer |

## Quick start

**1. Install the plugin.** In Claude Code:

```
/plugin marketplace add ajaparicio36/vibe-builder
/plugin install vibe-builder@vibe-builder
```

Restart Claude Code. Run it in the folder where you want the files to land.

**2. Build something.**

```
/vibe-builder:vibe-build a cozy spruce cabin with a stone chimney, 15 by 11
```

When the critic passes it, Claude writes `schematics/<name>.schem` and a materials list. Ask Claude to export it to Minecraft.

**3. Build the mod and install it.**

```
cd mod
./gradlew build
```

On Windows PowerShell use `.\gradlew build`. Put `mod/build/libs/vibe-builder-0.1.0.jar` (not the `-sources` jar) and Fabric API into your game's `mods/` folder.

If Gradle says it needs "at least JVM runtime version 25", it is running on an older Java. Point `JAVA_HOME` at a JDK 25 or newer and run `./gradlew --stop` once, then build again. In PowerShell, for the current window:

```
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-25'
```

**4. Play.** Press `K` in game, pick the schematic, place it and press `Enter` to lock it. Press `B` for the materials screen. In creative with cheats on, `/vibe paste` builds it and `/vibe undo` takes it back.

Full steps, all keys, export details and troubleshooting: [docs/setup.md](docs/setup.md).

## Updating the plugin

Plugins from this marketplace do not update on their own. To get the latest version:

```
/plugin marketplace update vibe-builder
/plugin update vibe-builder@vibe-builder
```

Then restart Claude Code. Rebuild the mod after `git pull` to update it.

## Privacy

The mod has no network code. The plugin's server runs on your machine, needs no API key, and reads and writes only the folder you run Claude Code in and, when you export, your Minecraft folder. Building uses your normal Claude Code usage.

## Develop and test

```
pnpm install
pnpm typecheck
pnpm lint
pnpm test
```

```
cd mod
./gradlew build
```

`./gradlew build` compiles the mod and runs its JUnit tests.

The plugin runs a committed bundle in `plugin/server/`. After changing anything under `ts/` or `spec/`, rebuild it with `pnpm plugin:build`, and check it is current with `pnpm plugin:check`.

`evals/` holds 10 fixed briefs and a headless runner (`node evals/run.mjs --only <id>` or `--all`, `--dry-run` to only print the commands). Each real run spends Claude usage. See [evals/README.md](evals/README.md).

## Repo layout

| Path | What |
|---|---|
| `ts/core/` | Draft grid, ops, block-state validation, auto-shaping, lint, renderer, `.schem` read and write |
| `ts/mcp/` | MCP stdio server: the 26 tools, draft store, review, finalize, export |
| `plugin/` | Claude Code plugin: manifest, `.mcp.json`, skill, critic agent, bundled server |
| `mod/` | Fabric mod ([README](mod/README.md)) |
| `spec/` | Block registry and palette for 26.4, tool schemas, prompts, test fixtures |
| `evals/` | Eval briefs and runner |
| `tools/gen/` | Generator for the `spec/` data files |
| `docs/setup.md` | Install and usage |
| `docs/adr/` | Decisions |
| `notes/` | Traps, patterns, runbooks |
| `CONTEXT.md` | Domain glossary |
| `AGENTS.md` | Guide for agents and contributors |
| `kit/`, `tools/` | Ticket workflow and agent kit ([aj-workflow](https://github.com/ajaparicio36/aj-workflow)) |

## Contributing

Work is tracked as GitHub issues in this repo. Branches are `<type>/VB-<n>-<slug>`, and pull requests are titled `VB-<n>: ...`. Run the checks under "Develop and test" before you open one.

With Claude Code, run `node kit/install.mjs` once after cloning, then start a session at the repo root and use `/ticket new` and `/dev`. [AGENTS.md](AGENTS.md) has the full rules.

## License

MIT, see [LICENSE](LICENSE).

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft. The repo contains no Minecraft code or textures.
