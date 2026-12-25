---
name: ishizakahiroshi/docsweep
pinned: https://github.com/ishizakahiroshi/docsweep/tree/3b78cada891e81469fa9071664c3a02af5b089c5
license: MIT
studied: 2026-12-25
channel: github
domains: governance, agent-skills
use-when: you decide how files that coding agents leave behind are sorted, archived or listed over several projects
---

# ishizakahiroshi/docsweep

Studied on 2026-12-25 at `3b78cada` (Japanese README only; no stars, one author). The closest tool found to the problem of agent-made plan, bugfix and pending files that pile up.

## Evidence
- https://github.com/ishizakahiroshi/docsweep/blob/3b78cada891e81469fa9071664c3a02af5b089c5/README.md#L9 "複数プロジェクトを横断 INDEX で一望できます"
  - note: one index over several projects; finished files move to each project's `archive/`, stale ones are flagged

## Issues and changelog
- Not read; nothing here was run.

## Lessons
- It reads a status label that the agent writes into the title of each file. That label is the step an agent forgets, so the kit moves a file when the publisher confirms it instead: touches `plugin/lib/publish-batch.mjs`; gap closed in ADR 0119.
