# Distill Manifest Export

The distill command (`src/core/distill.ts`) exports an integrity manifest of eligible files in the run directory.

## Command

```bash
atry distill <run> [--include-test-logs]
```

## Behavior

- Traverses regular files within the run directory, excluding `locks/`, `90-distill/knowledge/`, temporary `*.tmp` files, the generated `90-distill/manifest.json`, and every `*.test.log` file.
- `--include-test-logs` adds the `*.test.log` files back. Use it for an explicit export of captured test output.
- Computes the SHA-256 hash and byte size of each file.
- Sorts records alphabetically by normalized relative path.
- Emits JSON with a run header, an event anchor, and one labeled record for each file:

```json
{
  "schema": 1,
  "run": {
    "name": "20261024-1792849354-distill-run-metadata",
    "id": "1792849354",
    "slug": "distill-run-metadata",
    "title": "Distill manifest: run header, file labels, event anchor",
    "base": "<40 hex characters>",
    "head": "<40 hex characters>",
    "lifecycle": "implementing",
    "stage": "implement",
    "closedAt": null,
    "stages": [
      { "stage": "plan", "tool": "claude-code", "model": "claude-sonnet-5-5" },
      { "stage": "implement", "tool": "claude-code", "model": null }
    ]
  },
  "atEvent": { "count": 12, "sha256": "<64 hex characters>" },
  "files": [
    {
      "path": "events.jsonl",
      "size": 1420,
      "sha256": "<64 hex characters>",
      "kind": "events"
    },
    {
      "path": "20-implement/T1.md",
      "size": 640,
      "sha256": "<64 hex characters>",
      "kind": "implement-report",
      "stage": "implement",
      "task": "T1"
    }
  ]
}
```

- Can be executed at any lifecycle stage without modifying run state.

## Verify

```bash
atry distill verify <run>
```

- Read `90-distill/manifest.json`. Do not write that file.
- Recompute the byte size and the SHA-256 of each listed file.
- Walk the run directory with the same filter as `atry distill`. Skip `90-distill/manifest.json` and `90-distill/knowledge/`.
- Report each remaining path that the manifest does not name as `extra: <path>`.
- Skip a `*.test.log` that the manifest does not name. Verify a `*.test.log` that the manifest names. Verify any `90-distill/knowledge/*` entry if a legacy manifest already lists it.
- When the manifest has `atEvent`, read the raw event lines. The manifest is stale when three checks pass:
  - The first bytes of `events.jsonl` still match the size and hash of its manifest record.
  - More than `atEvent.count` lines exist.
  - Line `count` hashes to `atEvent.sha256`.
- On a stale manifest, report `events.jsonl` and `run.json` under `stale` instead of `mismatched`. Report `newEvents`, the number of lines after `count`.
- When an earlier line changed, line `count` does not hash to `atEvent.sha256`, or the log has fewer lines, keep `events.jsonl` under `mismatched`.
- A missing `events.jsonl` stays under `missing`, and `newEvents` is 0.
- A manifest without `atEvent` never reports `stale`.
- Exit 0 when every file matches and no extra file exists.
- Exit 1 when a file is missing, the size or hash differs, an extra file exists, or the manifest is stale. Name each path.
- Exit 3 when the manifest is missing.
- Text output prints `stale: yes` and `new events: <n>` after the `files` line, then `stale: <path>` for each stale path.
- `--json` keeps `schema` 1. The object includes `ok`, `files`, `missing`, `mismatched`, `extra`, `stale`, and `newEvents`.

## Fields

`schema` stays `1`. Each new field is additive and does not change an old field. `atry distill` always writes the new fields. A manifest without them still verifies.

### Run header

| Key         | Source                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| `name`      | The run directory name.                                                                                       |
| `id`        | `run.json` `id`.                                                                                              |
| `slug`      | `run.json` `slug`.                                                                                            |
| `title`     | `run.json` `title`.                                                                                           |
| `base`      | `run.json` `base`.                                                                                            |
| `head`      | `git rev-parse HEAD` in the git root of the repository that contains `.agent-relay/`. `null` when that fails. |
| `lifecycle` | `run.json` `state.lifecycle`.                                                                                 |
| `stage`     | `run.json` `state.stage`.                                                                                     |
| `closedAt`  | The `ts` of the `closed` event, else of the `abandoned` event. `null` when neither exists.                    |
| `stages`    | One `{ stage, tool, model }` for each `started` event, in file order. `model` is `null` when absent.          |

`stages` keeps every review round, so two self-review rounds give two `self-review` entries.

### Event anchor

`atEvent.count` is the number of lines in `events.jsonl`. `atEvent.sha256` is the SHA-256 of the last raw line. It is the value the next event stores as `prev`. An empty log hashes the empty string.

### Reviews

`reviews` is an optional array of review summaries sorted by `path` (`30-self-review/*.json`, `40-cross-review/*.json`). Each entry includes `path`, `kind`, `tool`, `model`, `findings` (including `settled` and `escalated` statuses), and `unverified` (defaulted to `[]` for legacy review files that omit it). Older manifests without `reviews` still verify.

### File labels

