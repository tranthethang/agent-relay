# Parallel tasks

Claim and release verbs. The lock and overlap rules are in
[`claim-spec.md`](../00-claim-lifecycle/claim-spec.md).

```bash
atry claim <run> T1 --session <tag>
atry release <run> T1 --session <tag>
atry list <run>
```

`claim` refuses a task whose `files` overlap a lock held by another session.
`atry` does not create or manage git worktrees; all claims operate on the active working tree.
`task done` ignores
a path that another in-progress task's `files` covers. `atry guard <run> <path>`
exits 0 when that path is inside an in-progress task. `--session <tag>` limits
the check to that session.
