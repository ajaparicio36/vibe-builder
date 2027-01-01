# Setup and usage

Vibe Builder has two parts. The Claude plugin designs a build and writes a `.schem` file. The Fabric mod shows that file in your game and helps you build it. You can use either part alone.

No release exists yet. Both parts run from source today.

## Requirements

| Part | You need |
|---|---|
| Plugin | Claude Code, and Node 22 or newer on your `PATH` |
| Mod | Minecraft Java 26.4, Fabric Loader 0.20.1 or newer, Fabric API 0.169.3+26.4, Java 25 |
| Building the mod | A JDK 25 or newer |

## Install the Claude plugin

In Claude Code, run:

```
/plugin marketplace add ajaparicio36/vibe-builder
/plugin install vibe-builder@vibe-builder
```

Restart Claude Code. The plugin starts its own MCP server with Node. It needs no API key and makes no network calls.

Run Claude Code in the folder where you want the files to go. See "Where files go" below.

Plugins from this marketplace do not update on their own. To get a newer version, run `/plugin marketplace update vibe-builder`, then `/plugin update vibe-builder@vibe-builder`, and restart Claude Code.

## Build something

Run the skill with a brief:

```
/vibe-builder:vibe-build a cozy spruce cabin with a stone chimney, 15 by 11
```

What happens:

1. Claude picks 3 to 6 blocks and gives each a role (wall, trim, roof, floor, accent, glass, light).
2. Claude creates a draft and builds the shape with fills, shapes and roofs. It checks the result with stats, slices and lint.
3. Claude submits the draft for review. The server renders PNGs of the build: two isometric views, all four walls, the top, and one cutaway per storey with its doors marked. It also returns a lint summary.
4. A fresh critic subagent sees only your brief, the PNG paths and the lint summary. It does not see how the build was made. It answers `pass` or `fail` with a numbered fix list.
5. On `fail`, Claude applies the fixes and submits again. A draft gets at most 6 review rounds.
6. On `pass`, Claude finalizes. This writes the `.schem` file and a materials list. Finalize fails if the lint report has errors or if you edited after the last review.

Windows use full glass blocks unless your brief asks for glass panes. Every build gets a clear entrance at ground level, and builds longer than 12 blocks on a side get at least two.

Claude picks a type for each build, and the type sets the rules:

| Type | Checked by code | Judged by the critic |
|---|---|---|
| House, hall, castle | You can walk in from outside and reach every big room, no door is blocked, each storey is lit | Clear entrance, windows, rooms or battlements that fit the type |
| Tower | The same, and there is a way up | Taller than wide, a distinct top |
| Bridge | You can walk the deck from end to end | Railings, visible supports, smooth ends |
| Decoration | General checks only | Recognisable from several sides |

A dark storey or a balcony with no door is only a warning. The other problems must be fixed before Claude can finalize.

To change an old build, ask Claude to list your schematics and load one. This starts a new draft from that file with the review rounds reset.

A draft is at most 256 wide, 192 high and 256 long. A new build bigger than 64 x 48 x 64 is made in parts:

1. Claude plans the whole shape and splits it, into an even grid or along its wings and towers.
2. It builds one part at a time. The critic has to pass each part before the whole build can be reviewed.
3. The parts are compared where they meet: walls, floors or roofs that stop, shift or change material at a join are listed and shown close up.
4. The critic reviews the whole build, then Claude finalizes.

A part that fails 4 reviews no longer holds up the rest, and Claude tells you what is still wrong with it.

### Where files go

Paths are relative to the folder where Claude Code runs.

| Path | What |
|---|---|
| `schematics/<name>.schem` | The finished build |
| `schematics/<name>.materials.md` | Block counts for the finished build |
| `.vibe/drafts/` | Work in progress |
| `.vibe/reviews/` | The review PNGs |

Add `.vibe/` to your `.gitignore`.

## Export to Minecraft

Ask Claude to export the build. It copies the file to `<game folder>/schematics/vibe/<name>.schem`. The game folder must already exist. Export never creates it.

Claude finds the game folder in this order:

1. `~/.vibe-builder/instances.json`. The mod writes this file each time the game starts. Each entry is one game folder.
2. The `VIBE_MC_DIR` environment variable. It must be an absolute path to an existing folder.
3. The default folder for your system:

| System | Default folder |
|---|---|
| Windows | `%APPDATA%\.minecraft` |
| macOS | `~/Library/Application Support/minecraft` |
| Linux | `~/.minecraft` |
| WSL | `/mnt/c/Users/<you>/AppData/Roaming/.minecraft` |

If you use several game folders (Prism, MultiMC, profiles), start each one once with the mod installed. Claude then lists them, and you pick one by its id or path.

