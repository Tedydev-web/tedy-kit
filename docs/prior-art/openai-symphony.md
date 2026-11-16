---
name: openai/symphony
pinned: https://github.com/openai/symphony/tree/be10a1b79df723d6d7612b5651c8522704dafb2e
license: Apache-2.0
studied: 2026-11-16
channel: github
domains: agent-skills, product-pm
use-when: an agent workflow reads and moves work items in a tracker the project chooses
---

# openai/symphony

An agent orchestrator spec with an Elixir reference implementation. `tracker.kind` selects one adapter from a registry (asana, github, gitlab, jira, linear, memory); the shared tracker boundary is kept small on purpose, and an in-memory adapter serves tests.

## Evidence
- https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md#L1181 "The issue tracker boundary is deliberately small: a portable read kernel for scheduling plus"
- https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/elixir/lib/symphony_elixir/tracker/memory.ex#L3 "In-memory tracker adapter used for tests and local development."

## Lessons
- Keep the port to what the core calls, and let each adapter own its writes; do not force every tracker into one CRUD surface. Touches plugin/shared/tracker-contract.md; taken: required and optional commands instead of "implements every command".
- A fake adapter in tests is the proof that a new tracker fits. Touches plugin/tests/fake-tracker-for-tests.mjs; taken.
