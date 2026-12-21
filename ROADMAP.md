# Roadmap

`agent-relay` started as markdown skills with a bash CLI. It is now a TypeScript package (`@tranthethang/agent-relay`) with nine skills and tagged releases from `v0.10.2` to `v0.12.8`.

## History

### v1 bash

The first version paired markdown skill bundles with a bash `atry` CLI. An installer copied skills into Cursor, Antigravity, Claude, Codex, and Kiro. Each run lived under `.agent-relay/{YMD}-{id}-{slug}/` with `meta.md` and `history.log`.

Later bash releases added resolve, history, review, parallel task claims, `status`, `approve`, `stamp`, `decide`, and `close`. Those commands recorded a choice without enforcing it. Calendar versions `YY.M.D` replaced the earlier SemVer tags (`v0.1.0` to `v4.0.0`).

The v1 line added a knowledge bank, typed distill notes, and run metrics, then removed them. Distill became a manifest export instead of a lifecycle stage. Later v1 commits deleted legacy layouts and migration scripts and added shared writing rules to skills.

### v2 TypeScript (P1 to P12)

Runs P1 to P11 replaced the bash CLI with a TypeScript package, `@tranthethang/agent-relay`. State lives in `events.jsonl` plus a `run.json` cache. Users install skills with `npx skills add` and still open each stage by hand.

| Run | Slug                       | What landed                                          |
| --- | -------------------------- | ---------------------------------------------------- |
| P1  | `next-ts-scaffold`         | TypeScript CLI and the `version` command             |
| P2  | `next-core-schemas`        | Vocabulary, schemas, and errors                      |
| P3  | `next-state-cli-base`      | `resolve`, `status`, and `context`                   |
| P4  | `next-run-lifecycle`       | Run, brainstorm, approve, and close                  |
| P5  | `next-plan-tasks`          | Plan scaffold and task status                        |
| P6  | `next-parallel-claim`      | Claim, release, and steal                            |
| P7  | `next-review-distill`      | Review scaffold and distill manifest                 |
| P8  | `next-skills-rewrite`      | Skill text for the TypeScript CLI                    |
| P9  | `next-integration-cutover` | Sequential and parallel end-to-end tests             |
| P10 | `next-cli-hardening`       | Lock, plan, and usage fixes from review              |
| P11 | `next-release-readiness`   | Docs, npm-only tree, and the `NPM_TOKEN` publish job |

P11 removed the bash script, the pnpm files, and the shfmt step, and extended the parallel end-to-end test to `close`. P12 (`next-version-scheme`) switched v2 to `X.M.Z`, published `0.10.1` by hand, and moved releases to npm trusted publishing (OIDC). Tagged releases on this repository run from `v0.10.2` to `v0.12.8`.

### Post-P12 work (2026-10-18 to 2026-12-21)

Seventy-five runs under `.agent-relay/` record the work after P12.

| Dates                    | Runs | Main changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-10-18 to 2026-10-21 | 19   | Added measured provenance, review integrity, task-scope checks, and thinner skills (`next-review-integrity`, `next-measured-provenance`, `next-task-scope`, `next-thin-skills`). Added `/specs/` with `xx-yyy` folders (`specs-refactor-structure`). Added `.agent-relay.json`, `atry policy init`, `atry policy check`, strict defaults, presets, coverage gates, Sonar hook, cache-drift tracking, hashing outside git, and the Claude Code `PreToolUse` hook. Added managed git worktrees (`worktree-isolation`, `worktree-safety`), later removed.                                                                                                                                                                        |
| 2026-10-22 to 2026-10-25 | 14   | Fixed release blockers and aligned docs and CLI output (`release-blockers`, `skill-verification`, `operability-and-docs`, `release-readiness`, `verification-truth`). Added dogfood strict policy, CLI decision prompts, structured review `findings`, shared review checklists, and Acceptance checks. Added manifest headers (`distill-run-metadata`), nightly model evals (`nightly-model-evals`), a single `skillMinimumVersion` source, and git-root scoping for `atry hook check`.                                                                                                                                                                                                                                      |
| 2026-10-28 to 2026-11-05 | 6    | Updated question cards, implement and review guidance, coverage, and Sonar issues (`skills-quality-cards-loop`, `coverage-sonar-fixes`). Removed `npm i -g ...@latest` from skills (`skill-install-provenance`). Clarified review menus and `preflight --requires` wording (`self-review-next-menu`, `preflight-requires-wording`). Wired brainstorm notes into planning (`plan-brainstorm-notes`).                                                                                                                                                                                                                                                                                                                           |
| 2026-12-15 to 2026-12-17 | 17   | Added finding triage (`settled`, `escalated`, `unverified`), upstream critique, and cross-review anchoring protection (`review-triage-gates`, `brainstorm-plan-critique`, `cross-review-anchoring`). Added `atry-start`, `atry-lite`, and `atry-drift` (`drift-docs-sync` later made it a post-review docs sync). Added `90-distill/knowledge/` with `index.json`, `decision`, `lesson`, and `gotcha` files, `tags`, `supersedes`, `ruleFiles`, evidence checks, and project metadata (`distill-knowledge-*`, `normalize-evidence-ref`). Moved `requires-atry` under `metadata:` in all nine skills for `skills-ref validate`.                                                                                                |
| 2026-12-18 to 2026-12-19 | 6    | Tightened skill descriptions, trigger limits, and failure fallbacks (`skills-eval-hardening`, `skills-audit-descriptions-safety`, `skills-audit-followups`, `skill-description-triggers`). Blocked `atry steal` on live locks regardless of `--ttl` and recorded the reason (`steal-min-ttl`). Removed the external install URL from preflight text to clear Snyk W012 (`remove-install-url`).                                                                                                                                                                                                                                                                                                                                |
| 2026-12-20 to 2026-12-21 | 13   | Removed `atry skills` and the bundled installer; `npx skills add` is the only install path (`remove-skills-cli`). Removed managed git worktrees, `atry integrate`, and `atry worktree cleanup`; a `worktree` key in `.agent-relay.json` now fails `atry policy check` (`remove-worktree-management`, `sync-worktree-removal-docs`). Fixed audit bugs, perf issues, `ENOTDIR` guard handling, and pre-commit speed (`audit-fixes`, `audit-bug-gate-fixes`, `audit-perf-lean-cleanup`, `guard-enotdir-walkup`, `pre-commit-hook-optimization`). Moved most CLI tests in-process under Vitest and isolated Vitest git config (`optimize-test-suite`, `in-process-cli-tests`, `sync-cli-main-docs`, `isolate-vitest-git-config`). |

## Current limits

See [known-limits.md](specs/60-policy-governance/10-trust-boundaries/known-limits.md) for the full list.

- Cross-review in the same tool warns. It does not block.
- `claim` checks the paths recorded on the task. It does not lock arbitrary edits.
- The CLI does not read v1 run directories.
- A person starts each stage. `atry` records state and checks gates. It does not schedule agents.

## Planned work

The repository stores `90-distill/knowledge/` with `index.json`, `tags`, `supersedes`, `ruleFiles`, `origin`, and project metadata. No MCP server or ingestion client reads that directory in this repository yet.
