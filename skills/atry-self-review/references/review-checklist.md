# Review checklist (shared)

Shared checklist for `atry-self-review` and `atry-cross-review`. Check each item for each task.

1. Acceptance: mark each Acceptance line met or unmet with evidence; when an item does not apply, write `n/a` and a short reason under that task in the review markdown without opening a finding.
   Why: A task can pass every test and still miss what the plan asked for.
2. Tests: a test covers each changed behavior and fails without the change.
   Why: A test that passes without the change does not guard against a regression.
3. Edge cases and error paths: check empty input, a missing file, and a non-zero exit.
4. Input handling and secrets: paths stay under the repo, and no secret is in logs or files.
   Why: A path outside the repo or a leaked token causes damage that a revert cannot undo.
5. Locks and concurrency: each shared-state write serializes concurrent access.
   Why: Concurrent writes without synchronization can lose or reorder updates.
6. Spec and doc drift: specs and the README match the code.
7. Scope: edits stay inside task `files`, or the extra path has a reason.
   Why: An unplanned edit escapes the review that the plan set up for it.
8. Assumptions: check `[UNVERIFIED]` and `[ACK]` tags in `20-implement/T<n>.md`, verify or plan them, and record each item in the review JSON `unverified` array.
   Why: Unchecked external assumptions cause silent failures after close.
