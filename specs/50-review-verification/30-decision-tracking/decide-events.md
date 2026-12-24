# Question Decisions & Reconciliation

When humans or agents resolve an open question raised in a review, the decision is formally committed via `atry review decide` (`src/core/decide.ts`).

## Command Interface

```bash
atry review decide <run> <question> <answer>
```

Example:

```bash
atry review decide 1792385260 Q1 b
```

## Behavior

- Validates that the question identifier (e.g. `Q1`) exists in the latest review's `open` questions list.
- Appends an event with `action: "decided"`, `question`, `answer`, and `ref` (the review JSON path).
- `atry next` recommends `review decide` for the first question of the latest completed review that has no `decided` event.
- `atry close` treats a question as resolved when a `decided` event has the same `ref` and `question`.
