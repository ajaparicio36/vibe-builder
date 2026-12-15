---
type: trap
title: "Camera blockpos is mutable"
summary: "CameraRenderState.blockPos is the Camera's live MutableBlockPos, so caching it as a key never sees the camera move"
author: "AJ Aparicio"
created: 2026-12-15
repos: []
tickets: [23]
status: active
---

# Camera blockpos is mutable

## Symptom

Hologram cells (outlines or ghost blocks) only refresh when a block changes, never as the player walks.

## Cause

In 26.4 `Camera.extractRenderState` copies `Camera.blockPosition()` into `CameraRenderState.blockPos`. That method returns the camera's own `MutableBlockPos`, updated in place each frame. A cache key holding it always equals itself, so it never invalidates on movement.

## Fix

Snapshot it: `BlockPos.containing(ctx.levelState().cameraRenderState.pos)` (or `.immutable()`) before storing it.

## How to check

`javap -c -p net.minecraft.client.Camera` shows `blockPosition()` returning the `MutableBlockPos` field. Any `BlockPos` read from a render state must be copied before it outlives the frame.
