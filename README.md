# agent-relay

[![CI](https://github.com/tranthethang/agent-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/tranthethang/agent-relay/actions/workflows/ci.yml)
[![Codecov](https://codecov.io/gh/tranthethang/agent-relay/graph/badge.svg)](https://codecov.io/gh/tranthethang/agent-relay)
[![CodeQL](https://github.com/tranthethang/agent-relay/actions/workflows/codeql.yml/badge.svg)](https://github.com/tranthethang/agent-relay/actions/workflows/codeql.yml)
[![npm](https://img.shields.io/npm/v/@tranthethang/agent-relay)](https://www.npmjs.com/package/@tranthethang/agent-relay)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)

Plan, implement, and review one change with coding agents, in stages you can
check afterwards. agent-relay is a set of Markdown skills plus a TypeScript CLI
(`atry`) for developers who already use Claude Code, Codex, Cursor, or a
similar tool and want a written trail for each change.

![agent-relay cover](assets/agent-relay-poster-social.jpg)

## Why

When one agent session plans, writes, and reviews its own change, three things
tend to go wrong:

- The plan lives only in the chat, so nobody can check the code against it later.
- The agent that wrote the code also reviews it, so it repeats its own blind spots.
- Moving to another tool or model mid-change loses context.

agent-relay splits the work into stages. Each stage writes files into a run
directory in your repo, and `atry` records each step in `events.jsonl`. A plan
needs your approval before implement starts. A cross-review can run in a
different tool from the one that wrote the code. A run closes only when its
gates pass, or when you waive them with a recorded reason.

agent-relay is developed with its own skills and CLI, and the maintainer uses
them on other projects as well.

### Who it is for

- Developers who drive coding agents by hand and want each change planned,
  reviewed, and recorded.
- Teams who want a second review from a different tool or model.

### When not to use it

- For a one-line fix you do not need to record. `atry-lite` shortens the flow,
  but it is still a run.
- When you want agents to run without a person. agent-relay does not schedule
  agents or call a model. You start each stage yourself.

## What it does

- Installs nine skill bundles with `npx skills add`.
- Ships the `atry` CLI on npm.
- Stores run state in `events.jsonl` and a `run.json` cache.
- Scaffolds the files an agent fills, then validates them.
- Gates plan approval and run close, and records every waiver.
- Can check each Claude Code file edit against the in-progress task files, with
  an optional hook.

## What it does not do

- Run, order, or watch stages. An agent can skip a step or ignore a skill.
- Schedule agents or call a model.
- Prove which tool or model ran. `tool` and `model` remain agent claims.
- Read v1 run directories. Delete those yourself.
- Prompt on a terminal. Questions happen in the agent chat.

The full list is in [known-limits.md](specs/60-policy-governance/10-trust-boundaries/known-limits.md).

## Quick start

### Prerequisites

- Node.js 22 or newer.
- git.
- A coding agent that loads Agent Skills.

### Install

Install the CLI from npm, then install the skills with `npx skills add`:

```bash
npm i -g @tranthethang/agent-relay@latest
npx skills add tranthethang/agent-relay -g --copy
atry doctor
```

`atry doctor` checks Node, git, the CLI version, policy, and `PATH`. Each line
should end in `ok`.

The skill bundles follow the standard Agent Skills format (`SKILL.md` and
`references/`). To install them for one agent only, pass `-a <agent>`. For
example, for Antigravity:

```bash
npx skills add tranthethang/agent-relay -g --copy -a antigravity
```

The skills call `atry`, so install the CLI with npm as well.

Upgrades, breaking changes, and dev builds are in
[installer.md](specs/90-maintainer/10-install/installer.md).

### Your first run

Open your agent in a git repository and follow these steps. Steps 1, 3, 4, and
5 are messages in the agent chat. Steps 2 and 6 are terminal commands for you.

1. Ask for a plan: "Use atry-plan to add a `--verbose` flag to the export
   command." The agent creates a run under `.agent-relay/` and fills
   `10-plan/`.
2. Read and approve the plan:

   ```bash
   atry approve <run> --preview
   atry approve <run>
   ```

3. Ask the agent to use `atry-implement`. It works through the tasks one by one.
4. Ask the agent to use `atry-self-review`. It checks the diff against the plan.
5. Open a different tool or model and ask it to use `atry-cross-review`.
6. Close the run:

   ```bash
   atry close <run> --preview
   atry close <run>
   ```

`<run>` accepts the run id, slug, name, or path. At any point, `atry status`
shows where a run stands. This is the output for a run that waits for approval:

```text
run: 20261217-1797519270-cross-review-anchoring
title: Keep cross-review independent of the self-review
stage: plan
status: planned
approved: no
next: atry approve 1797519270
```

Not sure which skill comes next? Ask the agent to use `atry-start`. It reads
`atry status` and `atry next`, and names the next `atry-*` skill.

## Usage

### Skills

| Skill               | What it asks the agent to do                                                               |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `atry-start`        | Route to the right `atry-*` skill from `atry status`/`atry next` (read-only)               |
| `atry-brainstorm`   | Discuss only, until you name the next skill                                                |
| `atry-plan`         | Create a run and fill `10-plan/`                                                           |
| `atry-implement`    | Implement the plan task by task                                                            |
| `atry-self-review`  | Review the diff against the plan                                                           |
| `atry-cross-review` | Second review, ideally in a different tool                                                 |
| `atry-lite`         | Fast-track a small, single-task change; use `atry-plan` for larger changes                 |
| `atry-drift`        | Sync stale docs after `atry-cross-review` into a new `atry-lite` run                       |
| `atry-distill`      | Write the run manifest and confirmed knowledge items; optionally push items to agentmemory |

The push in `atry-distill` is optional and needs a running
[agentmemory](https://github.com/rohitg00/agentmemory) server. The skill asks
which items to push. The server can send that content to an embedding provider.

A run lives at `.agent-relay/{YMD}-{id}-{slug}/`. Commit that directory or
ignore it; agent-relay does not choose for you. The layout is in
[run-layout.md](specs/70-storage-and-git/00-directory-conventions/run-layout.md).

### The `atry` CLI

Output is text by default. `--json` prints JSON with `"schema": 1`. The
commands you use most:

```bash
atry status [run]            # where a run stands
atry next <run>              # the next command to run
atry approve <run> --preview # check the plan before approval
atry close <run> --preview   # check the gates before close
atry stats [run]             # stage time, review rounds, waivers, drift
atry doctor                  # check Node, git, version, policy, and PATH
```

`atry approve` and `atry close` are for the person who coordinates the run.
Run `atry --help` for every verb.

### Configuration

Policy lives in `.agent-relay.json` at the repo root. Create it with
`atry policy init` and check it with `atry policy check`. It sets the required
reviews, the test command, docs paths, and strict close.

`atry` no longer creates or manages git worktrees. `atry integrate` and
`atry worktree cleanup` are removed. A `worktree` key in `.agent-relay.json`
now fails `atry policy check`; delete it. Run `atry` inside a worktree that
your IDE, agent, or `git worktree add` created. See
[worktree-isolation.md](specs/70-storage-and-git/40-worktree-isolation/worktree-isolation.md).

### More documentation

| Topic                           | Read                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| All verbs, flags, close gates   | [commands.md](specs/10-cli-runtime/40-command-reference/commands.md)                          |
| Review policy and `testCommand` | [review-policy.md](specs/60-policy-governance/00-policy-spec/review-policy.md)                |
| Every policy option             | [configuration.md](specs/60-policy-governance/00-policy-spec/configuration.md)                |
| Worktree usage (external tools) | [worktree-isolation.md](specs/70-storage-and-git/40-worktree-isolation/worktree-isolation.md) |
| Parallel tasks and claims       | [parallel-tasks.md](specs/40-concurrency-control/40-parallel-tasks/parallel-tasks.md)         |
| Claude Code edit hook           | [claude-code-hook.md](specs/80-skills-integration/10-tool-adapters/claude-code-hook.md)       |
| Trust boundaries                | [security.md](specs/90-maintainer/40-security/security.md), [SECURITY.md](SECURITY.md)        |
| All specifications              | [specs/](specs/)                                                                              |

## Troubleshooting

| Problem                                             | What to do                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `atry: command not found`                           | Check that the npm global `bin` directory is on `PATH`, then run `atry doctor`.               |
| `atry doctor` reports two different versions        | Another `atry` comes first on `PATH`. Remove it or reorder `PATH`.                            |
| A skill reports that preflight failed               | The CLI is older than the skill needs. Run `npm i -g @tranthethang/agent-relay@latest`.       |
| The agent does not see the skills, or uses old ones | Reinstall with `npx skills add tranthethang/agent-relay -g --copy`.                           |
| `atry close` refuses to close                       | Run `atry close <run> --preview` to see which gate fails and which flag accepts or waives it. |
| The agent skipped a stage                           | `atry` cannot stop this. Run `atry next <run>` and ask the agent to use the named skill.      |

## Roadmap and known issues

- History and planned work: [ROADMAP.md](ROADMAP.md).
- Known limits: [known-limits.md](specs/60-policy-governance/10-trust-boundaries/known-limits.md).
- Release notes: [GitHub Releases](https://github.com/tranthethang/agent-relay/releases).

## Development

```bash
npm test
npm run check
npm run sync:check
npm run evals
```

CI runs these on macOS, Linux, and Windows. None of them calls a model, so they
do not prove that an agent follows a skill. A nightly workflow samples skill
compliance with real agents. Details are in
[testing.md](specs/90-maintainer/20-testing/testing.md).

## Contributing and support

- Contributor rules: [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
- Maintainer docs: [index.md](specs/90-maintainer/00-index/index.md).
- Questions and bug reports: [GitHub Issues](https://github.com/tranthethang/agent-relay/issues).
- Security reports: [SECURITY.md](SECURITY.md).

## License

GPL-3.0-only. See [LICENSE](LICENSE).
