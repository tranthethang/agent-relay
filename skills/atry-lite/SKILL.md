---
name: atry-lite
description: "Fast-track a small, single-goal agent-relay change with atry. Use this for bug fixes, small refactors, or doc edits across one to three files. Do not use it for multi-task plans, parallel claims, or architecture changes."
requires-atry: ">=0.10.7"
---

# Lite

Before you write run prose, read `references/writing.md`.

## Overview

This skill fast-tracks one small, single-goal change through a single-task `T1` run.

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

Use one of these tool names: `cursor`, `claude-code`, `cowork`, `codex`, `antigravity`, `kiro`, or `unknown`.

## Step 1: Scope check

1. Inspect the target files in read-only mode.
2. List concrete risks, gaps, or missing tests before you edit.
3. When the change needs more than three files, more than one goal, or an architecture change, stop.
   Why: A larger change needs a multi-task plan and independent review.
4. When the change exceeds one task, hand off to `atry-plan`.

## Step 2: Plan and approve

1. Run `atry run new --slug <slug> --title <title>`.
2. Run `atry context <run> --json`. When it has `run.worktree`, edit files and run git in `run.worktree.path`.
3. Run `atry stage start <run> plan --tool <tool>`.
   When you know the model, add `--model <model>`.
4. Run `atry plan new <run>`.
5. Fill `10-plan/overview.md` with Goal, Non-goals, and Decisions.
6. Fill `10-plan/tasks.input.json` with one task object: `title`, `deps: []`, and `files`.
7. Count the paths in `files`. When there are more than three, stop and ask the user to keep lite or hand off to `atry-plan`.
   Why: Step 1 estimates the scope before edits, and the real file list can grow past the lite limit.
   On a hand-off, give the user the run ID for `atry-plan`. Do not run `atry run new` again.
8. Run `atry plan done <run>`.
9. Fill `## Detail` and `## Acceptance` in `10-plan/T1.md`.
10. Run `atry approve <run> --preview --json` and show `decision.question`.
11. Wait for the user to reply `y` or `n`. A `yes` token in the skill call counts as `y`.
12. On `y`, run `decision.onYes`, or `decision.onYesArg` for a `yes` token. When the field is `null`, stop.
13. On `n`, stop and record no event.

## Step 3: Implement

1. Run `atry stage start <run> implement --tool <tool>`.
   When you know the model, add `--model <model>`.
2. Run `atry task start <run> T1`.
3. Edit only the files listed in `T1`.
4. Fill `20-implement/T1.md` with the files, assumptions, and risks.
5. Run the project tests and verify acceptance criteria.
6. Run `git status` in the tree you edited. Commit there before `atry task done`.
   Why: In a run worktree, an uncommitted edit never reaches the run branch, and review sees no change.
7. Run `atry task done <run> T1`.
8. Run `atry stage done <run> implement --tool <tool>`.

## Step 4: Review and close

1. Run `atry review new <run> self --tool <tool>`.
   When you know the model, add `--model <model>`.
2. Diff from `run.base` to HEAD and check `T1` acceptance.
3. Fix confirmed bugs before `review done`.
   Why: `review done` records the tree, so a later fix needs another review before close.
4. Write `- T1: met` or `- T1: unmet F<k>` under `## Acceptance` in the review markdown.
5. Record any findings or open questions in both the review markdown and JSON files.
6. Run `atry review done <run> self --run-tests`.
7. Run `atry next <run> --json`.
8. When `next` recommends `review new <run> cross`, hand off to `atry-cross-review`.
   Why: A diff above the `smallChange` policy limit requires an independent cross-review.
9. When `next` recommends `close`, run `atry close <run> --preview --json` and show `decision.question`.
10. Ask for `y` or `n`. A `yes` token in the skill call counts as `y`.
11. On `y`, run `decision.onYes`, or `decision.onYesArg` for a `yes` token. When the field is `null`, stop.
12. On `n`, stop and record no event.

## Rules

Do not edit product files before `atry approve`.
Do not bypass `atry approve`, `atry review done`, or `atry close`.
Do not hand-edit `events.jsonl` or `run.json`.
