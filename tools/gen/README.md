# @vibe-builder/gen

Regenerates the committed spec data from Mojang's server jar: `pnpm --filter @vibe-builder/gen gen [--version 26.4]`.

What it does:

1. Reads the version manifest, downloads `server.jar` and `client.jar` into `.cache/mc/<version>/` (SHA1 verified, never committed).
2. Runs the data generator with JDK >= the version's `javaVersion` (set `JAVA` to override; falls back to `C:/Program Files/Java/jdk-26.0.1`):
   `java -DbundlerMainClass=net.minecraft.data.Main -jar server.jar --reports --output generated` (cwd = the cache dir).
3. Writes `spec/blocks-<version>.json` and `spec/block-items.json` (sorted keys, so reruns are byte-identical).

Where the data comes from (26.4):

- Properties, defaults: `generated/reports/blocks.json`. Item ids: `generated/reports/registries.json` (`minecraft:item`).
- dataVersion: `version.json` `world_version` inside the server jar.
- Block tags: `data/minecraft/tags/block/**` inside the inner jar `versions/26.4/server-26.4.jar` (the bundler extracts it; the outer jar has none). `#` references are resolved.
- `type`: the 26.4 `blocks.json` report has no `definition.type`, so it is derived from each block's Java class by `java/BlockClasses.java` (run against the extracted jar and libraries):
  `StairBlock` -> `minecraft:stair`, i.e. strip `Block`, snake_case, prefix `minecraft:`. The generator fails if the probe and the report disagree on the block set.

`src/item-overrides.json` maps blocks without a same-named item (wall variants, crops, fluids, potted plants, ...) to an item or `null`. The generator fails on unmapped blocks, unknown override keys and non-item targets.
