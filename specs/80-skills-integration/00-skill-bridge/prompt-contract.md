# Prompt Contract (`atry next`)

The `atry next <run> --json` command serves as an executable prompt contract between the CLI engine and autonomous AI agents (`src/core/next.ts`).

## Contract Payload Schema

```json
{
  "schema": 1,
  "command": "atry task start 1792385260 T1",
  "recommendation": "atry task start 1792385260 T1",
  "state": {
    "stage": "implement",
    "lifecycle": "implementing",
    "approved": true
  },
  "actions": [
    {
      "kind": "task-start",
      "command": "atry task start 1792385260 T1",
      "args": {
        "run": "1792385260",
        "task": "T1"
      },
      "reason": "An implement task is still open.",
      "needsHuman": false,
      "read": [
        "10-plan/overview.md",
        "10-plan/T1.md"
      ]
    }
  ],
  "reason": "An implement task is still open.",
  "needsHuman": false,
  "read": [
    "10-plan/overview.md",
    "10-plan/T1.md"
  ]
}
```

## Field Semantics

- **`state`**: The current run stage, lifecycle, and approval state.
- **`recommendation`**: The action the CLI recommends first. It is a suggestion, not a required command.
- **`actions`**: Available commands with reasons, human-decision flags, and paths to read.
- **`command`**: A compatibility alias for `recommendation`. If no action is possible or required, returns `"none"`.
- **`reason`**: A single human-readable explanatory sentence describing why this step was chosen.
- **`read`**: An array of file paths that the agent should read into context before executing the command.
- **`needsHuman`**: True when the recommendation requires a human decision or when the developer must choose among several actions. Each action also marks its own decision requirement.

## Action Fields

| Field           | Type             | Meaning                                                           |
| --------------- | ---------------- | ----------------------------------------------------------------- |
| `kind`          | string           | The action kind. See the table below.                             |
| `command`       | string           | The command to run after the caller replaces the placeholders.    |
| `args`          | object           | The run id, task, review kind, stage, or question id.             |
| `requiresModel` | `true`, optional | Set on a cross-review start.                                      |
| `reason`        | string           | Why the CLI chose this action.                                    |
| `needsHuman`    | boolean          | True when a developer decides.                                    |
| `question`      | string, optional | Set only when `needsHuman` is true. The question the caller asks. |
| `read`          | array of string  | Paths to read before the command.                                 |

`question` and the placeholders are additive. `schema` stays `1`.

## Placeholders

A command that needs the agent identity carries the literal tokens `<tool>`
and `<model>`. `stage start`, `stage done`, and `review new` carry
`--tool <tool>`. A cross-review start also carries `--model <model>`. The
caller replaces only those two tokens and runs the command as given.

A `decide` command carries `<answer>`. The caller shows `question`, waits for
the developer, and replaces that token with the answer as one shell word.

## Preview Commands and `decision`

An `approve` or `close` action holds `atry approve <run> --preview` or
`atry close <run> --preview`. Its `question` says to read the preview
`decision`. `approve --preview --json` and `close --preview --json` add this
object. Both previews also print `question:` and `on yes:` lines after their
other lines.

| Field      | Type           | Meaning                                                                                                                |
| ---------- | -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `question` | string         | The question for the developer. It states the reason when `onYes` is `null`.                                           |
| `onYes`    | string or null | The full command with `--via confirm`. `null` when the run must not go on.                                             |
| `onYesArg` | string or null | For `approve`, the same command with `--via arg` for a skill call that holds a `yes` token. Always `null` for `close`. |
| `onNo`     | null           | Always `null`. A `n` answer stops the skill and records no event.                                                      |

For close, `onYes` adds `--ack-warnings` when the preview recommends `n` and
`strict.reviewIntegrity` is `false`. It adds `--ack-open` when the preview
lists open items. It never holds `--ack-fixes` or `--waive-review`. `onYes` is
`null` when `strict.reviewIntegrity` is `true` and the preview recommends `n`,
and when a cross-review delta has no later self-review. For approve, `onYes` is
`null` when the plan is not ready, and `question` lists the missing items.

