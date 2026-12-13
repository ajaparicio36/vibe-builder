# Fixtures

Small builds that pin down the op semantics for the core engine, the renderer and the MCP server.

Format of `<name>.ops.json`:

```json
{ "size": [x, y, z], "palette": { "<role>": "<BlockState>" }, "ops": [ ] }
```

- `size` and `palette` are the `new_draft` arguments (minus `name`); `ops` is the `apply_ops` list.
- Everything is validated against `spec/tools.json` and the block registry by `tools/gen/src/tools.test.ts`.
- Later tickets add expected outputs beside each fixture: `<name>.hash`, renders and a `.schem`.

| Fixture | What it is |
| --- | --- |
| `wall-and-door.ops.json` | 7x5x1 stone brick wall with an oak door in the middle |
| `small-cabin.ops.json` | 9x8x9 spruce cabin: floor, 2-high walls with log corners, gable roof (ridge along x, slab ridge for the odd 9-block span), door and two windows on the south wall, one lantern |
