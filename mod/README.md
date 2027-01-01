# Vibe Builder mod

A client-side Fabric mod for Minecraft Java 26.4. It loads Sponge `.schem` files and helps you build them:

- a hologram you can move, rotate, mirror and lock: missing blocks show as see-through copies of the right block, wrong blocks show red
- a library that shows each schematic in 3D before you place it
- a panel at the top left with progress, the hologram block you look at and the keys that work right now
- a materials screen that shows what is still missing
- a creative-mode paste with one level of undo

The mod only reads `.schem` files. It has no AI, no network code and no API key.

## Requirements

- Minecraft Java 26.4
- Fabric Loader 0.20.1 or newer
- Fabric API 0.169.3+26.4
- Java 25 or newer

## Build

No release exists yet. You need a JDK 25 or newer, and Gradle must run on it.

```
cd mod
./gradlew build
```

On Windows PowerShell use `.\gradlew build`. If Gradle says it needs "at least JVM runtime version 25", set `JAVA_HOME` to your JDK 25 or newer, run `./gradlew --stop`, and build again.

The jar is `build/libs/vibe-builder-0.1.0.jar`. Copy it to your `mods/` folder with Fabric API. Ignore the `-sources` jar.

`./gradlew runClientGameTest` opens a real client, plays through the hologram features and the library, and saves screenshots under `build/run/clientGameTest/screenshots/`. It uses its own game folder.

## Keys and commands

Keys are in the "Vibe Builder" group in Controls and work while no screen is open.

| Key | Action |
|---|---|
| `J` | Open the schematic library |
| `Y` | Use the newest new schematic |
| `Arrow keys`, `Home`, `End` | Nudge the hologram. With `Left Alt`, arrows move it by 10 |
| `U` | While placing: hold it by its corner, its middle or the middle of its front |
| `Backspace` | While placing: stop, or follow the crosshair again |
| `Z` | Rotate clockwise |
| `M` | Cycle mirror |
| `Enter` | Lock or unlock |
| `Left Alt` (hold) + scroll | Shave the locked hologram one layer at a time from the top, or bring layers back. While placing: move it up or down |
| `Page Up`, `Page Down` | Show one layer higher or lower |
| `Delete` | Cancel placing. Hold it to clear a locked hologram |
| `H` | Hide or show the hologram |
| `N` | Shrink or expand the panel |
| `` ` `` (hold) + scroll | Make the hologram more or less see-through |
| `F7` | Turn auto-switch on or off: take the hologram's block in hand, from the hotbar or the inventory |
| `F8` | Show only the hologram blocks like the one you hold, or all again |
| `V` (hold) | Show the block that belongs where you look |
| `B` | Open the materials screen |

| Command | Action |
|---|---|
| `/vibe library` | Open the library |
| `/vibe paste` | Paste the locked hologram (creative, local world) |
| `/vibe undo` | Undo the last paste |
| `/vibe clear` | Remove the hologram |

The mod lists `.schem` files under `<game folder>/schematics/` and watches `schematics/vibe/` for new ones. It also writes its game folder to `~/.vibe-builder/instances.json` so the plugin can export to it.

Full steps, paste rules and troubleshooting: [docs/setup.md](../docs/setup.md).