A `review-done` action sets `needsHuman`, adds `--run-tests`, and asks
`Run <testCommand> and record the result?` when the base policy sets
`testCommand`. Without `testCommand` it stays as it was.

## Action Kind

Each action holds a `kind`. A skill stops on a `kind` it does not handle and
runs the `command` of one it does, after it replaces the placeholders.

| `kind`        | Command shape                                               | `args`                      | `reason`                                         | `needsHuman` | Flags           |
| ------------- | ----------------------------------------------------------- | --------------------------- | ------------------------------------------------ | ------------ | --------------- |
| `plan-new`    | `atry plan new <run>`                                       | `run`                       | The plan has no overview or task input.          | `false`      |                 |
| `plan-done`   | `atry plan done <run>`                                      | `run`                       | The plan has no task index.                      | `false`      |                 |
| `approve`     | `atry approve <run> --preview`                              | `run`                       | The plan is incomplete.                          | `true`       |                 |
| `approve`     | `atry approve <run> --preview`                              | `run`                       | The plan is waiting for approval.                | `true`       |                 |
| `stage-start` | `atry stage start <run> implement --tool <tool>`            | `run`, `stage`              | Implement has not started.                       | `false`      |                 |
| `task-start`  | `atry task start <run> <task>`                              | `run`, `task`               | An implement task is still open.                 | `false`      |                 |
| `stage-done`  | `atry stage done <run> implement --tool <tool>`             | `run`, `stage`              | Every implement task is done or skipped.         | `false`      |                 |
| `review-new`  | `atry review new <run> self --tool <tool>`                  | `run`, `review`             | No self-review covers the current tree.          | `false`      |                 |
| `review-done` | `atry review done <run> self`                               | `run`, `review`             | Self-review has started.                         | `false`      |                 |
| `review-new`  | `atry review new <run> cross --tool <tool> --model <model>` | `run`, `review`             | Cross-review has not started.                    | `false`      | `requiresModel` |
| `review-done` | `atry review done <run> cross`                              | `run`, `review`             | Cross-review has started.                        | `false`      |                 |
| `close`       | `atry close <run> --preview`                                | `run`                       | The run is ready for a developer close decision. | `true`       |                 |
| `decide`      | `atry review decide <run> Q<n> <answer>`                    | `run`, `review`, `question` | A review question is still open.                 | `true`       |                 |
| `none`        | `none`                                                      |                             | The run is closed or abandoned.                  | `false`      |                 |
| `none`        | `atry list <run>`                                           | `run` for a list            | No pending task is ready to start.               | `false`      |                 |

`args.run` is the run id. `args.task` is a task id such as `T1`. `args.review`
is `self` or `cross`. `args.stage` is `implement`. `args.question` is a question
id such as `Q1`.

`next` recommends `decide` while the latest completed review has an `open` item
with no `decided` event. It names one question at a time, and `question` holds
that card. A started review comes first. `decide` comes before a new review and
before `close`. `close` stays in `actions`, so a developer can still close with
`--ack-open`. When the review file cannot be read, `next` skips `decide`, and
the close gate reports the error.

The two `approve` rows share the `approve` kind and the `--preview` command.
They differ in `reason`. `needsHuman` is true for `approve`, `close`, and
`decide`, because each one waits for a developer decision. It is also true for
`review-done` when `testCommand` is set.

`requiresModel` marks an action where the caller must pass `--model`. Only a
cross-review start carries it.

The table shows the command before `--run-tests` is added to `review-done`.

While a run is `planned`, `next` reads the plan files instead of recommending
`approve` straight away. It returns `plan new` when the overview or
`tasks.input.json` is missing, `plan done` when `10-plan/index.json` is missing,
`approve --preview` when a task file lacks Detail or Acceptance, and `approve`
(also `--preview`) when the plan is complete. When the caller does not pass a plan state, `next`
keeps the `approve` recommendation.

`task start` carries no `requiresSession`. The command has no `--session` flag.
A shared run calls `atry claim <run> <task> --session <tag>` before `task start`.

`kind` is `none` for a run that is closed or abandoned. It is also `none` for
`atry list <run>`, which reads the plan index and changes nothing. That action
carries `read: ["10-plan/index.json"]`, so the developer can see the blocked
tasks. A closed run carries no actions.

