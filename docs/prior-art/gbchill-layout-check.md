---
name: gbchill/layout-check
pinned: https://github.com/gbchill/layout-check/tree/0eb8a4e66b0caef201f642ca3200fe1babdbca93
license: MIT
studied: 2026-12-27
channel: github
domains: qa, testing, frontend
use-when: you extend the kit's page check by a new kind of layout fault, or choose the window sizes it measures at
---

# gbchill/layout-check

A skill for coding agents that opens a page at several window sizes, compares positions and sizes the browser reports, and lists what cannot be read or reached. It was read next to the kit's own `ui-layout-check.mjs`; its code was not run.

## Evidence
- https://github.com/gbchill/layout-check/blob/0eb8a4e66b0caef201f642ca3200fe1babdbca93/skills/layout-check/scripts/check.mjs#L34 "The space a page really gets: the screen without the browser's own bars."
- https://github.com/gbchill/layout-check/blob/0eb8a4e66b0caef201f642ca3200fe1babdbca93/skills/layout-check/references/rules.md#L3 "Each one compares positions and sizes the browser reports."
- https://github.com/gbchill/layout-check/blob/0eb8a4e66b0caef201f642ca3200fe1babdbca93/skills/layout-check/references/rules.md#L19 "Scrolled to the very end, a fixed bar still lies over a button"

## Lessons
- A phone is measured at 390x664, not at the 390x844 of its display. Touches `plugin/agents/test-runner.md` and `plugin/shared/ui-craft.md`; gap, closed by ADR 0130.
- Not taken yet: a fixed bar over a button at the end of the scroll, words on words, and a button no scrolling reaches. ADR 0126 left the first two out because bars, badges and sheets overlap on purpose. A trial of such rules on the kit's own pages found the fault on 24 faulty pages and a fault on 2 of about 316 clean ones, but the rules had been adjusted on these same pages.
