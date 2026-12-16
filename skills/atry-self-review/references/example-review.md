# Example self-review

`30-self-review/01.md`:

# self

## Findings

- F1: `src/cli/commands.ts:42` prints the lifecycle twice with `--quiet --json`. Fixed.
- F2: The implement report says `--quiet` ignores `--json`. The test shows it does not. Rejected.
- Style only: the name `quietLine` is clear. No code change.

- Q1: What should `--quiet` print when no run is open?
  - a. Print nothing and exit 0.
    The change stays inside the current `status` exit codes.
  - b. Print a reason on stderr and exit 1. Recommended.
    A script can then tell a missing run from an empty line.

## Acceptance

- T1: met

`30-self-review/01.json`:

{ "schema": 1, "kind": "self", "tool": "unknown", "model": "opus", "findings": [ { "id": "F1", "severity": "medium", "file": "src/cli/commands.ts", "line": 42, "status": "fixed", "evidence": "The test printed the lifecycle twice." }, { "id": "F2", "severity": "low", "file": null, "line": null, "status": "rejected", "evidence": "test/status.test.ts asserts one line with --quiet --json." } ], "unverified": [], "open": [ { "q": "What should `--quiet` print when no run is open?", "a": "Print nothing and exit 0.", "b": "Print a reason on stderr and exit 1. Recommended." } ] }
