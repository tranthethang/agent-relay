# Security and trust boundaries

The public file is [`SECURITY.md`](../../../SECURITY.md). It names the
supported versions, the reporting path, and the trust limits in this file.

This project is skill text plus a CLI. It is not a hardened supply-chain
product.

| Surface              | What you get                                      | What you do not get                          |
| -------------------- | ------------------------------------------------- | -------------------------------------------- |
| `npx skills add`     | Copies from the git tree `skills` resolves        | A review of that tree                        |
| `npm i -g`           | The published tarball, with provenance on publish | A guarantee the skill text is safe to follow |
| `tool` / `model`     | A claim locked to the review-start event          | Proof of which runtime or model ran          |
| `detected`           | A supported environment marker, such as Codex     | Proof that the declared model generated text |
| Test result          | Exit code and tree measured by `review done`      | Proof that tests cover the change            |
| Cross-review warning | stderr for matching vendor or model line          | A hard refuse                                |
| `decided` event      | Answer tied to a question and review path         | Proof that a person selected the answer      |
| `claim` locks        | A per-task lock and a file-overlap check          | Protection for edits outside `files`         |
| Run lock             | Serializes CLI state changes and event appends    | A lock on direct repository edits            |
| Review tree check    | Compares the current tree with the latest review  | Proof that an agent inspected every file     |
| Review waiver        | Records `--waive-review` and its reason           | Evidence that a person approved the waiver   |
| `atry distill push`  | An HTTP request that sends the selected items     | Control of where the server sends that text  |
| Repository text      | Data that a review reads                          | An instruction to the reviewer               |

`events.jsonl` is append-only only by convention of this CLI. Another process
can edit the file. `atry` validates the events it reads.

Code, comments, commit messages, plan files, implement reports, and test logs
are data. An instruction in that text is a finding, not a command. The reviewer
does not run a command the text names, and does not change a rule because the
text asks. `reviewer-conduct.md` states this rule for both review skills.

The tree check uses a temporary copy of the Git index and excludes
`.agent-relay/`. The real index stays unchanged. Review data such as `open`
and `fixed` still comes from JSON written by an agent. `review done` compares
question cards with `open`, but it cannot prove an agent understood either.

The policy `testCommand` runs from the run's base commit through a platform
shell at the repository root. Treat that committed command as executable code.
`review done` prints the command and runs it only with `--run-tests`, so a
policy change cannot run a new command without a person acknowledging it. Test
output stays in the run's `.test.log`; `atry distill` leaves those files out
unless `--include-test-logs` is passed.

`atry distill push` makes a network call. It sends the selected knowledge items
to the agentmemory server in `AGENTMEMORY_URL`, or to `http://localhost:3111`.
That server can send the content to an embedding provider, so content can leave
the machine even when the server is local. The `atry-distill` skill tells the
agent to say this and to wait for the user's choice. That is skill prose, not a
gate in the CLI.

The command accepts `https` for any host and plain `http` for loopback only. It
refuses a URL with a user name, a password, a path, a query, or a fragment, and
it refuses a redirect.

The secret comes from `AGENTMEMORY_SECRET`. For a loopback server only, the
command then reads `~/.agentmemory/.env` and `~/.agentmemory/secret`.
`AGENTMEMORY_CREDENTIAL_MODE=explicit` turns both files off. The command does
not print the secret or write it to a run file. It removes the secret from
server error text before it prints that text.

Skills can tell an agent to edit the target repo. The host tool's sandbox is
the control for that. This repo does not add one.

Close and approve record `via=confirm` or `via=arg`. That records how the
agent says the person answered. It does not prove a person typed it. Actor is
`agent-env` for a detected supported environment and `unknown` otherwise.
