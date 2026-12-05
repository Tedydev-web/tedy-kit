---
name: backnotprop/plannotator
pinned: https://github.com/backnotprop/plannotator/tree/e2c6e4acdd5992d7796c68fae478d8114067ef0a
license: NOASSERTION
studied: 2026-12-05
channel: github
domains: agent-skills, platform, frontend
use-when: you build human-in-the-loop plan or diff review surfaces that work cleanly across local files, SSH, containers, and multi-host coding agents
---

# backnotprop/plannotator

Studied on 2026-12-05 at `e2c6e4ac` (architectural study only; zero code copied due to custom license) while designing `plugin/lib/studio.mjs` (`tedy studio canvas`). `plannotator`'s `ADR 007` models guided review export as a pure `(snapshot) -> HTML` function runnable directly from `file://` without requiring a persistent background daemon.

## Evidence
- https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."

## Issues and changelog
- https://github.com/backnotprop/plannotator/issues/1134 "Two small gaps make a running Plannotator session hard to reach."
  - Broke: loopback HTTP review servers require port forwarding and session lifetime coupling that break across containers, remote SSH, or closed agent turns, motivating pure static HTML export.

## Lessons
- Generate self-contained `(markdown) -> HTML` decision canvases (`file://` compatible, zero CDN, zero background server) with block-level Click-to-Annotate and 1-click structured Markdown clipboard export: touches `plugin/lib/studio-render.mjs:75` and `plugin/lib/studio.mjs:40`; gap closed in ADR 0072; zero daemon overhead.
