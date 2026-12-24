## Distill manifest

`atry distill <run>` writes `90-distill/manifest.json`. Distill is an export.
It does not close the run and it does not append a stage event. It works in
every run state.

```json
{
  "schema": 1,
  "files": [{ "path": "run.json", "size": 1, "sha256": "<64 hex chars>" }]
}
```

`path` is relative to the run directory and uses `/`. The manifest file itself,
the `locks/` directory, the `90-distill/knowledge/` directory, and temporary
`*.tmp` files are omitted. Every `*.test.log` file is also omitted unless
`atry distill --include-test-logs` asks for it. Files are sorted by path.
Re-running overwrites the manifest. Legacy manifests that already list a
`90-distill/knowledge/*` file still verify those listed entries.

## Distill knowledge

`90-distill/knowledge/` stores extracted run knowledge in `index.json` plus
individual `{type}_{id}_{slug}.md` files. `atry distill source`,
`atry distill knowledge new`, `atry distill knowledge done`, and
`atry distill push` do not append to `events.jsonl`. `atry distill push` records
each agentmemory id in `pushed.json`. Do not edit that file by hand, unless a
failed push names it or the server no longer has a recorded memory.

```json
{
  "schema": 1,
  "runId": "1797400010",
  "items": [
    {
      "id": "01",
      "type": "decision",
      "slug": "exclude-knowledge-from-manifest",
      "title": "Exclude 90-distill/knowledge from manifest",
      "file": "decision_01_exclude-knowledge-from-manifest.md",
      "scope": ["src/core/distill.ts"],
      "origin": "human-decided",
      "evidence": ["10-plan/overview.md"],
      "sha256": "<64 hex chars or null>"
    }
  ]
}
```
