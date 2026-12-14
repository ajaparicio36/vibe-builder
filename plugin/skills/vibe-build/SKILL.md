---
name: vibe-build
description: Use when the user asks to build, design or remix a Minecraft structure or schematic. Drafts the build with the Vibe Builder tools, has a critic grade the renders until it passes, and writes a .schem file you can paste in game.
---

# Vibe build

Build a Minecraft structure from a short brief with the Vibe Builder tools. A fresh critic grades each round. You fix what it finds, then finalize.

The tools are named `mcp__plugin_vibe-builder_vibe-builder__<tool>`. This file uses the short names.

## Facts you must not get wrong

- Coordinates are draft-local. The origin is the minimum corner. +x is east, +y is up, +z is south. A draft is at most 64 x 64 x 64.
- Never write a block state from memory. Look it up with `search_blocks`, then confirm its properties with `block_info`.
- A stair `facing` points up-slope. Use `roof` for roofs and `place` for doors, windows, stairs and lights. They set facing and halves for you.
- Name blocks by role with `@wall`, `@trim`, `@roof`, `@floor`, `@accent`, `@glass`, `@light`. Roles come from the palette you give `new_draft`. To retheme later, `replace` one role's block.

## Build loop

1. **Brief.** Restate footprint, height, building type and style in one paragraph. If the user gave no size, pick one and say so.
2. **Plan.** Pick 3 to 6 blocks and give each a role. Look up each block (see the facts above).
3. **Massing.** `new_draft` with the palette. Place the volume only: floor, walls, roof shape. Use `fill`, `shape` and `roof`, not single blocks. Send many ops in one `apply_ops` call. Each op is all-or-nothing, and a failed op does not stop the rest.
4. **Check.** Between rounds use `stats`, `slice` and `lint`. Use `diff` to see what changed since a `checkpoint`. Call `render` only through a review round, because renders are costly. Call `checkpoint` before a risky edit and `revert` to undo it.
5. **Review.** Fix every lint error first. Call `submit_for_review` with the brief text. It returns the round number, the lint summary and four absolute PNG paths.
6. **Critic.** Launch the `vibe-builder:critic` subagent. Give it only the brief, the four absolute PNG paths and the lint summary from the tool result. Do not pass the build conversation or your own opinion of the build. Its verdict decides pass or fail, not you.
7. **Fix.** On `verdict: fail`, apply the numbered fix list in order. Fix Massing before anything else. Then add detail: windows, doors, trim, pillars, insets, lighting. Go back to step 4.
8. **Finalize.** On `verdict: pass`, call `finalize` with a short lowercase name. It writes `schematics/<name>.schem` and a materials list. It fails if there is a lint error or if you edited after your last review.
9. **Export.** Offer `export_to_minecraft` for the finalized name. If it returns a list of game instances, ask the user which one, then call it again with that `instance`.

Stop after 6 review rounds. The server refuses a 7th. On round 6, finalize the best state and tell the user which criteria still fail.

## Remix

To change an existing schematic, call `list_schematics`, then `load_schematic` with a name from that list. It returns a draft id. Apply the user's change, then follow the loop from step 4. Use `replace` for palette swaps and `transform` to move or mirror parts.

## Report

End with the file path, the materials list and the number of rounds used. Name any criterion that still fails.
