---
name: backnotprop/pstack
pinned: https://github.com/backnotprop/pstack/tree/0ee0b4e6e8f38209605c4c01c94259304b45fd5d
license: MIT
studied: 2026-12-06
channel: github
domains: governance, testing, guardrails
use-when: you turn recurring agent mistakes into architectural or lint invariants instead of piling up prompt prose
---

# backnotprop/pstack

Studied on 2026-12-06 at `0ee0b4e6`. Skill suite whose `/correct` workflow ranks mistake remediation strictly by enforcement strength: architecture first, types/linters second, behavior tests third, and prose rules last only for genuine judgment calls.

## Evidence
- https://github.com/backnotprop/pstack/blob/0ee0b4e6e8f38209605c4c01c94259304b45fd5d/skills/correct/SKILL.md#L19-L22 "1. **Eliminate it with architecture.**"

## Issues and changelog
- Agents see only the files they open and take the shortest path that passes checks, so prose prohibitions fail whenever an inline suppression pragma (`@ts-ignore`, `eslint-disable`, `biome-ignore`, `# noqa`) silences the compiler or linter.

## Lessons
- Flag newly added type/lint suppression pragmas (`@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `biome-ignore`, `# type: ignore`, `# noqa`) in production diffs mechanically via `weakened-tests.mjs`: touches `plugin/lib/weakened-tests.mjs:140`; gap closed in ADR 0076; low cost.
