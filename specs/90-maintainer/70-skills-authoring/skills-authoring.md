# Skill authoring

Each skill is `skills/<name>/SKILL.md` plus `references/`. Bundles do not
contain `scripts/`.

Front matter needs `name`, `description`, and `metadata.requires-atry` (nested under `metadata:`). Each
`description` is 200 to 400 characters. Say what the skill does, when to use
it, and when not to use it. Include a `Do not use` clause. Name `atry` or
`agent-relay`. Do not use the skill name as the only trigger. All nine skills share one `metadata.requires-atry` value (`atry skills status` keeps a fallback to top-level `requires-atry` for older installed bundles). That value is not higher than the version the release workflow computes. A release does not bump `requires-atry`. A skill change that needs a newer CLI bumps it. The preflight
block between `<!-- BEGIN PREFLIGHT -->` and `<!-- END PREFLIGHT -->` is built
from `specs/80-skills-integration/00-skill-bridge/preflight.md` and
`specs/80-skills-integration/00-skill-bridge/preflight-run-files.md` by `npm run sync`.
Sync puts the run-file lines in place of the `<run-files>` line in `preflight.md`.
`atry-start` is read-only, so it syncs only `preflight.md`, without the run-file lines
and without `references/file-conventions.md`.

## When to bump the shared minimum

The value lives in `scripts/maint/next-version.ts` as `skillMinimumVersion`, and
`skillMinimumRange` is the `>=X.M.Z` range that follows from it. Tests read both,
so the value is not repeated as a source of truth. Change it only when a skill
starts naming a verb, flag, or file shape that the installed CLI does not have.
Set it to the next release that ships that behavior, then update all nine
`SKILL.md` files to the same range. A release alone never bumps it. The verb
test (`test/skills-verbs.test.ts`) fails when a skill names a command the built
CLI does not know.

Shared writing rules live in `specs/80-skills-integration/00-skill-bridge/writing.md`. The same command copies
them to `references/writing.md` for brainstorm, plan, implement, self-review,
cross-review, lite, and drift. That file includes `## Critique posture` (anti-sycophancy rules:
lead with concrete risks or gaps, avoid promotional buzzwords, challenge unverified
framing, and ground agreement in observed evidence).

`skills/atry-brainstorm/references/lenses.md` defines five critique lenses
(YAGNI and simplicity, migration and backward compatibility, failure modes and
edge cases, security and trust boundaries, and long-term maintenance).
`atry-brainstorm` runs those lenses in chat by default and allows an optional
read-only fresh-context subagent pass when requested and supported by the host.
In `atry-plan`, when `--from <brainstorm>` is set, the agent reconciles
`notes.md` against `10-plan/overview.md` and pauses for user resolution on any
contradiction before running `atry plan done`.

`references/file-conventions.md` is generated from `specs/70-storage-and-git/00-directory-conventions/`. Edit
the parts, then run:

```bash
npm run sync
npm run sync:check
```

A new skill needs a `SKILL_PARTS` entry in `scripts/maint/sync-references.ts`.
A read-only skill that edits no run file goes in `READ_ONLY_SKILLS` instead.
The skill text calls `atry` verbs. It does not tell the agent to run files under
`scripts/`.

After you edit a skill, install it again with `npx skills add` if you dogfood
from a global skill directory.

## Rationale lines

Follow a rule whose purpose is not obvious with one line that starts with
`Why:`. The line names the failure that the rule prevents, in 25 words or
fewer. Do not add a `Why:` line to a plain procedure step. Under a numbered
step, indent the line three spaces so it stays in that item.
`test/skills-writing.test.ts` checks the word count of each `Why:` line in a
`SKILL.md`. When a stage passes the token budget, shorten other text, not the
rationale.

## Review checklist

`skills/atry-self-review/references/review-checklist.md` is the canonical
checklist for both review skills. `npm run sync` copies it to cross-review,
the same as `reviewer-conduct.md`, through `REVIEW_TEMPLATES` in
`scripts/maint/sync-references.ts`. Edit the self-review copy only.
The checklist has eight one-line items: Acceptance, tests, edge cases and
error paths, input handling and secrets, locks and concurrency, spec and doc
drift, scope, and assumptions. Each review skill names it, so it counts toward the token
budget of both review stages.

## Examples

Each stage skill that fills a file names one example under `references/`.
The agent reads the example before it writes that file.

| Skill               | Example                              | Shows                                                   |
| ------------------- | ------------------------------------ | ------------------------------------------------------- |
| `atry-plan`         | `references/example-overview.md`     | The overview headings and one `tasks.input.json` object |
| `atry-implement`    | `references/example-implement.md`    | The task report headings                                |
| `atry-self-review`  | `references/example-review.md`       | One review pair with one card and one `open` item       |
| `atry-cross-review` | `references/example-cross-review.md` | One review pair with one card and one `open` item       |

Keep one example under 500 tokens. Keep the example small: one task and one
small change. Use the writing rules, and use no secret and no real user data.
The example shows the headings that the skill asks for, so the agent sees the
quality bar and not only prose.

An example counts toward the stage token budget. `npm run tokens` must stay
under 6,750 tokens for each stage. `evals/scenarios.json` sets `maxTokens` to
6750, and the eval fails at that number. A new example can push a review stage
over that line, so check the count after you add one.

`test/skills-examples.test.ts` checks that each skill names its example, that
the file exists, that the headings are present, and that a review example has
one card and one `open` item. A review example also needs an `## Acceptance`
section whose lines pass the `review done` format and finding id check.

## Token snapshot

`npm run tokens` counts characters in each `SKILL.md` plus every
`references/*.md` path that file names. It divides by 4 and rounds to the
nearest integer. The total row is the sum of the stage rows.

The table below is a snapshot. The command is the source. Run the command
after you edit a skill, and replace the rows with its output.

| stage        | references                                                                                                                                                |  chars | tokens |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -----: | -----: |
| brainstorm   | references/writing.md, references/file-conventions.md, references/lenses.md                                                                               |  11394 |   2849 |
| plan         | references/writing.md, references/file-conventions.md, references/example-overview.md                                                                     |  14565 |   3641 |
| implement    | references/writing.md, references/file-conventions.md, references/example-implement.md                                                                    |  13928 |   3482 |
| self-review  | references/writing.md, references/reviewer-conduct.md, references/review-checklist.md, references/file-conventions.md, references/example-review.md       |  19276 |   4819 |
| cross-review | references/writing.md, references/reviewer-conduct.md, references/review-checklist.md, references/file-conventions.md, references/example-cross-review.md |  19489 |   4872 |
| distill      | references/writing.md, references/templates.md, references/file-conventions.md                                                                            |  14618 |   3655 |
| drift        | references/writing.md, references/file-conventions.md                                                                                                     |  11253 |   2813 |
| lite         | references/writing.md, references/file-conventions.md, references/review-checklist.md, references/reviewer-conduct.md                                     |  18855 |   4714 |
| start        | (none)                                                                                                                                                    |   3600 |    900 |
| total        |                                                                                                                                                           | 126978 |  31745 |

`test/skill-tokens.test.ts` reads `maxTokens` from `evals/scenarios.json`. It
fails when a stage reaches `maxTokens` minus 50. It also fails when the total
row does not equal the sum of the stage rows.
