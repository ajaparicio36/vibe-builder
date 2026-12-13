# 6. Hub and code in one repo

Status: Accepted (2026-12-13)

## Context
ADR 0001 puts the hub in its own repo beside the code repos. Vibe Builder is one open-source monorepo (TypeScript plugin and Fabric mod), so a second repo for tickets and notes would split contributors between two places for no gain.

## Decision
`ajaparicio36/vibe-builder` is both the hub and the code repo. Tickets, ADRs, notes and the agent kit live at its root next to `ts/`, `plugin/` and `mod/`. The workspace is the repo itself: `kit/install.mjs` defaults its workspace to the repo and skips linking `AGENTS.md`/`CLAUDE.md` onto themselves. No Jira.

## Consequences
- Start agent sessions at the repo root.
- `.claude/skills/` holds junctions made by `node kit/install.mjs`, so it is git-ignored; run the installer after cloning.
- Without Jira there is no branch cutting on claim and no PR-driven status, so `.github/workflows/ticket-status.yml` is removed (it would fail every PR). Re-add it from `kit/github/` if Jira is ever set up.
- Every commit, issue and note is public: no secrets or personal data, ever (the pre-commit hook checks for tokens).
