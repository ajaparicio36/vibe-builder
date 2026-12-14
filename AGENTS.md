# Vibe Builder

One repo holds both the code (TypeScript MCP plugin, Fabric mod) and the hub (tickets, ADRs, notes, agent kit); see `docs/adr/0006-single-repo.md`. Start agent sessions at the repo root.

## Map

<!-- aj:map:start -->
| Folder | What | Stack |
|---|---|---|
| `ts/`, `plugin/` | MCP server, renderer, .schem io, Claude plugin (planned) | TypeScript, Node 22+, pnpm |
| `mod/` | Fabric mod for Minecraft Java 26.4 (planned) | Java 25, Gradle, Fabric Loom |
| `docs/`, `notes/`, `kit/`, `tools/` | Hub: ADRs, notes, agent kit, ticket-sync (`repo:kb`) | Node 24 TS scripts |
<!-- aj:map:end -->

Project names (owner, hub, repo keys, ticket key, Jira URL, agents, models) live in `workflow.config.json`. After editing it, re-run `node kit/install.mjs`.

## Tickets

No work starts without a **claimed** ticket. Tickets are GitHub issues in `ajaparicio36/vibe-builder`; use the `ticket` skill (`/ticket new | claim | status | mine | board | done`).

- Status lives in one `status:*` label: To Do -> In Progress (claimed) -> In Review (PR open) -> Done (merged). Automation (`tools/ticket-sync`) mirrors it to the project board (no Jira). Jira is read-only for status.
- Work on a `<type>/VB-<n>-<slug>` branch cut from `main`. Branch cutting on claim needs Jira, which this project does not use, so cut it yourself.
- Rules and reasons: `docs/workflow.md`, decisions in `docs/adr/`.

## Coding a ticket

Start with `/dev` (`/dev <n>`, `/dev <notes>`, or bare `/dev` to pick): it runs the whole session below and asks you once, at the plan.

1. `/ticket claim <n>`, then `git fetch origin && git switch -c <branch> origin/main`.
2. Build it the way "How work runs" below says.
3. Verify with the repo's own typecheck, lint and tests, then QA the change on the real surface (below).
4. `/ship` (push + PR titled `VB-<n>: ...`). Merge only when asked.

## How work runs

<!-- aj:mode:start -->
Mode: **orchestrated** (from `workflow.config.json`). The lead plans and reviews; research, edits and adversarial review go to subagents with their own models, through the `orchestrator` skill. One-file changes take its quick path.

| Role | Job | claude |
|---|---|---|
| lead | the session you talk to: plans, writes spec and DAG, merges waves | `opus` |
| researcher | maps the code into `.orchestrator/research.md` | `haiku` |
| redteam | attacks the spec and plan before code is written | `fable` |
| rescue | root-causes a worker that failed its check twice | `fable` |
| worker | one task in its own worktree, verified and committed | `sonnet` |

The lead runs on whatever model you start the session with. The other roles are set in the role files `kit/install.mjs` writes (`.claude/agents/`).

Orchestrator preflight, once per code repo: a CodeGraph index (`codegraph init -i` in the repo root), and `.orchestrator/`, `.codegraph/`, `.claude/worktrees/` in `.gitignore`. Claude Code reads `worktree.baseRef` only from the folder the session started in; the installer writes it to `<workspace>/.claude/settings.json`, so start sessions at the workspace root.
<!-- aj:mode:end -->

## QA

Unit, integration, static and headless tests run without asking whenever they are part of the task. A finished feature is also checked on a real surface (a browser, an emulator, a device), not only by tests.

Interactive QA takes over a shared resource, so ask the user to confirm the browser, emulator or device is free first; another session or worktree may be using it. Then name the exact browser session or device before acting and keep to the app under test.

Report the flows exercised, the evidence (screenshot paths, logs, command output) and any failure. A QA failure is a bug in this ticket, not a follow-up.

## Notes

`notes/` holds lessons: traps, patterns, runbooks, session logs (`notes/README.md` has the types).
- **Before working an area**, search them: `node tools/notes/notes.ts find <words>`, or grep `summary:` lines under `notes/`. A matching trap is a known failure; read it before debugging.
- **After a fix whose cause was not obvious**, or a reusable approach, or a recurring procedure, write one with `notes.ts new <type> <slug> "<summary>"` and commit it with the ticket.
- **Never** put secrets or personal data in a note; the kb pre-commit hook and CI reject token-shaped strings.

## Domain

One glossary for the whole product: `CONTEXT.md`. Decisions: `docs/adr/`. Use the glossary's words in tickets, code and tests; if a needed term is missing, add it there.

## Code rules

- TypeScript: no `any`; use `unknown` plus type guards at boundaries (tool inputs and loaded files are untrusted).
- TypeScript: explicit return types, `const` over `let`, no unused declarations, `satisfies` for typed literals (ESLint enforces the first three).
- Prefer discriminated unions and utility or mapped types where they make a model safer; no advanced types where a plain one is exact.
- Block states are always validated against `spec/blocks-26.4.json`; never hard-code states the registry does not list.
- The mod has no AI, network or API-key code; it only reads `.schem` files.
- Coordinates are schematic-local: origin at the minimum corner, y up, `.schem` ordering.
- `plugin/server/` is generated: workers never commit it. The lead runs `pnpm plugin:build` once after the last wave and `pnpm plugin:check` at the gate.
