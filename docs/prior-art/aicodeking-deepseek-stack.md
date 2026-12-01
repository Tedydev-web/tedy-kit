---
name: aicodeking/deepseek-stack
pinned: https://github.com/aicodeking/deepseek-stack/tree/d4f1ebe72e8314c3a0c6135bb82f623c650f7218
license: MIT
studied: 2026-11-18
channel: github
domains: agent-skills
use-when: you write a loop skill (verify, review, plan, unstick) and need concrete round caps, stop conditions and evidence demands
verdict: IMPLEMENTED
stars: 300 (created 2026-10-28)
---

# aicodeking/deepseek-stack

Not archived. 28 prose SKILL.md files plus one PR-watch script; no hook or script enforces any cap, so every loop limit is an instruction only. Contradicts the screen row in one point: ds-plan-loop runs one fresh critique per round but allows two critique rounds, not one. No measurement shows the skills close a cheap-model failure; that framing is README-only.

## Evidence
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-verify-loop/SKILL.md#L24-L26 "The same error appears twice after two different fixes. Switch to ds-unstick now."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-unstick/SKILL.md#L14-L15 "Write the assumption that all of those attempts shared."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-unstick/SKILL.md#L26 "Two rounds of this skill have failed. Stop and report to the user"
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-review-loop/SKILL.md#L26 "A timeout or error is not approval."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-review-loop/SKILL.md#L35 "Four rounds are done, or one item stays disputed after two exchanges."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-ledger/SKILL.md#L13 "Before each step, re-read the goal row and the last ten rows."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-ledger/SKILL.md#L28 "If three rows in a row show no progress toward the goal, stop the run and report."
- https://github.com/aicodeking/deepseek-stack/blob/d4f1ebe72e8314c3a0c6135bb82f623c650f7218/skills/ds-plan-loop/SKILL.md#L27 "You have done 2 critique rounds."

## Issues and changelog
- none (the issues list was empty at study time)

## Lessons
- After two failed fixes, write the one assumption they shared and test it with the cheapest yes/no probe before any third attempt: touches plugin/skills/dev/SKILL.md:36 (at most two fix rounds, then stop and show the output) and KB note on competing hypotheses (index line 31); overlap on the cap, gap on the assumption probe; cost low.
- A reviewer that times out or errors is not an approval: touches plugin/skills/dev/SKILL.md:56 (Done requires every spawned lens to have returned); overlap; cost low.
- An item still disputed after two exchanges goes to the user with both sides in two or three lines each, instead of another round: touches KB note cap-agent-review-rounds-review-new-diff-only (index line 209) and plugin/skills/review-pr/SKILL.md:39 (re-review then next step); overlap on the cap, gap on the dispute rule; cost low.
- A per-run decision ledger whose rows carry an openable pointer (sha, file:line, command) and which stops the run after three rows of no progress: touches docs/adr/0031-settled-decisions-join-the-calibration-ledger-and-reopen-when-their-source-changes.md (cross-session ledger, not per-run); gap; cost low.
