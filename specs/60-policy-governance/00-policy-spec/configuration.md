# Policy Configuration Specification

Repository governance policies are committed in `.agent-relay.json` at the root of the repository (`src/core/policy.ts`).

## Schema

```json
{
  "schema": 1,
  "requireReviews": ["self", "cross"],
  "smallChange": 20,
  "testCommand": "npm test",
  "docs": { "paths": ["docs", "specs"] },
  "strict": { "scope": false, "plan": false, "reviewIntegrity": false }
}
```

## Policy Fields

| Field                    | Type       | Default                  | Description                                                                                                     |
| ------------------------ | ---------- | ------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `requireReviews`         | `string[]` | `["self", "cross"]`      | Review kinds required before a run can be closed.                                                               |
| `smallChange`            | `number`   | `20`                     | Combined line threshold (additions + deletions). Changes below this count require only `self` review.           |
| `testCommand`            | `string`   | `undefined`              | Test command executed automatically during `atry review done`.                                                  |
| `docs.paths`             | `string[]` | omitted (not configured) | Repo-relative doc folders or files tracked by `atry-drift`. Missing means unconfigured; `[]` means no docs.     |
| `strict.scope`           | `boolean`  | `false`                  | Block scope warnings when `true`; otherwise report them and continue when evidence can be preserved.            |
| `strict.plan`            | `boolean`  | `false`                  | Block plan warnings when `true`; otherwise report them and continue when evidence can be preserved.             |
| `strict.reviewIntegrity` | `boolean`  | `false`                  | Block review-integrity warnings when `true`; otherwise report them and continue when evidence can be preserved. |

The `strict` object is strict, so an unknown key in it fails validation. Each
strict group defaults to `false` when omitted, including when the whole object
is omitted. Existing policy files remain valid.

## Option Details

Every option is read from `.agent-relay.json` at the run's `base` commit.
`atry policy check` validates the working tree copy before you commit it.

### `schema`

Must be `1`. Any other value fails validation with field `.agent-relay.json:schema`.

### `requireReviews`

- Lists the review kinds that `close` requires: `self`, `cross`, or both. The list is not empty and has no repeats.
- `close --preview` names each missing kind as `missing <kind> review`.
- `close` refuses a missing kind unless the person passes `--waive-review <reason>`, or `strict.reviewIntegrity` is `false` and `--via` is set.

### `smallChange`

- A whole number, `0` or more. It is compared with the added plus deleted lines from `base` to the current tree.
- When the change is smaller than `smallChange`, only `self` is required, even when `requireReviews` lists `cross`.
- `0` turns this off: every change needs every listed kind.

### `testCommand`

- Optional. When set, `review done` runs it at the repository root through the platform shell, without the run lock.
- The completed review event stores `exit`, `ms`, and the tree the tests started on. The last 200 output lines go to `<NN>.test.log`.
- A non-zero exit does not refuse `review done`. `close --preview` lists `failed tests` for the latest completed review.
- When `tests.tree` differs from the completed review event's `tree`, `close --preview` lists `stale test tree`.
- In strict mode (`strict.reviewIntegrity: true`, or when `--via` is absent), `close` refuses failed tests and stale test trees with field `review.tests` and exit 4 unless reviews are waived.

### `docs.paths`

- Optional strict object (`{ "paths": string[] }`). Unknown keys under `docs` fail validation.
- Each entry must be a non-empty repo-relative path. Absolute paths and `..` segments fail validation.
- Missing `docs` means not configured (`atry-drift` asks once and calls `atry docs init`). `docs.paths: []` means no docs on purpose.
- Presets (`lenient`, `standard`, `strict`) do not include `docs`.

### `strict.scope`

Controls edits outside the task `files`.

| Command                         | `false` (default)                                   | `true`                                              |
| ------------------------------- | --------------------------------------------------- | --------------------------------------------------- |
| `atry task done`                | Records the outside paths as `extra` with a warning | Refuses with `gate` unless `--allow-extra <reason>` |
| `atry stage done implement`     | Records the outside paths as `extra` with a warning | Refuses with `gate` unless `--allow-extra <reason>` |
| `atry hook check` (Claude Code) | Returns `ask`, so the person decides                | Returns `deny`                                      |

### `strict.plan`

Controls plan size.

| Command                             | `false` (default)                                  | `true`                        |
| ----------------------------------- | -------------------------------------------------- | ----------------------------- |
| `atry plan done`, `atry plan amend` | Accepts more than eight tasks and prints a warning | Refuses more than eight tasks |

### `strict.reviewIntegrity`

Controls the review checks at `close`: missing reviews, a tree that differs from the latest review, changes made during the latest review, open unverified assumptions, open items, failed tests, and stale test trees.

| Command      | `false` (default)                                                                                                                                                                    | `true`                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| `atry close` | With `--via`, refuses and lists any warnings until `--ack-warnings` is present; then closes and stores the warnings in the `closed` event. Without `--via`, the checks still refuse. | Refuses until each check passes, or the person passes the matching flag |

`--ack-open` accepts open items in every close. Open items are a gate, so `--ack-warnings` does not accept them and a soft close also needs `--ack-open`. `--ack-fixes` accepts changes made during the latest review in a strict close. In a soft close, `--ack-warnings` accepts that delta; `--ack-fixes` does not replace `--ack-warnings`. `--ack-warnings` does not bypass `strict.reviewIntegrity: true`, and it does not bypass the cross-delta rule. A cross-review delta needs a self-review completed after it. `--waive-review <reason>` records a waiver and skips the required-review and tree checks, but not the open item check, the cross-delta rule, or the warning gate.

## Presets

`atry policy init --preset <name>` writes one of these files. The default is `standard`. Each preset passes `atry policy check`.

| Preset     | `requireReviews`    | `smallChange` | `strict.scope` | `strict.plan` | `strict.reviewIntegrity` |
| ---------- | ------------------- | ------------- | -------------- | ------------- | ------------------------ |
| `lenient`  | `["self"]`          | `100`         | `false`        | `false`       | `false`                  |
| `standard` | `["self", "cross"]` | `20`          | `false`        | `false`       | `false`                  |
| `strict`   | `["self", "cross"]` | `0`           | `true`         | `true`        | `true`                   |

Use `lenient` for solo or exploratory work, `standard` for normal work, and `strict` when an agent works with little supervision.
A missing `.agent-relay.json` behaves like `standard`.

## Policy Commands

- `atry policy init [--preset lenient|standard|strict]` writes `.agent-relay.json` at the git root. The default `standard` content matches `defaultPolicy`. An unknown preset fails with `usage` (exit `1`). The command fails with `gate` (exit `4`) when the file exists. It does not stage or commit the file.
- `atry policy check` validates `.agent-relay.json` in the working tree at the git root. It fails with `not_found` (exit `3`) when the file is missing. It fails with `validation` (exit `2`) and the same field path as run commands, such as `.agent-relay.json:smallChange`. Legacy `worktree` keys fail strict schema validation.
- Both commands support `--json`. Neither command writes events.
