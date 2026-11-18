---
name: zaxiu88888/issue-rag
pinned: https://github.com/zaxiu88888/issue-rag/tree/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94
license: MIT
studied: 2026-11-18
channel: github
domains: evals
use-when: you compare systems or prompts with an LLM judge and need to know which gaps are judge noise before reporting them
verdict: IMPLEMENTED
stars: 467 (created 2026-11-01)
---

# zaxiu88888/issue-rag

Not archived. `sensitivity.py` re-grades the same stored answers with a second judge, the same judge twice, or another rubric, and prints which orderings fall inside the noise band; `human_review.py` runs a blind 30-item human review with exact agreement and quadratic-weighted kappa. Contradicts the screen row on "other judge model": the second judge is `deepseek-reasoner` against `deepseek-chat`, the same provider and family. The human review is one reviewer on 30 items, which the results file says itself.

## Evidence
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/sensitivity.py#L24-L25 "Step 2 reuses the answers, which is the point: the generator is held fixed"
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/sensitivity.py#L168-L173 "grader's own run-to-run noise, which sets the floor"
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/sensitivity.py#L271-L274 "noise band is unresolved, not a result"
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/judge.py#L7-L15 "So the grader no longer chooses a verdict."
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/judge.py#L120-L123 "Map the four factual answers to a verdict. No model discretion here."
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/src/issue_rag/human_review.py#L218 "def quadratically_weighted_kappa("
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/data/results/vitejs__vite__human_review.md#L3-L6 "exact agreement: **21/30 = 70.0%**"
- https://github.com/zaxiu88888/issue-rag/blob/f0082ff5db433e4a6d7cc83bc2afcc0460cbaa94/NOTES.md#L172 "The pipeline scored answers with `deepseek-chat`, the same model that wrote them."

## Issues and changelog
- none (the issues list was empty at study time); `judge.py` lines 7-10 record the failure that shaped it: two runs of the same holistic judge disagreed on 7-29% of items, at the partial/incorrect boundary, so the verdict moved into a fixed table in code

## Lessons
- Measure the judge's own run-to-run noise (same judge, same answers, twice) and report any ordering inside that band as unresolved: touches plugin/lib/lens-yield.mjs:107 (per-lens confirmed and plausible counts, no noise band) and KB note validate-llm-judges-against-human-labels (index line 370); gap; cost medium.
- Let the judge answer factual sub-questions and map them to a verdict in code, so the contested boundary cannot drift between runs: touches plugin/agents/reviewer.md:36 (CONFIRMED and PLAUSIBLE defined by what was read) and KB note llm-judge-needs-swapped-order-binary-holdout (index line 356, binary per checkable dimension); overlap; cost low.
- Report exact agreement beside weighted kappa: 70% exact sat next to kappa 0.816 because quadratic weighting forgives one-step disagreements, and 30 items cannot separate kappa bands: touches KB note kappa-calibration-needs-sixty-enriched-rows (index line 630); overlap; cost low.
- A second judge from the same provider is a consistency check, not an independent one: touches KB note same-family-llm-judges-share-errors (index line 400); overlap; cost low.
