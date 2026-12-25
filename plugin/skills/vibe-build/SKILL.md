---
name: vibe-build
description: Use when the user asks to build, design or remix a Minecraft structure or schematic. Drafts the build with the Vibe Builder tools, has a critic grade the renders until it passes, and writes a .schem file you can paste in game.
---

# Vibe build

Build a Minecraft structure from a short brief with the Vibe Builder tools. A fresh critic grades each round. You fix what it finds, then finalize.

The tools are named `mcp__plugin_vibe-builder_vibe-builder__<tool>`. This file uses the short names. If those tools are missing, stop and tell the user to install Node 22 or newer and check `/mcp`.

## Facts you must not get wrong

- Coordinates are draft-local. The origin is the minimum corner. +x is east, +y is up, +z is south. A draft is at most 256 wide (x), 192 high (y) and 256 long (z).
- Never write a block state from memory. Look it up with `search_blocks`, then confirm its properties with `block_info`.
- A stair `facing` points up-slope. Use `roof` for roofs and `place` for doors, windows, stairs and lights. They set facing and halves for you.
- Windows are full glass blocks by default. Pass `"glass": "pane"` in the window's `params` only when the brief asks for panes.
- Every building needs a clear entrance at ground level: a door or doorway, with steps or a path when it sits above the ground. A build longer than 12 blocks on a side gets at least two. Lint walks the build like a player: steps up are 1 block at most, and an opening must be 2 high. Fix `no_entrance`, `unreachable_room`, `blocked_door`, `no_way_up` and `broken_deck` where it reports them.
- Name blocks by role with `@wall`, `@trim`, `@roof`, `@floor`, `@accent`, `@glass`, `@light`. Roles come from the palette you give `new_draft`. To retheme later, `replace` one role's block.

## Build loop

1. **Brief.** Restate footprint, height, building type and style in one paragraph. If the user gave no size, pick one and say so.
2. **Plan.** Pick 3 to 6 blocks and give each a role. Look up each block (see the facts above).
3. **Massing.** `new_draft` with the palette and the `type` that fits the brief best (house, hall, castle, tower, bridge, decoration). Use `other` only when none fits. The reply lists what the critic will check for that type: plan for it from the start. Place the volume only: floor, walls, roof shape. Use `fill`, `shape` and `roof`, not single blocks. Send many ops in one `apply_ops` call. Each op is all-or-nothing, and a failed op does not stop the rest.
4. **Check.** Between rounds use `stats`, `slice` and `lint`. Use `diff` to see what changed since a `checkpoint`. Call `render` only through a review round, because renders are costly. Call `checkpoint` before a risky edit and `revert` to undo it.
5. **Review.** Fix every lint error first, because each submit spends a round. Call `submit_for_review` with the user's own words as `brief`. It returns the round number, the lint summary, the absolute PNG paths (two isometrics, four walls, the top and one cutaway per storey), a door list, a rubric and one image so you can see the build. Ignore the rubric: do not grade the build yourself.
6. **Critic.** Launch the `vibe-builder:critic` subagent. Give it only the brief, all the absolute PNG paths, the door list, the checklist and the lint summary from the tool result. Do not pass the build conversation or your own opinion of the build. Its verdict decides pass or fail, not you. If the critic cannot be launched, stop and tell the user. Never grade the build yourself.
7. **Fix.** On `verdict: fail`, apply the numbered fix list in order. Fix Massing before anything else. Then add detail: entrances, windows, doors, trim, pillars, insets, lighting. Go back to step 4.
8. **Finalize.** On `verdict: pass`, call `finalize` at once with a short lowercase name. Make no edit in between: any edit, `revert` included, needs a new review. It writes `schematics/<name>.schem` and a materials list. It fails if there is a lint error or if you edited after your last review.
9. **Export.** Offer `export_to_minecraft` for the finalized name. If it returns a list of game instances, ask the user which one, then call it again with that `instance`.

Stop after 6 review rounds. The server refuses a 7th. After round 6, do not submit again: fix lint errors only, check with `lint`, then `finalize` and tell the user which criteria still fail.

## Big builds in parts

A new draft bigger than 64 x 48 x 64 is built in parts. The server refuses the full review until every part with blocks has passed its own.

1. **Plan.** Decide the whole massing first: footprint, heights, where the entrances and stairs go. Make one draft at the full size, then call `plan_parts`. The default is an even grid of at most 64 x 48 x 64 each. Give your own parts when the building has natural ones, such as wings or towers, so that joins fall at corners and not in the middle of a facade.
2. **Build one part.** Follow the plan order, ground level first. Carry walls, floors and roofs right up to the edge of the part, at the same height and with the same blocks as the neighbour that is already there.
3. **Review it.** Call `submit_for_review` with the part's name as `part`. Launch the critic as in step 6 of the build loop and tell it this is a section review. Give it the join list as well.
4. **Record it.** Call `record_verdict` with the critic's answer, word for word. On `fail`, fix the list and submit the part again. A part gets at most 4 reviews. After that, move on and tell the user what still fails there.
5. **Next part.** Go back to 2 until every part has passed.
6. **The whole.** Call `submit_for_review` without `part`. It also compares the parts where they meet and renders the worst joins close up. Give the critic the join list and all the paths. Then fix, review again and finalize as usual.

Use `render` or `submit_for_review` with a `region` to look at any other box closely. All coordinates, on images and in lists, are draft coordinates.

## Remix

To change an existing schematic, call `list_schematics`, then `load_schematic` with a name from that list and the `type` of the build. It returns a new draft id with its review rounds at 0. Do the same to change a build you already finalized or one that hit the round cap. Apply the user's change, then follow the loop from step 4. A loaded schematic needs no part plan, whatever its size. Use `replace` for palette swaps and `transform` to move or mirror parts.

## Report

End with the file path, the materials list and the number of rounds used. Name any criterion that still fails.
