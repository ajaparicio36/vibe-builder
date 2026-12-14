# Evals

Ten fixed briefs (`prompts.json`) and a runner that builds each one with headless Claude Code and the plugin from this repo.

**Warning: every real run spends your Claude usage.** One prompt can use up to 40 turns and USD 3. `--all` runs ten of them.

```
node evals/run.mjs --only cottage            # one prompt
node evals/run.mjs --all                     # all ten, one after another
node evals/run.mjs --only cottage --dry-run  # print the claude argv, spawn nothing
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--only <id>` / `--all` | required | which prompts to run |
| `--max-turns` | 40 | passed to `claude --max-turns` |
| `--budget-usd` | 3 | passed to `claude --max-budget-usd` |
| `--timeout-min` | 20 | the runner kills the process tree after this |
| `--dry-run` | off | print one argv JSON array per prompt and exit |

Needs `claude` on PATH. Each run uses a fresh temp project folder as cwd, with `CLAUDE_PROJECT_DIR` and `VIBE_WORKDIR` pointing at it. The `remix` prompt gets `spec/fixtures/small-cabin.schem` copied into its `schematics/`.

## What a run does

- Prompt: `/vibe-builder:vibe-build <brief>`. Every brief ends with "Do not export."
- Permissions: `dontAsk` mode with an allow list of every Vibe Builder tool except `export_to_minecraft`, plus `Read` and `Agent`. Anything else is denied.
- Isolation: `--setting-sources project,local` drops your user settings, plugins, hooks and MCP servers. Managed settings still load. `~/.claude/CLAUDE.md` may still load; check `result.json` to see what the run had.
- Init gate: the whole run aborts if the `init` event reports plugin or MCP errors, the vibe-builder MCP server is not connected, or the plugin was not loaded from `plugin/` of this repo.

## Output

`evals/out/<YYYYMMDD-HHmmss>/<id>/` (git-ignored) holds `stream.jsonl` (raw events), `result.json` (the summary row, init plugins, servers and tools), `reviews/*.png` and `schematics/`. They are kept on timeout and error too.

The summary table has these columns:

| Column | Meaning |
| --- | --- |
| id | prompt id |
| status | `ok`, `INVALID`, `timeout` or `error` |
| rounds | highest `-r<n>-` in the review PNG names |
| critics | critic subagent launches (the "critic runs" count) |
| finalized | a successful `finalize` call, or a new `.schem` in `schematics/` |
| denials | permission denials in the final result |
| cost | `total_cost_usd` |
| seconds | wall time |

`INVALID` means a permission was denied or the critic ran fewer times than there were review rounds. `error` includes "work dir did not resolve to the project".

## Keeping the plugin bundle fresh

`plugin/server/` is generated. `pnpm plugin:build` rebuilds it, `pnpm plugin:check` fails when it is stale.
