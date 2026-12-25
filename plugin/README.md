# Vibe Builder plugin

Turns a sentence into a Minecraft build. Claude drafts the structure with the Vibe Builder tools, renders it, has a critic grade the renders, fixes what the critic finds, and writes a Sponge `.schem` v3 file.

The plugin bundles an MCP server, the `vibe-build` skill and a `critic` subagent.

## Install

In Claude Code:

```
/plugin marketplace add ajaparicio36/vibe-builder
/plugin install vibe-builder@vibe-builder
```

Requires Node 22 or newer on your PATH. The server starts automatically with the plugin.

To update later, run `/plugin marketplace update vibe-builder`, then `/plugin update vibe-builder@vibe-builder`, and restart Claude Code. Plugins from this marketplace do not update on their own.

## Use

```
/vibe-builder:vibe-build a cozy spruce cabin, 9 by 9
```

To change an existing schematic, ask for a remix and name it, for example: `/vibe-builder:vibe-build remix small-cabin with a dark oak palette`.

Claude builds in rounds. After each round the critic grades renders of the outside, all four walls, the top and the inside of each storey, plus a lint report. A build gets at most 6 full review rounds.

A draft can be up to 256 wide, 192 high and 256 long. A new build bigger than 64 x 48 x 64 is split into parts. Each part must pass its own review, then the joins and the whole build are checked before Claude finalizes. Big builds take many more rounds, so they use a lot more of your Claude usage.

Windows use full glass blocks unless your brief asks for glass panes. Every build gets a clear entrance at ground level.

## Where files land

Paths are relative to the folder where you run Claude Code.

| Path | What |
|---|---|
| `schematics/<name>.schem` | The finished schematic |
| `schematics/<name>.materials.md` | Block counts for survival building |
| `.vibe/drafts/` | Work in progress |
| `.vibe/reviews/` | Review renders (PNG) |

Add `.vibe/` to your `.gitignore`.

## Get it into the game

Ask Claude to export it. It copies the schematic into `schematics/vibe/` inside your Minecraft folder. If you have several game instances, it asks which one.

Then load it with the Vibe Builder Fabric mod (Minecraft Java 26.4). The mod shows the build as a hologram with see-through copies of the missing blocks, marks wrong blocks red, tracks the materials you still need, and pastes instantly in creative. The `.schem` also opens in other tools that read Sponge v3.

## Privacy

The server makes no network calls and needs no API key. It reads and writes only the working folder and, on export, your Minecraft folder.

## More

See the [repo README](https://github.com/ajaparicio36/vibe-builder#readme).
