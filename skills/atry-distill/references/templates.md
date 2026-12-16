# Knowledge templates

Write each confirmed item in `90-distill/knowledge/{type}_{id}_{slug}.md`.
Match the `# <Title>` heading to `title` in `90-distill/knowledge/index.json`.
Remove the `<!-- TODO: ... -->` placeholder before running `atry distill knowledge done`.
Follow `references/writing.md` for every sentence.

## Decision

```markdown
# <Title>

## Context

- <Problem or constraint that required a choice>

## Decision

- <Chosen approach and rejected alternative>

## Consequences

- <Trade-off, follow-up, or scope affected>

## Evidence

- `<run-artifact-or-commit-ref>`: <what it supports>
```

## Lesson

```markdown
# <Title>

## Context

- <Situation where the pattern or mistake appeared>

## Lesson

- <Reusable rule for future runs>

## Application

- <When to apply or skip this rule>

## Evidence

- `<run-artifact-or-commit-ref>`: <what it supports>
```

## Gotcha

```markdown
# <Title>

## Symptom

- <Observable failure, trap, or surprising behavior>

## Cause

- <Underlying condition that triggers it>

## Avoidance

- <Concrete check or guard to prevent it>

## Evidence

- `<run-artifact-or-commit-ref>`: <what it supports>
```
