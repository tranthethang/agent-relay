# Worktree isolation (removed)

Managed git worktree creation, `.agent-relay` symlinks/junctions, task-branch
merging (`atry integrate`), and cleanup (`atry worktree cleanup`) have been
removed from `atry`.

## External worktrees

Create and manage git worktrees outside `atry` using your IDE, AI agent
(Claude Code, Antigravity, Cursor, Codex), or `git worktree add`. Run `atry`
commands directly inside that checkout.

`atry` resolves git operations directly from the repository root containing
`.agent-relay/`, so externally created worktrees work without managed
symlinks, junctions, or `.agent-relay.json` worktree settings.

## Starting implement

`stage start implement` refuses a working tree with uncommitted changes
outside `.agent-relay/`. On a clean tree, it moves `base` to `HEAD` and records
a `run` `rebased` event with `ref` set to `HEAD`.

## Breaking removal

Legacy `.agent-relay.json` files that contain a `worktree` section now fail
strict schema validation. There is no migration path for legacy managed
worktrees or historical `worktree` / `cleaned` events.