On WSL, set `VIBE_MC_DIR` to a Windows path such as `C:\Users\<you>\AppData\Roaming\.minecraft`. It is mapped to `/mnt/c/...`. The server also reads the `instances.json` in your Windows profile.

Export warns you in two cases:

- The game is older than the one the file was built for. The mod will refuse the file. Update Minecraft to 26.4.
- The game folder has no `mods/` folder. Check that you picked the right instance.

You can also copy the `.schem` into `<game folder>/schematics/` by hand.

## Install the mod

No jar is published yet. Build it:

```
cd mod
./gradlew build
```

On Windows PowerShell use `.\gradlew build`.

You need a JDK 25 or newer, and Gradle must run on it. If the build fails with "Dependency requires at least JVM runtime version 25", Gradle found an older Java. Set `JAVA_HOME` to your JDK 25 or newer, run `./gradlew --stop`, and build again. To make it stick on Windows:

```powershell
[Environment]::SetEnvironmentVariable('JAVA_HOME', 'C:\Program Files\Java\jdk-25', 'User')
```

Use your JDK's real folder, then open a new terminal.

The jar is `mod/build/libs/vibe-builder-0.1.0.jar`. Ignore the `-sources` jar.

Copy the jar into your game's `mods/` folder, together with Fabric API. Start the game with a Fabric 26.4 profile.

## Use the mod

The mod only reads `.schem` files. It has no AI and no network code.

### Open a schematic

Press `J` in game, or run `/vibe library`. The library lists every `.schem` under `<game folder>/schematics/`, newest first. Click one to see it in 3D:

- Drag to turn it, right-drag to move it, scroll to zoom. A double click on the picture starts over.
- The slider shows the build up to a layer, to look inside.
- The grid shows the size, and the arrow points out of the front (the south side).
- Below it are the size, the block count and the most used materials.
- Very big builds show as a simplified view: one block stands for 2 x 2 x 2 or more.

Type to search, and use the button next to the search box to sort. "new" marks files added since you last opened the library. **Rename** keeps the file's saved position. **Delete** removes the file for good, after asking.

Press **Place**, `Enter`, or double click the file to place it. The hologram starts in placing mode and follows your crosshair.

When a new file lands in `schematics/vibe/` while you are in a world, a toast appears. Press `Y` to use it.

### Keys

All keys are in the "Vibe Builder" group in Controls, so you can rebind them. They work only while no screen is open. A panel at the top left lists the ones you can use right now. It hides with `F1` and `F3`.

