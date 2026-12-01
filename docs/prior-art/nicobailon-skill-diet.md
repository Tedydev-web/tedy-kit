---
name: nicobailon/skill-diet
pinned: https://github.com/nicobailon/skill-diet/tree/b93e14766ef327e2ff1b1d44f93027fb654e880b
license: MIT
studied: 2026-11-18
channel: github
domains: agent-skills, evals
use-when: you shrink or edit a SKILL.md and need a size budget plus a before/after eval gate, or a skill works worse on another model
verdict: PARTIAL
stars: 260 (created 2026-10-24)
---

# nicobailon/skill-diet

Not archived. Implemented: the editing ladder, a size budget tied to the last diet commit, an eval runner (`scripts/eval.mjs`) that runs versions per task and scores them, and skill-model-gap's per-model fix-then-harm-check flow. Partial against the screen row: the gate is a two-standard-error drop test plus a per-task MISS, not "no drop"; PR #28 rewrote the README and guide to say so. The "70-80% of the tokens" claim is README-only: the tree (18 files) holds no results.

## Evidence
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-diet/scripts/eval.mjs#L350-L357 "A change within two standard errors is noise at these run counts; a bigger drop is a worse skill."
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-diet/scripts/eval.mjs#L281 "concat((res.calls ?? []).map((c) => c.command)"
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-diet/SKILL.md#L27 "Prose is for judgment calls."
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-diet/SKILL.md#L35 "When it is over 10% larger than at its last diet commit, or one idea appears in two places, do a full diet."
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-model-gap/SKILL.md#L47 "**Hurts no one:**"
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/skills/skill-model-gap/SKILL.md#L52-L54 "## 4. Held-back, once"
- https://github.com/nicobailon/skill-diet/blob/b93e14766ef327e2ff1b1d44f93027fb654e880b/README.md#L9 "a diet has cut 70–80% of the tokens with no drop in test results"

## Issues and changelog
- https://github.com/nicobailon/skill-diet/issues/22 "That matters most when an agent runs a diet unattended and ships on exit 0"
  - Broke: `score` exited 0 with zero runs or a missing version; `must_not` checked only fenced code in the answer, so a run that executed `rm -rf build` passed; a fixture path containing the skill name raised a leak warning; "at least as well" was really a significance test. Fixed: PR #28 (next line) matches `must_not` against every executed command, narrows the leak match to installed skill copies, fails on uneven run counts per task, and reworded the docs to say the gate catches drops rather than proving non-inferiority.
- https://github.com/nicobailon/skill-diet/pull/28 "and issue #22 found ways that exit code could be wrong"

## Lessons
- Budget a skill's size against its last diet commit (over 10% growth or one idea in two places triggers a full diet) beside a flat cap: touches plugin/tests/skill-size.test.mjs:8-12 (flat 9,000-character cap only) and KB card garrytan/gstack (index line 82, size ratchet beside a flat cap); overlap on the cap, gap on the ratchet; cost low.
- A gate that an agent ships on unattended must fail on missing or uneven runs and must check banned patterns against executed commands, not only the final text: touches plugin/shared/scripted-checks.md:16 (a run that executed 0 tests is not green) and KB note grade-agent-claims-against-tool-output (index line 48); overlap; cost low.
- Fix a skill below the skill first (clearer tool error, check or test), and keep prose for judgement calls: touches KB note at index line 242 (put an always-true rule into a check that runs); overlap; cost low.
- Close a model gap with one change at a time, then a harm check on every other model, then one held-back run: touches docs/adr/0011-kit-development-standard-canon.md:29 (per-rule ablation archived with the pressure runner) and KB note agent-rules-decay-ablate-each-model-generation (index line 256); gap; cost high.
