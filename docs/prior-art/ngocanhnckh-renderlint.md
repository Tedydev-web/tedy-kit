---
name: ngocanhnckh/renderlint
pinned: https://github.com/ngocanhnckh/renderlint/tree/032076e0982c190c095fa2d4d5017c171fa67c6c
license: MIT
studied: 2026-11-18
channel: github
domains: frontend, guardrails
use-when: you gate an agent's UI work on a rendered check, or design a Stop hook that keeps the agent working until a check passes without trapping it
verdict: IMPLEMENTED
stars: 638 (created 2026-10-25)
---

# ngocanhnckh/renderlint

Not archived; default branch `master`. The runner drives a headless browser over pages, viewports and colour schemes; `renderlint init` writes the workflow into AGENTS.md (and CLAUDE.md) and, unless `--no-hook`, installs a Claude Code Stop hook. So the gate is enforced, not prose only: the hook exits 2 while UI errors remain, re-arms only when UI files changed, gives up after 4 blocks and tells the agent to name the unresolved defects, and ignores its own crashes.

## Evidence
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/runner.js#L1 "Drives a headless browser over pages × viewports × color schemes"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/agent-instructions.js#L13 "Re-run until it reports"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/init.js#L104-L111 "Claude Code Stop hook: Claude can't end its turn while UI errors remain"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/hook.js#L1-L3 "exit code 2 + stderr makes Claude keep"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/hook.js#L73-L75 "A hook must never trap the agent because of renderlint's own failures."
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/hook.js#L91-L94 "if (!input.stop_hook_active) {"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/src/hook.js#L115-L118 "if (state.blocks > MAX_BLOCKS) {"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/test/fixtures.test.js#L1-L6 "Error-level findings must match exactly (no false positives)"
- https://github.com/ngocanhnckh/renderlint/blob/032076e0982c190c095fa2d4d5017c171fa67c6c/AGENTS.md#L6 "Every rule must fire on its defect fixture and stay silent on all clean fixtures."

## Issues and changelog
- https://github.com/ngocanhnckh/renderlint/issues/3 "looks for click listeners on the link and up to 3 parent elements, and it stops before"
  - Broke: `confirmDeadLinks` looked for click listeners only on the link and three parents, so Bootstrap and jQuery handlers delegated to `document` made working links read as dead. Fixed: commit e509350 (per the maintainer's reply) treats a `data-toggle`/`data-bs-toggle` link as live when its target is on the page; the tree now has `test/fixtures/clean/bootstrap-toggle.html`.

## Lessons
- A Stop-hook gate needs a block cap that hands back to the user naming what is left, re-arms only on new changes, and fails open on its own crash: touches plugin/lib/session-hooks.mjs:52 (decision-nudge reads stop_hook_active) and KB notes stop-hook-nudge-with-additional-context (index line 310) and card wangqiqi/planrun (index line 903, loop cap); overlap; cost low.
- Each lint rule gets a defect fixture that must produce exactly its errors and clean fixtures that must stay silent, and a false positive is fixed by adding a clean fixture: touches plugin/lib/draft-lint.mjs:23 (COMMENT_RULES) and the same lesson in the morganlinton/BeautifulRust card; gap; cost low.
- Check rendered UI across widths and dark mode and cite an annotated screenshot per finding: touches plugin/skills/dev/references/running-the-app.md:21 (a screenshot path as evidence; no width or colour-scheme sweep named there); overlap on evidence, gap on the sweep; cost medium.