| Key | Action |
|---|---|
| `J` | Open the schematic library |
| `Y` | Use the newest new schematic |
| `Arrow keys` | Nudge the hologram forward, back, left, right (relative to where you face) |
| `Left Alt` (hold) + arrow keys | Nudge by 10 blocks |
| `Home` / `End`, or `Left Alt` (hold) + scroll | While placing: nudge up / down |
| `U` | While placing: change what you hold the hologram by: its corner, its middle, or the middle of its front |
| `Backspace` | While placing: stop the hologram where it is, or make it follow your crosshair again |
| `Z` | Rotate 90 degrees clockwise |
| `M` | Cycle the mirror: none, left-right, front-back |
| `Enter` | Lock or unlock the hologram |
| `Left Alt` (hold) + scroll | On a locked hologram: scroll down to shave off the top layer, up to bring it back. The hotbar does not move |
| `Page Up` / `Page Down` | Show one layer higher / lower. Going down past layer 0 shows all layers |
| `Delete` | While placing: cancel, and bring back your last locked hologram. When locked: hold for 1 second to clear it |
| `H` | Hide or show the hologram |
| `N` | Shrink the panel to one line, or expand it |
| `` ` `` (hold) + scroll | Make the hologram's blocks more or less see-through, from 10% to 100% |
| `F7` | Turn auto-switch on or off: the block that belongs where you are about to place goes into your hand |
| `F8` | On a locked hologram: show only the blocks like the one you hold, or all blocks again |
| `V` (hold) | Show the name of the block that belongs at the spot you look at |
| `B` | Open or close the materials screen |

Moving, rotating and mirroring work only before you lock. The hologram follows your crosshair, up to 96 blocks away, until you nudge it, press `Backspace` or lock it. `Z` turns it around the block you hold it by. Your choice with `U` is remembered.

A grid lies under the hologram while you place it, and an arrow points out of its front. The panel says which way the front faces.

While placing you see a white box. Stand still for 1 second and the blocks show too. They hide again when you or the hologram moves.

### Lock and build

Lock the hologram with `Enter`. The mod then compares the world with the schematic. Missing blocks show as see-through copies of the block that belongs there, for the 4096 nearest to you, and the rest show as cyan outlines until you get closer. Blocks with no normal model, such as water or invisible blocks, also show as outlines. Blocks that are wrong show in red. Correct blocks are not drawn. Hold `V` to see which block belongs where you look.

To build from the ground up, hold `Left Alt` and scroll down until only the first layer is left. When you place the last block of a layer, the next one shows by itself. `/vibe paste` still pastes the whole build.

The panel names the hologram block you look at, if it is not placed yet. When the wrong block is there, it says what it should be.

With auto-switch on (`F7`), aiming at a spot within reach selects the right block on your hotbar. If it is only in your inventory, the mod swaps it with an empty hotbar slot, or with the block you have not held for the longest time. Tools and food stay where they are, so keep at least one slot free or with a block in it. You still place every block yourself. Each spot switches once, so you can pick another slot by hand, and it never switches while you mine or eat. Some servers do not allow mods that move items for you, so check the rules first.

With `F8` on, only the spots for the block in your hand show, in the layers that are visible. Everything shows while you hold a tool or a block this build does not use. When your stack runs out, the last block stays shown. The panel says which block you see, and when there is none left to place in the visible layers.

The mod remembers each locked schematic's position, rotation, mirror, layers and pins, per world or server. The one you used last comes back when you log in again. A hologram you never locked is not saved.

### Materials screen

Press `B` while locked. The screen looks like a chest. Each slot is a block type that is still missing, with the count it needs. A green slot means you carry enough. An orange slot means you carry some. Hover a slot to see needed, placed, carried and still missing. Scroll for more rows. Blocks you cannot gather in survival are listed under the grid.

Click a slot to pin that material to the panel, up to 5. Click again to unpin it. In a world running in your game, **Paste all** and **Undo paste** do the same as the commands below, after asking you first.

When the last block is in place, a "Build complete" toast appears.

### Creative paste

| Command | What it does |
|---|---|
| `/vibe library` | Open the library |
| `/vibe paste` | Place every block of the locked hologram at once |
| `/vibe undo` | Undo the last paste |
| `/vibe clear` | Remove the hologram and forget its placement |

Paste works only when all of this is true:

- You lock the hologram first.
- You are in creative mode and have command permission. On a single-player world, turn on cheats. On a LAN world, use Open to LAN with Allow Commands.
- The world runs in your game: single-player, or a LAN world you host. A dedicated server is not supported. Use WorldEdit with the file from `schematics/vibe/` there.
- The build is at most 512 blocks on each side, and its file is at most 100 MiB unpacked: about 104 million blocks, air included, and fewer when the build uses more than 128 different block states.
- The build fits inside the world height. A tall build needs a world whose build height fits it.
- Every chunk of the build area is loaded. For a wide build, lock the hologram, fly to the middle, and set the render distance to more than half the build's width in chunks (18 or more for 512 blocks).
- No other paste is running.

Paste runs in batches, with progress on the action bar. A city-sized paste takes a few minutes, and Minecraft should have 6 GB of memory or more for it. The world keeps running meanwhile, so water or lava next to the area can flow in: pick a dry place, not one below sea level. Undo keeps one level. A new paste replaces the saved undo once it has changed something. Entities inside the area are not saved for undo. Undo data is lost when you quit the world.

## Troubleshooting

| Problem | Fix |
|---|---|
| Claude has no `vibe-builder` tools | Check that `node --version` prints 22 or newer. Restart Claude Code. Run `/mcp` and look for `vibe-builder` |
| `/vibe-builder:vibe-build` does not exist | Run the two `/plugin` commands again, then restart |
| Export says no instance found | Start the game once with the mod, or set `VIBE_MC_DIR` to your game folder |
| Export picked the wrong folder | Pass the instance id or path when Claude asks, or set `VIBE_MC_DIR` |
| The schematic is not in the library | Check that it is in `<game folder>/schematics/` (or `schematics/vibe/`) and ends in `.schem`. Reopen the library with `J`. The footer shows load errors |
| Library says "No .schem files found" | The folder is empty. Export again, or copy a file in |
| "Lock a hologram first, then paste" | Press `Enter` on a loaded hologram, then paste |
| "Paste needs a world running in this game" | You are on a dedicated server. Use WorldEdit with the `.schem` |
| Paste refused: not creative, or no permission | Switch to creative. Turn on cheats for the world |
| "Part of the build area is not loaded: move to its middle or raise the render distance" | Lock the hologram, fly to the middle of the build, and raise the render distance to more than half its width in chunks |
| "Already built, nothing to paste" | The world already matches the schematic |
| Paste refused: too large or out of bounds | The build is over 512 blocks on a side, or it is above or below the world. Move it with the nudge keys |
| `B` shows "No active schematic" | Lock a hologram first |

## Privacy

The mod has no network code and no API keys. The plugin runs on your machine and needs no API key. It reads and writes only the working folder and, on export, the game folder.
