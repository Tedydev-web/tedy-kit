---
name: Leonxlnx/cook
pinned: https://github.com/Leonxlnx/cook/tree/b23cac6fd9439dfddcab61b14808e7bf72549b46
license: MIT
studied: 2026-11-18
channel: github
domains: evals, agent-skills
use-when: Designing a long unattended loop that scores its own output (front-loaded questions, fresh-context critics, calibrating model scores against the user's judgment).
verdict: IMPLEMENTED
stars: 662 (created 2026-10-31)
---

# Leonxlnx/cook

A prose skill for long visual builds (three.js worlds, video, UI matched to references). The README says the skill is "plain Markdown" apart from `scripts/side-by-side.mjs`, an ffmpeg compositor. The screen row's mechanisms are all in the skill text: one intake, a numeric bar per dimension, fresh-context critics, and a calibration offset from the user's estimate. No script computes medians or offsets; the agent does that by following the text.

## Evidence
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/references/intake.md#L3 "One message, every open question, a default for each."
  - note: same line: after this message the agent does not ask again until the run is done.
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/references/target-and-bar.md#L65-L66 "Models rate their own work too high, and critics share some of that bias."
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/references/target-and-bar.md#L66 "log an offset of about minus 25 and subtract it from the critic medians until the user gives a new estimate"
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/references/loop-and-critics.md#L34 "a new subagent with no history, no code, no brief and not your score."
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/references/loop-and-critics.md#L37 "If critics differ by more than 10 points (or 1.0 on a 10-point scale), add another critic."
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/SKILL.md#L56 "Keep measured numbers (a command produced them) apart from eyeballed ones (critic scores)."
- https://github.com/Leonxlnx/cook/blob/b23cac6fd9439dfddcab61b14808e7bf72549b46/SKILL.md#L109 "Done before the floor means the bar was read too low."

## Issues and changelog
- none read (the repository has no issues or PRs at pin)

## Lessons
- When a model scores its own or a peer's work, calibrate against the user's stated judgment and keep raw and calibrated numbers apart: touches plugin/skills/review-pr/references/stack-checks.md:31 (user cuts are recorded as dismissals in the calibration ledger); overlap (kit calibrates by recorded user verdicts, not numeric offsets, and plugin/agents/reviewer.md:40 bans scores outright); cost low.
- Disagreement between independent critics is a signal to add a critic, not to average it away: touches plugin/skills/review-pr/SKILL.md:33 (one reviewer per lens, no redundant reviewer on a disputed finding); gap; cost medium.
- For unattended runs, ask every open question once, up front, each with a default, so the user can answer "defaults" and leave: touches plugin/shared/decision-points.md:8; overlap (kit batches 1-4 questions per call with a recommended option first, but asks at each decision point, not once up front); cost low.
- A critic gets only the artefact and the rubric, never the author's score or history: touches plugin/skills/dev/SKILL.md:40; overlap; cost low.
