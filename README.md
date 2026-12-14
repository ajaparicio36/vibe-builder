# Vibe Builder

Turn a sentence like "a cozy spruce cabin with a stone chimney, 15 by 11" into a Minecraft build.

- **Claude plugin (MCP server, TypeScript):** an agent in Claude Code drafts the build, renders it, has a fresh critic subagent review the renders, and revises until the critic passes it, then writes a Sponge `.schem` v3 file and can export it straight into your Minecraft folder.
- **Fabric mod (Minecraft Java 26.4):** loads any `.schem`, places it as a hologram, marks wrong blocks red, tracks what is left in a materials screen, and pastes instantly in creative. No AI, no API key, no network calls.

Status: usable from source. No release yet, so you build the mod yourself.

## Quick start

1. In Claude Code, run `/plugin marketplace add ajaparicio36/vibe-builder`, then `/plugin install vibe-builder@vibe-builder`.
2. Run `/vibe-builder:vibe-build <your brief>`, then ask Claude to export it.
3. Build the mod (`cd mod && ./gradlew build`), put the jar and Fabric API in `mods/`, and press `K` in game.

Full steps, keys and troubleshooting: [docs/setup.md](docs/setup.md).

## Repo layout

| Path | What |
|---|---|
| `ts/`, `plugin/` | MCP server and Claude plugin |
| `mod/` | Fabric mod ([README](mod/README.md)) |
| `docs/setup.md` | Install and usage |
| `docs/adr/` | Decisions |
| `notes/` | Traps, patterns, runbooks |
| `CONTEXT.md` | Domain glossary |
| `AGENTS.md` | Guide for agents and contributors |
| `kit/`, `tools/` | Ticket workflow and agent kit ([aj-workflow](https://github.com/ajaparicio36/aj-workflow)) |

## Contributing

Work is tracked as GitHub issues in this repo. Branches are `<type>/VB-<n>-<slug>`. With Claude Code, run `node kit/install.mjs` once after cloning, then start a session at the repo root and use `/ticket new` and `/dev`.

## License

MIT, see [LICENSE](LICENSE).
