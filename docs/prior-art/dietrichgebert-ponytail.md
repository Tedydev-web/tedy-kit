---
name: DietrichGebert/ponytail
pinned: https://github.com/DietrichGebert/ponytail/tree/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10
license: MIT
studied: 2026-12-18
channel: github
domains: cost, evals, ai-models
use-when: you measure whether an always-on ruleset or skill saves or increases spend across reasoning and non-reasoning models
---

# DietrichGebert/ponytail

Studied on 2026-12-06 at `ebd8654c`. Minimalist coding ruleset whose cross-provider benchmark (`benchmarks/results/2026-06-17-cost-verification.md`) demonstrates that a ruleset saving 42-75% on Claude reverses on newer OpenAI reasoning models (`26%` to `39%` more expensive) because standing input tokens plus extra reasoning tokens outweigh shorter code output.

## Evidence
- https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/benchmarks/results/2026-06-17-cost-verification.md#L12-L14 "gpt-5.4-mini is **26% more expensive** and the newest top model **gpt-5.5 is"

## Issues and changelog
- Unpriced model aliases in cost tables silently report `$0.00` spend on new model releases unless `unpricedCalls` is tracked alongside USD totals, and one-sided evals miss skill reactance (`TREATMENT_WORSE`).

## Lessons
- Track `unpricedCalls` explicitly per model in `kit-digest.mjs` (`spendByModel`) so new model IDs never masquerade as `$0` spend, and pair cost tracking with two-sided `TREATMENT_WORSE` checks (`beta-stats.mjs`): touches `plugin/lib/kit-digest.mjs:25`; gap closed in ADR 0076; low cost.

## Follow-up on 2026-12-16

- https://github.com/DietrichGebert/ponytail/blob/c01848810e995f356b91dfcf5d1d24fa8c5dda67/skills/ponytail-review/SKILL.md#L35 "values just below and just above it"

Check equality separately and derive the nearest amount from the declared scale. A floating point epsilon can test the wrong boundary.

## Follow-up on 2026-12-18 (`v5.4.0`, `c0184881`)

- https://github.com/DietrichGebert/ponytail/issues/1416 "have no `-I`. In a repo with many tracked or untracked binary files"
  - Showed `git grep` without `-I` spiked past 40 GB RAM on binary-heavy repos (adopted `-I` in `plugin/shared/source-access.md` and `plugin/shared/root-cause-debug.md`, ADR 0106).
- https://github.com/DietrichGebert/ponytail/issues/1602 "without any lock, so a concurrent writer to the same file can lose rows:"
  - Showed unlocked per-project CSV ledger writes dropped concurrent rows (already guarded in `tedy-kit` via `record-lock.mjs`).
