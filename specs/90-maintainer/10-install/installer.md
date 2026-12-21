# Install

Install the CLI from npm and the nine skill bundles with `npx skills add`:

```bash
npm i -g @tranthethang/agent-relay@latest
npx skills add tranthethang/agent-relay -g --copy
```

The `atry skills` subcommand (`install` and `status`) has been removed. Skill
installation lives exclusively in `npx skills add`. `atry preflight --requires`
is the compatibility check between installed skills and the `atry` CLI.

The release sets the package version before the build. A post-publish job
installs the published tarball into a temporary prefix and checks `atry
version` and `atry preflight --requires`. Upgrade the CLI with `npm i -g` and
reinstall the skills with `npx skills add` when updating.

`atry doctor` checks Node 22, git, the CLI version, the policy file, `atry` on
`PATH`, and the version that `PATH` reports. It fails when `PATH` runs a
different base version from the running CLI. It does not check installed skill
directories.

| Tool        | `skills` agent id | Default skill directory    |
| ----------- | ----------------- | -------------------------- |
| Cowork      | `cowork`          | `~/.agents/skills/<name>/` |
| Cursor      | `cursor`          | `~/.agents/skills/<name>/` |
| Codex       | `codex`           | `~/.agents/skills/<name>/` |
| Antigravity | `antigravity`     | `~/.agents/skills/<name>/` |
| Claude Code | `claude-code`     | `~/.claude/skills/<name>/` |
| Kiro        | `kiro-cli`        | `~/.kiro/skills/<name>/`   |

`skills add` copies `skills/*/SKILL.md` and `references/` into tool skill
directories. `--copy` avoids symlinks. `-g` writes under the user home.
Because the bundles follow the standard Agent Skills format, `npx skills add`
supports all platforms and agents targeted by `skills`.

Cursor, Codex, and Antigravity share one directory because those agents use
the universal `.agents/skills` layout. Cowork reads that layout too. Claude
Code and Kiro get their own copies.

## Install deadlocks and upgrades

- An `@latest` tag that still points at an older release cannot satisfy a
  bundle floor. Install the version that `atry preflight` prints, by name. Do not lower
  `requires-atry` to clear the error.
- To refresh installed skills after an upgrade, rerun
  `npx skills add tranthethang/agent-relay -g --copy`.
- `atry doctor` compares the running CLI with the `atry` on `PATH`. If
  `path-version` fails, the shell runs a different base version from the one
  you upgraded. Put the intended `atry` first on `PATH`, then rerun
  `atry doctor`.

`npm i -g` installs the `atry` binary from `dist/atry.js`. It requires
Node.js 22 or newer.

There is no `install.sh` and no migration from an older `~/.agent-relay`
tree. Remove an old skill directory by hand or with `skills remove`.

A local check uses the repo path:

```bash
npx skills add /path/to/agent-relay -g --copy -y --json \
  -a cursor -a claude-code -a codex -a antigravity -a kiro-cli
```

Set `HOME` (and `USERPROFILE` on Windows) when the check must not touch the
real home directory.

## Dev build

`npm run build` writes `dist/atry.js` and `dist/package.json`. Because
`package.json` in git stays at `0.0.0`, the build writes a `-dev` version there.
`node dist/atry.js version` prints that value and a `dev build` marker.
`node dist/atry.js preflight` refuses a dev build and prints the install
command, unless `ATRY_DEV=1` is set or `--allow-dev` is passed. The `atry`
binary on `PATH` does not read this build. The release workflow sets a real
version before the build, so a published package reports that version and no
marker. Use `--allow-dev` or `ATRY_DEV=1` only for a local build. Do not use a
dev build for a real run.
