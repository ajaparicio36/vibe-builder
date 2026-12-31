---
type: trap
title: "Empty block model parts"
summary: "A block without a visible model, such as water or a chest, still has BlockStateModelParts: check their quads, not the part list"
author: "AJ Aparicio"
created: 2026-12-31
repos: []
tickets: [42]
status: active
---

# Empty block model parts

## Symptom

Water, lava and chests showed as nothing at all, in the hologram and in the library's 3D view. The code meant to draw an outline or a box for blocks without a model never ran.

## Cause

`BlockStateModel.collectParts` returns a part for these blocks too. Their model file exists and only sets the particle texture, so the part list is not empty, but `getQuads` is empty for every face and for `null`.

## Fix

`BlockModels.get` drops parts that have no quads. After that, an empty part list does mean "nothing to draw".

## How to check

`gradlew runClientGameTest`, then look at the `library-odd` screenshot: water, a chest and lava must show as coloured boxes.
