# Reference Synchronization Pipeline

Shared convention parts and partial texts are maintained in canonical locations under `specs/` and synchronized into distributed skill bundles via `scripts/maint/sync-references.ts`.

## Pipeline Flow

```mermaid
graph TD
    Specs[specs/70-storage-and-git/00-directory-conventions/ and specs/80-skills-integration/00-skill-bridge/] --> Script[scripts/maint/sync-references.ts]
    Script --> Brainstorm[skills/atry-brainstorm/references/]
    Script --> Plan[skills/atry-plan/references/]
    Script --> Implement[skills/atry-implement/references/]
    Script --> SelfReview[skills/atry-self-review/references/]
    Script --> CrossReview[skills/atry-cross-review/references/]
    Script --> Distill[skills/atry-distill/references/]
    Script --> Drift[skills/atry-drift/references/]
    Script --> Lite[skills/atry-lite/references/]
    Floor[skillMinimumVersion in scripts/maint/next-version.ts] --> Script
    Script --> SkillMd[skills/*/SKILL.md]
    Script --> Smoke[.github/actions/smoke/action.yml]
    Script --> Scenarios[evals/scenarios.json]
```

## CLI Floor

`skillMinimumVersion` in `scripts/maint/next-version.ts` is the only place that holds the skill CLI floor.
`npm run sync` writes it into four targets:

- The `metadata.requires-atry` line in each of the nine `skills/*/SKILL.md` files. `atry skills status` reads `metadata.requires-atry` first and falls back to top-level `requires-atry` for older installed bundles.
- The `atry preflight --requires` line inside each skill's `PREFLIGHT` block (populated from `specs/80-skills-integration/00-skill-bridge/preflight.md`).
- The `atry preflight --requires` line in `.github/actions/smoke/action.yml`.
- Each floor string and each `installed` value in `evals/scenarios.json`.

The `PREFLIGHT` block comes from two parts in `specs/80-skills-integration/00-skill-bridge/`.
`preflight.md` holds the shared lines and one `<run-files>` placeholder line.
`preflight-run-files.md` holds the three lines on `references/file-conventions.md`, `run.worktree`, and the `claim` `worktree.path`.
For the read-only `atry-start`, sync removes the placeholder line and writes no `references/file-conventions.md`.
For the other eight skills, sync puts `preflight-run-files.md` in place of the placeholder.

`npm run sync` also copies `reviewer-conduct.md` and `review-checklist.md` from `skills/atry-self-review/references/` into both `skills/atry-cross-review/references/` and `skills/atry-lite/references/`.

`npm run sync:check` fails on drift in any of them.
To bump the floor, edit `skillMinimumVersion` and run `npm run sync`.

## CI Verification

Continuous Integration runs:

```bash
npm run sync:check
```

- Verifies that no manual edits were made directly to bundle references.
- Checks `skills/*/references/` in this repository. It does not update skills installed under a home directory.
- Fails with exit code `1` if drift is detected.
