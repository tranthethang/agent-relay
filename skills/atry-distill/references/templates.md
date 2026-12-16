# Knowledge templates

Write each confirmed item in `90-distill/knowledge/{type}_{id}_{slug}.md`.
Match the `# <Title>` heading to `title` in `90-distill/knowledge/index.json`.
Keep each knowledge file concise and under 30 lines.
Remove the `<!-- TODO: ... -->` placeholder before running `atry distill knowledge done`.
Follow `references/writing.md` for every sentence.

## Decision

```markdown
# <Title>

## Context

- <Present-tense constraint or problem; cite a repo rule file only for an explicit exception>

## Decision

- <Present-tense invariant or chosen rule>

## Rejected

- <Optional: excluded alternative and why; omit this section when none exists>

## Consequences

- <Trade-off, follow-up, or scope affected>

## Evidence

- `<run-artifact-or-commit-ref>`: <run-specific history that supports this decision>
```

## Lesson

```markdown
# <Title>

## Context

- <Condition or boundary where this rule applies>

## Lesson

- <Present-tense reusable rule for future runs>

## Application

- <When to apply or skip this rule>

## Evidence

- `<run-artifact-or-commit-ref>`: <run-specific history that supports this lesson>
```

## Gotcha

```markdown
# <Title>

## Symptom

- <Present-tense observable failure, trap, or surprising behavior>

## Cause

- <Present-tense underlying condition that triggers it>

## Avoidance

- <Concrete check or guard that prevents it>

## Evidence

- `<run-artifact-or-commit-ref>`: <run-specific history that supports this gotcha>
```
