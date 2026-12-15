---
name: atry-distill
description: "Export an agent-relay run manifest with atry. Use this when the user wants a distill of the run at any state, including an open plan or a closed run. Do not use it to implement tasks, to review findings, or to rewrite the run history."
requires-atry: ">=0.10.7"
---

# Distill

## Overview

This skill writes `90-distill/manifest.json` for one run. It does not close the run.

## Preflight

<!-- BEGIN PREFLIGHT -->

Run `atry preflight --requires "<requires-atry>"` before any other command in this skill.
Copy the `requires-atry` front matter value into `--requires`, for example `>=0.10.7`.
Pass a `>=X.Y.Z` range only. Do not pass a skill name or subcommand such as `brainstorm`.
Treat the preflight exit code as the only version check. Do not compare version strings in prose.
Do not run `atry --version`. Run subcommand `atry version` only when the user needs the printed version.
Stop when that command exits non-zero. A dev build needs `--allow-dev` or `ATRY_DEV=1`; do not use a dev build for a real run.
When `atry` reports an unknown command, stop and tell the user to update `atry` from the README of `github.com/tranthethang/agent-relay`.
When this skill names a run, call `atry context <run> --json` first.
Read `references/file-conventions.md` before you edit a run file.
When the context JSON has `run.worktree`, edit files and run git in `run.worktree.path`.
A claim result with `worktree.path` takes precedence over `run.worktree.path`.

<!-- END PREFLIGHT -->

## Steps

1. Run `atry distill <run>`.
2. Tell the user the manifest path and the file count.
3. When the run is not closed, tell the user that a later stage makes the manifest stale.
   Why: A manifest from an open run misses the files that later stages write.
4. When the user asks to check a manifest, run `atry distill verify <run>` instead of `atry distill <run>`.
   Report each `stale:`, `missing:`, `mismatched:`, and `extra:` line. Do not rewrite the manifest.

Stop when the command fails. Show the field path to the user.

## Non-goals

Do not write a summary. Do not run `atry close`.
Do not edit the manifest by hand.
Why: A hand edit makes the manifest disagree with the run files that `atry distill` read.