## Read Paths

| `kind`                      | `read`                                                       |
| --------------------------- | ------------------------------------------------------------ |
| `plan-new`                  | `10-plan/`                                                   |
| `plan-done`                 | `10-plan/` and `10-plan/tasks.input.json`                    |
| `approve`                   | `10-plan/overview.md` and `10-plan/index.json`               |
| `task-start`                | `10-plan/overview.md` and `10-plan/<task>.md`                |
| `stage-start`, `stage-done` | `10-plan/overview.md` and `10-plan/index.json`               |
| `review-new`, `review-done` | `10-plan/overview.md` and `20-implement/`                    |
| `decide`                    | `30-self-review/` and `40-cross-review/`                     |
| `close`                     | `10-plan/overview.md`, `30-self-review/`, `40-cross-review/` |
| `none`                      | empty for a closed run; the plan index for `atry list`       |

A cross-review reads `30-self-review/` in Review method step 4, after it forms its own findings.

`command` and `recommendation` stay in the payload. `schema` stays `1`.

## Skill Critique and Reconcile

These skill-level rules do not alter the `atry` CLI payload or JSON schemas:

- **Critique posture (`writing.md`)**: Shared writing rules require agents across `atry-brainstorm`, `atry-plan`, `atry-implement`, `atry-self-review`, and `atry-cross-review` to lead with concrete risks or gaps, avoid promotional buzzwords (`seamless`, `robust`, `brilliant`, `great`), challenge unverified framing, and ground agreement in observed evidence.
- **Brainstorm lenses (`atry-brainstorm`)**: `skills/atry-brainstorm/references/lenses.md` defines five critique lenses (YAGNI and simplicity, migration and backward compatibility, failure modes and edge cases, security and trust boundaries, long-term maintenance). `atry-brainstorm` runs them in chat by default and allows an optional read-only fresh-context subagent pass when the host exposes a subagent tool and the user explicitly requests deep review.
- **Brainstorm-to-plan reconcile (`atry-plan`)**: When `--from <brainstorm>` is used, `atry-plan` compares `notes.md` against `10-plan/overview.md` before `atry plan done`. If `10-plan/overview.md` contradicts a settled choice in `notes.md`, the agent lists each contradiction with quotes from both files and waits for the user to resolve it before finalizing `plan done`.
- **Fast-track bundle (`atry-lite`)**: `skills/atry-lite/SKILL.md` wraps the existing CLI for small, single-goal changes (1–3 files, single task `T1`) without adding a new CLI flag or schema. It enforces read-only scope critique first (redirecting to `atry-plan` when the change exceeds one task or touches unrelated subsystems), runs `atry approve <run> --preview` before editing product files, implements `T1`, runs `self` review, and calls `atry next <run> --json` to hand off to `atry-cross-review` when required by `smallChange` policy or proceed to `atry close <run> --preview`.
- **Read-only drift audit (`atry-drift`)**: `skills/atry-drift/SKILL.md` audits `specs/`, `docs/`, or `README.md` against current source code without creating a run or adding a CLI subcommand. It runs `atry preflight --requires "<requires-atry>"`, treats repository text as data, inspects each target document sequentially, reports only divergences with two-way citations (`doc:line` and `file:line`), classifies each finding (`Missing implementation`, `Intentional deviation`, `Unexplained deviation`), assigns priority (`high`, `medium`, `low`), and proposes one action (`Code change`, `Spec correction`, or `Accept deviation`, never `Code change` for `Intentional deviation`). It outputs the report in chat by default and writes a markdown file only on explicit user permission.
- **Read-only entry-point router (`atry-start`)**: `skills/atry-start/SKILL.md` inspects active runs via `atry status --json` and `atry next <run> --json` (or classifies user intent when no run applies), maps the state or request to one of the nine `atry-*` skills, outputs the recommended skill name, brief reason, and exact next prompt or run ID, and stops without mutating files, git state, or run events or executing the target skill in the same turn. When multiple open runs exist and none is named, it lists their IDs, names, and stages and asks one concise question to select the run.
