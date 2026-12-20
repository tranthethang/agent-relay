## Parallel claim

Several sessions can work on one run. `atry claim <run> <task> --session <tag>`
writes `locks/<task>.lock` and starts the task. `atry release` removes that
lock when the session matches.

`claim` refuses a task when another session holds a lock whose `files` overlap.
The same session may hold overlapping tasks. `claim` does not stop edits
outside the recorded paths.

`atry` does not create or manage git worktrees. Run `atry` inside any worktree
created by your IDE, AI agent, or `git worktree add`.

## Parallel runs

All runs in the same working tree share that tree. `stage start implement`
refuses a tree with changes outside `.agent-relay/`. On a clean tree, it moves
`base` to `HEAD` and records a `run` `rebased` event with `ref` set to `HEAD`.
Finish or commit one run's work before another run starts implement.

A task with deps stays unclaimable until each dep is `done` or `skipped`.
