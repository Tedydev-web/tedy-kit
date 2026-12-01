---
name: MiniMax-AI/mcode-stack
pinned: https://github.com/MiniMax-AI/mcode-stack/tree/0db1b4fb3b6270e173080d87b72c28516b299ddd
license: MIT
studied: 2026-11-18
channel: github
domains: agent-skills, qa
use-when: Tuning how review findings are allowed to block (evidence ladder, refuting verifier, round cap) or writing a checklist skill about subagent splits, long commands or per-turn context.
verdict: IMPLEMENTED
stars: 726 (created 2026-10-28)
---

# MiniMax-AI/mcode-stack

One marketplace with per-person stacks (ronny, jiachen, req-tpm, youfang). The screen row (checklists for subagent splits, long commands, per-turn context) holds: ronny's `checklists/` and `skills/` are plain prose skills, which is all the README claims. The stronger find goes beyond the screen row: jiachen's `ci/` is a tested PR-review pipeline (lenses, a refuting verifier, a deterministic verdict). The `engineering-*` skills are CC-BY 3.0 adaptations and are not quoted here.

## Evidence
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/jiachen/ci/core/verdict.mjs#L7-L12 "return level >= 4 || (level >= 3 && finding.verifier === 'confirmed');"
  - note: only P0/P1, introduced by the PR, with evidence level 4, or level 3 plus a verifier confirm, can block.
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/jiachen/ci/core/verdict.mjs#L17-L24 "if (consecutiveBlocking >= 3) verdict = 'needs_human';"
  - note: a round with unfinished lenses cannot pass either; it also goes to needs_human.
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/jiachen/ci/core/verdict.mjs#L28-L32 "path, line and symbol is the same spot, so the summary keeps one copy"
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/jiachen/skills/pr-review/references/evidence-ladder.md#L7 "Can block once an independent verifier confirms it."
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/jiachen/ci/prompts/verify.md#L1 "Try to refute each one."
  - note: line 3 maps a candidate it cannot confirm from code to `uncertain`, which does not block.
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/ronny/skills/independent-review/SKILL.md#L29 "If the requirement is missing, stop and ask for it."
  - note: the reviewer gets exactly diff, requirement and test output; never the author's conversation or self-assessment (lines 15-27).
- https://github.com/MiniMax-AI/mcode-stack/blob/0db1b4fb3b6270e173080d87b72c28516b299ddd/stacks/ronny/checklists/long-command.md#L7 "Compared with the cache lifetime of your model service, is there enough margin?"

## Issues and changelog
- https://github.com/MiniMax-AI/mcode-stack/pull/15 "a verifier pass that tries to refute every P0/P1, a verdict decided by a script"
  - Broke: nothing reported; this PR adds the review pipeline with its tests. Fixed: n/a.

## Lessons
- Gate blocking on how a finding was proven, not on a label: a traced failure path blocks only after a separate refute-minded verifier confirms it, and an unconfirmable one becomes a question: touches plugin/skills/review-pr/SKILL.md:33 (main session re-checks CONFIRMED findings itself and drops only what code disproves) and plugin/agents/reviewer.md:36; gap; cost medium.
- Cap re-review loops deterministically and hand the PR to a person after three blocking rounds: touches plugin/skills/dev/SKILL.md:36 (two fix rounds for verify failures, none for reviewer rounds); gap for reviewer rounds; cost low.
- Merge findings from different lenses that hit the same path, line and symbol, keeping the most severe and best evidenced: touches plugin/skills/review-pr/SKILL.md:34 (pass 1 lists findings per lens with no merge rule); gap; cost low.
- Mark a finding first reported on lines a lens already reviewed as found late, a per-lens yield signal: touches plugin/lib/lens-yield.mjs:99; overlap (kit measures lens yield from posted drafts, not from re-review timing); cost medium.
- Give an independent reviewer only diff, requirement and test output: touches plugin/skills/dev/SKILL.md:39; overlap (kit passes task and acceptance criteria, not the conversation); cost low.
