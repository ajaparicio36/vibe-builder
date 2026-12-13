# Vibe Builder

Turn a sentence like "a cozy spruce cabin with a stone chimney, 15 by 11" into a Minecraft build.

- **Claude plugin (MCP server, TypeScript):** an agent in Claude Code drafts the build, renders it, critiques its own renders and revises until it passes, then writes a Sponge `.schem` v3 file and can export it straight into your Minecraft folder.
- **Fabric mod (Minecraft Java 26.4):** loads any `.schem`, places it as a hologram, marks wrong blocks red, tracks what is left in a materials screen, and pastes instantly in creative. No AI, no API key, no network calls.

Status: early development. Nothing is released yet.

## Repo layout

| Path | What |
|---|---|
| `ts/`, `plugin/` | MCP server and Claude plugin (planned) |
| `mod/` | Fabric mod (planned) |
| `docs/adr/` | Decisions |
| `notes/` | Traps, patterns, runbooks |
| `CONTEXT.md` | Domain glossary |
| `AGENTS.md` | Guide for agents and contributors |
| `kit/`, `tools/` | Ticket workflow and agent kit ([aj-workflow](https://github.com/ajaparicio36/aj-workflow)) |

## Contributing

Work is tracked as GitHub issues in this repo. Branches are `<type>/VB-<n>-<slug>`. With Claude Code, run `node kit/install.mjs` once after cloning, then start a session at the repo root and use `/ticket new` and `/dev`.

## License

MIT, see [LICENSE](LICENSE).
