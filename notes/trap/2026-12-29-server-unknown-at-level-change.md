---
type: trap
title: "Server unknown at level change"
summary: "Minecraft.getCurrentServer() is null in Fabric's AFTER_CLIENT_LEVEL_CHANGE at login, because the player does not exist yet"
author: "AJ Aparicio"
created: 2026-12-29
repos: []
tickets: [39]
status: active
---

# Server unknown at level change

## Symptom

A locked hologram was saved and restored in single-player, but on a server it was gone after every login, with nothing in `placements.json`.

## Cause

`ClientPacketListener.handleLogin` calls `Minecraft.setLevel` before it creates the player, and Fabric fires `AFTER_CLIENT_LEVEL_CHANGE` inside `setLevel`. `getCurrentServer()` goes through `getConnection()`, which returns null while `player` is null. The store cached that null as the world key until the next dimension change.

## Fix

Detect the level change from `END_CLIENT_TICK` instead: login is one packet, so by the next tick the player exists.

## How to check

`javap -c -p net.minecraft.client.multiplayer.ClientPacketListener`: in `handleLogin`, `setLevel` comes before `createPlayer`. In game, lock a hologram right after joining a server and look for a `server:<address>` entry in `config/vibebuilder/placements.json`.
