---
type: trap
title: "Worktree cleanup by ancestry"
summary: "Removing agent worktrees whose branch is an ancestor of main deletes running workers that just reset to a base commit"
author: "AJ Aparicio"
created: 2026-12-14
repos: [kb]
tickets: [10]
status: active
---

# Worktree cleanup by ancestry

## Symptom

A background orchestrator worker reports that its worktree "no longer exists" partway through a task, with nothing committed.

## Cause

The lead's ship-time cleanup looped over every `.claude/worktrees/agent-*` and removed each one whose branch was an ancestor of `main`. A worker that has just started (or just run `git reset --hard <base>`) sits exactly on a commit already in `main`, so it matched and was deleted while it was still writing files.

## Fix

Remove only worktrees you name explicitly, and only for agents whose completion notification has arrived. Never sweep by ancestry or by glob while any worker is running.

## How to check

Before removing, list the running agents and confirm none of them owns the path. `git worktree list` shows the path; match it against the agent ids from finished notifications.
