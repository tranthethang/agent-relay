# Critique lenses

Apply these five lenses after framing the goal and reading context. Follow the posture rules in `references/writing.md`.

## 1. YAGNI and simplicity

- Ask what can be removed or deferred without breaking the goal.
- Flag new abstractions, flags, or config knobs that lack a current caller.

## 2. Migration and backward compatibility

- Check whether existing files, schemas, or CLI flags keep working.
- Flag breaking changes that lack a migration path or explicit waiver.

## 3. Failure modes and edge cases

- Trace empty inputs, partial state, interruptions, and invalid arguments.
- Check whether errors fail loudly with actionable messages.

## 4. Security and trust boundaries

- Check untrusted inputs, shell boundaries, file paths, and permission checks.
- Flag any claim or state transition that bypasses verification.

## 5. Long-term maintenance

- Check who maintains the new surface and what tests pin it.
- Flag duplicated rules or specs that can drift out of sync.
