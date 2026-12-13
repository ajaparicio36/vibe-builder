# Domain Docs

How the engineering skills should consume the ajaparicio36 domain documentation when exploring code in this repo.

Layout: **one shared context**. Code and hub share one repo, so there is one glossary and one ADR log at the root.

## Before exploring, read these

- **`CONTEXT.md`**: the domain glossary.
- **`docs/adr/`**: read ADRs that touch the area you're about to work in. Decisions about only the mod or only the TypeScript side name it in the title.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved, always at the repo root.

If you are rebuilding an older system, its code shows how the business works today. When a term comes from there, record it in `CONTEXT.md` with the old name noted, so the new code keeps the language the business already uses.

## File structure

```
vibe-builder/
├── CONTEXT.md          ← one glossary for the product
├── docs/adr/
├── ts/, plugin/        ← TypeScript side
└── mod/                ← Fabric mod
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0005 (status labels), but worth reopening because…_
