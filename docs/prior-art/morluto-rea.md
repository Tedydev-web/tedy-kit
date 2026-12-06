---
name: morluto/rea
pinned: https://github.com/morluto/rea/tree/fc5fd502b87675874d65f7742fc7483131c9589b
license: MIT
studied: 2026-12-06
channel: github
domains: governance, testing, guardrails
use-when: you design one-way shrink-only quality ratchets or automated architecture checks that catch undocumented modules and duplicate headings
---

# morluto/rea

Studied on 2026-12-06 at `fc5fd502`. Reverse-engineering CLI and MCP server whose repository verification suite (`scripts/verify/`) enforces shrink-only counted baselines (`compareCountedBaseline` lowering stale entries without ever raising ceilings) and automated documentation coverage checks across every registered module.

## Evidence
- https://github.com/morluto/rea/blob/fc5fd502b87675874d65f7742fc7483131c9589b/scripts/verify/counted-baseline.mjs#L8-L9 "export const compareCountedBaseline = (counts, baseline, shrink) => {"
- https://github.com/morluto/rea/blob/fc5fd502b87675874d65f7742fc7483131c9589b/scripts/verify/counted-baseline.mjs#L33-L35 "export const recordLoweredBaseline = (baselines, key, compared) => {"

## Issues and changelog
- Per-guard baseline files sorted by code unit (`counted-baseline.mjs` lines 40-45) keep independent changes from colliding on a single global debt counter while preventing silent debt growth.

## Lessons
- Enforce full living-spec coverage across `agents`, `hooks`, `trackers`, `deployers`, and duplicate Markdown headings in `kit-ctl.mjs check`: touches `plugin/lib/kit-checks.mjs:240` and `plugin/lib/kit-ctl.mjs:263`; gap closed in ADR 0076; zero runtime cost.
