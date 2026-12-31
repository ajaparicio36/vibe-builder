# Vibe Builder

Vibe Builder turns a sentence into a Minecraft build: a Claude plugin designs it and writes a `.schem` file, and a Fabric mod shows it in game and helps you build it. This glossary is shared by every repo in the workspace; agents read it before exploring code and use its words.

Add a term when a conversation settles what a word means. Keep each entry to the definition and the synonyms to avoid. Group terms by area.

## Builds and drafts

**Brief**:
The user's sentence describing what to build, for example "a cozy spruce cabin, 15 by 11". The critic judges the build against it.
_Avoid_: Prompt, request

**Draft**:
The editable 3D grid of blocks the plugin works on, at most 256 x 192 x 256 (x, y, z). A draft lives only until it is finalized or discarded.
_Avoid_: Project, scene

**Schematic**:
A finished build saved as a Sponge `.schem` v3 file. The plugin writes it; the mod reads it.
_Avoid_: Blueprint, structure file

**Draft coordinates**:
Positions inside a draft or schematic: the origin is the minimum corner, +x is east, +y is up, +z is south. The mod calls the same thing schematic-local.
_Avoid_: World coordinates (those are where a placed build sits in a world)

**Op**:
One edit to a draft, such as `set_blocks`, `fill`, `replace`, `shape`, `roof`, `place` or `transform`. Several ops can run in one `apply_ops` call.
_Avoid_: Command, action

**Palette role**:
The job a block does in a build: wall, trim, roof, floor, accent, glass or light. A plan picks 3 to 6 blocks and gives each a role.
_Avoid_: Material (that is the counted list)

**Checkpoint**:
A saved copy of a draft that `revert` can return to.
_Avoid_: Snapshot, undo point

**Remix**:
Loading an existing schematic into a new draft to change it. Review rounds start again from 0.
_Avoid_: Edit-in-place

## Review

**Review round**:
One cycle of submit, render and critique. A draft gets at most 6 rounds.
_Avoid_: Iteration, pass

**Section review**:
A review of one box of a big draft (`submit_for_review` with a `region`), in draft coordinates. It does not count as a review round and does not unlock finalize. A draft gets at most 30.
_Avoid_: Partial review, chunk

**Part**:
One box of a big draft that is built and reviewed on its own, 64 x 48 x 64 by default. All parts with blocks must pass before the full review.
_Avoid_: Chunk, section, tile

**Join**:
The face where two parts meet. The full review checks that walls, floors and roofs carry on across it.
_Avoid_: Seam, border

**Render**:
A PNG image of a draft. A review makes two isometric views, one of each wall, a top view and a cutaway of each storey.
_Avoid_: Screenshot, preview

**Build type**:
What a draft is: house, hall, castle, tower, bridge, decoration or other. It picks the lint rules and the checklist the critic uses.
_Avoid_: Category, preset

**Lint**:
Automatic checks on a draft. Rules are `gravity`, `unsupported`, `half_block`, `soil`, `loose_fluid`, `detached`, `no_entrance` and `blocked_door`, plus the ones for a build type: `no_interior`, `unreachable_room`, `dark_storey`, `no_way_up` and `broken_deck`. Errors block finalize.
_Avoid_: Validation

**Critic**:
A fresh subagent that sees only the brief, the render paths and the lint summary, and answers `pass` or `fail` with a numbered fix list. It never sees how the build was made.
_Avoid_: Reviewer, self-critique

**Rubric**:
The seven criteria the critic judges: Massing, Roof, Facade, Depth, Palette, Usable, Clean.
_Avoid_: Checklist

**Finalize**:
Writing the schematic and its materials list from a draft that passed review. It fails on lint errors or on any edit after the last review.
_Avoid_: Save, publish

## Files and export

**Materials list**:
The count of each block a schematic needs, written next to it as `<name>.materials.md`.
_Avoid_: Bill of materials, shopping list

**Game folder**:
A Minecraft instance's data folder, the one that holds `mods/` and `saves/`. Schematics live in its `schematics/` folder.
_Avoid_: Install folder, profile

**Instance**:
One game folder the plugin can export to. The mod registers each in `~/.vibe-builder/instances.json`; `VIBE_MC_DIR` or an OS default can also supply one.
_Avoid_: Profile, launcher entry

**Export**:
Copying a finished schematic into `<game folder>/schematics/vibe/`.
_Avoid_: Deploy, install

**Library**:
The mod's screen for the `.schem` files under the game folder's `schematics/` folder, opened with `J`: a list, and the selected one in 3D.
_Avoid_: Browser, gallery

**Front**:
The south side of a schematic (+z), before it is turned. The `front` render shows it, and the arrow on the grid under a build points out of it.
_Avoid_: Entrance, face

## Mod

**Hologram**:
The overlay that shows a loaded schematic in the world. While placing it is a box outline, plus its blocks once you stand still for a second; once locked it marks only the blocks still missing or wrong.
_Avoid_: Ghost, preview

**Placing**:
The hologram mode where you can still move, rotate and mirror it. It follows the crosshair until the first nudge, rotation, mirror or lock.
_Avoid_: Preview mode

**Lock**:
Fixing the hologram's position so the mod can compare it with the world. Unlocking returns to placing.
_Avoid_: Confirm, anchor

**Alignment**:
The block a hologram is held by while placing: its corner, its middle, or the middle of its front. That block goes where you aim, and turning goes around it.
_Avoid_: Anchor, pivot, origin (that is the minimum corner)

**Panel**:
The box at the top left of the screen that shows the hologram's progress, the visible layers and the keys that work right now. It hides with F1, F3 and menus.
_Avoid_: HUD, overlay

**Cancel**:
Dropping a hologram that is still being placed. The last locked one comes back.
_Avoid_: Clear

**Clear**:
Removing a locked hologram and forgetting where it was. Hiding only stops drawing it.
_Avoid_: Delete (that is the file)

**Pin**:
A material chosen in the materials screen to stay on the panel, with how many are left and carried. At most 5.
_Avoid_: Favourite, bookmark

**Diff status**:
The result of comparing one schematic block with the world: `CORRECT`, `MISSING`, `WRONG` or `IGNORED` (air in the schematic).
_Avoid_: Mismatch

**Layer mode**:
Showing a single height layer of the hologram, stepped with Page Up and Page Down.
_Avoid_: Slice (that is a draft query in the plugin)

**Shave**:
Hiding the top layers of a locked hologram one at a time, with Left Alt and the scroll wheel, so everything up to one height still shows. Layer mode shows a single layer instead.
_Avoid_: Crop, trim

**Materials screen**:
The chest-style screen, opened with `B` while locked, that lists the blocks still to place and how many you carry.
_Avoid_: Inventory, shopping list

**Paste**:
Placing every block of the locked hologram at once. It works only in creative mode on a world running in your game.
_Avoid_: Build (the manual way), import

**Paste undo**:
`/vibe undo`, one level, restoring the blocks the last paste replaced. It is lost when you leave the world.
_Avoid_: Rollback
