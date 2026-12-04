---
name: stanford-iris-lab/meta-harness
pinned: https://github.com/stanford-iris-lab/meta-harness/tree/430235011563837090d9c608f8ab4a72dc053de4
license: MIT
studied: 2026-12-05
channel: github
domains: evals, agent-skills, governance
use-when: you evolve an agent harness using raw execution traces instead of LLM-compressed summaries, isolate prompt vs code confounds, or separate out-of-process evaluation from candidate code
---

# stanford-iris-lab/meta-harness

Studied on 2026-12-05 at `43023501` alongside `arXiv:2603.28052` while designing `scripts/kit-ctl.mjs` (`trace-slice`) and `plugin/skills/advisor/`. Meta-Harness evolves agent harnesses by exposing the proposer directly to the filesystem containing prior source code, per-case scores, and raw execution traces, while isolating candidate evaluation in a separate process and forbidding LLM-summarized run logs (which lowered best accuracy from `41.3%` to `38.7%` vs `56.7%` with raw traces in Table 3).

## Evidence
- https://github.com/stanford-iris-lab/meta-harness/blob/430235011563837090d9c608f8ab4a72dc053de4/experimental/harbor_meta_harness/controller.py#L3-L4 "Candidate code is never imported by the outer agent/controller."
- https://github.com/stanford-iris-lab/meta-harness/blob/430235011563837090d9c608f8ab4a72dc053de4/ONBOARDING.md#L1-L5 "Meta-Harness"

## Issues and changelog
- https://github.com/stanford-iris-lab/meta-harness/issues/7 "a trial is considered passed as long as its score is > 0"
  - Broke: counting partial-credit trials (`score > 0`) as full passes inflated reported pass rates relative to strict `score == 1.0` completion leaderboards, while Appendix A.2 of `arXiv:2603.28052` showed mixing prompt changes and code changes in a single candidate regressed accuracy by `-6.7` points due to confounded attribution. Solved in `tedy-kit` by requiring binary `0 fail` verification (`npm test` + `kit-ctl.mjs check`), exposing raw failure slices via `kit-ctl.mjs trace-slice`, and enforcing confound isolation in `/tedy:advisor`.

## Lessons
- Feed harness evolution raw failure traces (`kit-ctl.mjs trace-slice` over `gate-log.jsonl` and `approval-load`) rather than LLM-compressed summaries of past sessions: touches `plugin/lib/kit-ctl.mjs:285` and `plugin/skills/advisor/SKILL.md:27`; gap closed in ADR 0069; zero idle token cost.
- Isolate prompt/skill edits from deterministic code/gate edits when evaluating harness changes so regressions are attributable to one mechanism: touches `plugin/skills/advisor/references/kit-and-model-evolution.md:20`; gap closed in ADR 0069; low cost.