Each file record has `kind`. It has `stage` and `task` when they apply. The first matching row wins. A path that matches no row gets `kind: "other"`.

| Path                           | `kind`             | `stage`        | `task` |
| ------------------------------ | ------------------ | -------------- | ------ |
| `events.jsonl`                 | `events`           | none           | none   |
| `run.json`                     | `run-cache`        | none           | none   |
| `10-plan/overview.md`          | `plan-overview`    | `plan`         | none   |
| `10-plan/tasks.input.json`     | `plan-tasks-input` | `plan`         | none   |
| `10-plan/index.json`           | `plan-index`       | `plan`         | none   |
| `10-plan/T<n>.md`              | `plan-task`        | `plan`         | `T<n>` |
| `20-implement/T<n>.md`         | `implement-report` | `implement`    | `T<n>` |
| `30-self-review/<NN>.md`       | `review-notes`     | `self-review`  | none   |
| `30-self-review/<NN>.json`     | `review-result`    | `self-review`  | none   |
| `30-self-review/<NN>.test.log` | `test-log`         | `self-review`  | none   |
| `40-cross-review/` same shapes | same kinds         | `cross-review` | none   |
| any other path                 | `other`            | none           | none   |

## Knowledge Export

`90-distill/knowledge/` stores structured knowledge extracted from a run without mutating `events.jsonl` or invalidating `90-distill/manifest.json`.

### Commands

```bash
atry distill source <run>
atry distill knowledge new <run> --type <decision|lesson|gotcha> --slug <slug> --title <title> --evidence <ref...> [--scope <path...>] [--tag <tag...>] [--supersedes <ref...>]
atry distill knowledge done <run>
```

- `atry distill source <run>`: Collects plan, implement reports, review findings, candidate `scope` paths, `ruleFiles` (sorted repo-relative paths of detected root rule files `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `CONTRIBUTING.md`, without file contents), and derived `origin` metadata across all run lifecycles (including `planned` and `abandoned`).
- `atry distill knowledge new <run>`: Allocates the next global 2-digit `id` (`max(existing) + 1`), rejects duplicate `(type, slug)` pairs, validates `--evidence` refs, derives `origin` from verified refs against `events.jsonl` and review JSON, validates and deduplicates optional `--tag` and `--supersedes` values, atomically scaffolds/appends `90-distill/knowledge/index.json`, and creates `{type}_{id}_{slug}.md`.
- `atry distill knowledge done <run>`: Validates `90-distill/knowledge/index.json`, verifies every referenced `.md` file exists under `90-distill/knowledge/` with non-empty non-placeholder content, rejects orphan `.md` files in `90-distill/knowledge/`, and writes each file's `sha256` into `index.json`.

### Evidence Validation and Origin Derivation

Each `--evidence` entry is validated before writing the scaffold or `index.json`:

- A run artifact ref (such as `10-plan/overview.md`, `20-implement/T1.md`, or `30-self-review/01.json`) must resolve under the run directory (path traversal is rejected) and exist as a regular file.
- A review ref with a `#<id>` fragment (such as `30-self-review/01.json#F1`) must match an existing finding `id` in that review JSON.
- `events.jsonl#<action-or-ref>` must match at least one event in `events.jsonl` whose `action` or `ref` equals the fragment; empty fragments (such as `events.jsonl#`) are rejected.
- Any missing or invalid ref fails with a validation error (`RelayError` code `"validation"`, exit code `2`) at field path `evidence[<i>]`.

`origin` is derived from verified `--evidence` refs in priority order:

- `human-decided`: Assigned only when an `--evidence` ref matches a recorded human decision event (`decided`, `approved`, `waived`, or `abandoned`) in `events.jsonl` (including `events.jsonl` when at least one such event exists, or `events.jsonl#<action-or-ref>` matching such an event) or an approved plan artifact (`10-plan/overview.md` or `10-plan/index.json` when `plan` `approved` is recorded). Passing `events.jsonl` on a run with no human decision event does not produce `human-decided`.
- `review-confirmed`: Assigned when an `--evidence` ref targets an existing review JSON file and no ref qualifies as `human-decided`.
- `agent-claimed`: Fallback when neither `human-decided` nor `review-confirmed` applies.

### Knowledge Index Schema

`90-distill/knowledge/index.json` keeps strict validation (`schema: 1`, `runId`, and `items[]`) with optional top-level project identity fields populated on creation and preserved (filling only missing fields) on append. Legacy `index.json` files that omit the optional top-level fields remain valid. `90-distill/manifest.json` is unchanged. The index does not record a lifecycle `status`.

Top-level fields:

| Field        | Type / Format                  | Notes                                                                                                     |
| ------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `schema`     | `1`                            | Schema version literal.                                                                                   |
| `runId`      | non-empty string               | The run's `id`.                                                                                           |
| `repo`       | non-empty string, optional     | Normalized `owner/name` from `git remote get-url origin` (HTTPS, SSH, `ssh://`), or `basename(repoRoot)`. |
| `baseCommit` | non-empty string, optional     | Populated from `run.json` `base`.                                                                         |
| `createdAt`  | non-empty ISO string, optional | Index creation timestamp; preserved when appending items.                                                 |
| `items`      | `KnowledgeItem[]`              | Ordered list of knowledge item entries.                                                                   |

Item fields:

| Field        | Type / Format                                            | Notes                                                           |
| ------------ | -------------------------------------------------------- | --------------------------------------------------------------- |
| `id`         | 2-digit string (`01`, `02`, ...)                         | Global sequence computed via `max(existing) + 1`.               |
| `type`       | `decision` \| `lesson` \| `gotcha`                       | Knowledge category.                                             |
| `slug`       | `^[a-z0-9]+(-[a-z0-9]+)*$`                               | Unique per `type`.                                              |
| `title`      | non-empty string                                         | Human-readable title.                                           |
| `file`       | `{type}_{id}_{slug}.md`                                  | Relative filename inside `90-distill/knowledge/`.               |
| `scope`      | `string[]`                                               | Repo-relative paths validated or derived from run artifacts.    |
| `origin`     | `human-decided` \| `review-confirmed` \| `agent-claimed` | Derived from verified `--evidence` refs.                        |
| `evidence`   | `string[]`                                               | Non-empty list of run artifact or event references.             |
| `tags`       | `string[]` (`^[a-z0-9]+(-[a-z0-9]+)*$`), optional        | Lowercase kebab-case domain tags; omitted when empty.           |
| `supersedes` | `string[]` (`<runId>/<type>_<id>_<slug>`), optional      | Directional refs to superseded items; omitted when empty.       |
| `sha256`     | 64-hex string or `null`                                  | `null` on scaffold; populated by `atry distill knowledge done`. |

## Push to agentmemory

```bash
atry distill push <run> --item <id>...
```

`src/core/distill-push.ts` sends the selected items to an [agentmemory](https://github.com/rohitg00/agentmemory) server. The push is optional. No other `atry` command needs the server. `specs/90-maintainer/40-security/security.md` describes the URL and secret rules.

### Checks before the first request

- `--item` is required and repeatable. A repeated id counts once.
- An item needs a recorded `sha256`, a file that matches it, and content that is not a placeholder. Run `atry distill knowledge done` after an edit.
- One bad item stops the whole push, and no request is sent.

### Field mapping

| agentmemory field | Source                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| `content`         | The item text without the first `# `, then one line with run id, item, `origin`, and `baseCommit` |
| `type`            | `decision` to `architecture`, `gotcha` to `bug`, `lesson` to `workflow`                           |
| `files`           | `scope`                                                                                           |
| `concepts`        | `tags`, or an empty list                                                                          |
| `project`         | `AGENTMEMORY_PROJECT_NAME`, or the directory name of the main repository                          |

- From a linked worktree, `project` is still the main repository name. A submodule or a separate git directory uses its own top level. `project` does not use `repo` from `index.json`.
- `supersedes` is not sent. The older memory stays in the store.
- The server can replace an existing memory on `POST /agentmemory/remember`. In agentmemory 0.9.39, a new memory supersedes a memory in the same scope when their word similarity is above 0.7. The status is still `created`. When the replaced memory is also in `pushed.json`, a later update of that item stops with 409 (`not_latest`).
- An update sends `content` only. The server keeps the old `files` and `concepts`.

### Push state

`90-distill/knowledge/pushed.json` has a strict schema:

```json
{
  "schema": 1,
  "entries": [
    {
      "server": "http://localhost:3111",
      "item": "01",
      "memoryId": "mem_example",
      "sha256": "<64 hex chars>",
      "pushedAt": "2026-12-24T07:00:00.000Z"
    }
  ]
}
```

One entry exists for each `server` origin and `item` pair. The file does not hold the secret. An invalid file is refused and stays unchanged.

| Entry for this server | Request                      | Status      |
| --------------------- | ---------------------------- | ----------- |
| None                  | `POST /agentmemory/remember` | `created`   |
| Same `sha256`         | None                         | `unchanged` |
| Different `sha256`    | `POST /agentmemory/evolve`   | `updated`   |

When the server answers `/evolve` with the code `unchanged`, the entry gets the new `sha256` and the status is `unchanged`.

For the same `sha256`, the command trusts the entry and does not ask the server. An origin such as `http://localhost:3111` does not identify one machine. When you commit `.agent-relay/`, a clone on another machine reports `unchanged` for an item that its own server never received. The same happens after the memory is deleted or the store is reset. Remove the entry from `pushed.json` to push that item again.

### Failures

- The command stops at the first failed item. It writes `pushed.json` after each item, so earlier results stay recorded.
- The command does not retry. After a timeout, a lost connection, or an unreadable response, the error says that the write may have succeeded.
- When `/evolve` returns 404 (`not_found`) or 409 (`not_latest`), the push stops and names `pushed.json`. It does not create a replacement memory. Check the memory on the server, then correct or remove that entry.
- When the server stored a memory but `pushed.json` was not written, the error has the memory id.
- Two pushes of different items can run at the same time. Each write to `pushed.json` takes the run lock and keeps the other entries. Do not push the same item twice at the same time. The lock does not cover the request, so the server can store two memories.
