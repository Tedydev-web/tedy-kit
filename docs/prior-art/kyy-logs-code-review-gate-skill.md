---
name: kyy-logs/code-review-gate-skill
pinned: https://github.com/kyy-logs/code-review-gate-skill/tree/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba
license: MIT
studied: 2026-11-18
channel: github
domains: qa, evals
use-when: making review findings machine-checked (schema, counts, stale-snapshot refusal) before a gate verdict is shown
verdict: IMPLEMENTED
stars: 509 (created 2026-10-29)
---

# kyy-logs/code-review-gate-skill

Probes write JSON records. `sync-results.py` validates them, renders the report regions and computes the gate. The screen row holds. Limits: `location` and `evidence` must be non-empty text, but nothing checks that the location exists. Unverified items are listed but do not block the gate.

## Evidence
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L468-L479 "require(item['status'] != 'wontfix' or item['severity'] in ('medium', 'low'), f"{item['id']}: 严重问题不得 wontfix")"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L485-L489 "require(actual == expected, f'探针报告清单不匹配: 缺少 {expected - actual}; 未注册 {actual - expected}')"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L503-L510 "keys = ('location', 'summary', 'reason', 'needed_evidence')"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L519-L521 "require(block['status'] != 'passed' or not open_high, f'{name}: passed 与 open high 矛盾')"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L582-L584 "gate = labels['gate_prefix'] + (labels['gate_blocked'] if r['pending'] or failed else labels['gate_clear'])"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/scripts/sync-results.py#L351-L372 "raise StaleReview(f'已审查源码发生变化: {shown}{more}')"
- https://github.com/kyy-logs/code-review-gate-skill/blob/a686bc0ca836c9e613ba5b3a5606e1a9befe16ba/skills/code-review-gate/SKILL.md#L150 "The high/medium/low counts, finding IDs, and blocking conclusion in the final answer must follow the summary"

## Issues and changelog
- https://github.com/kyy-logs/code-review-gate-skill/issues/9 "探针没有 high 时也可能显示 passed，但有些依赖或调用链可能还没核实"
  - note: title asks to tell "no problems found" apart from "some places were not checked"; the body says a probe with no high finding can show passed while some dependencies or call chains are still unverified.
  - Broke: a probe with no high finding shows `passed`, so users read it as "checked and clean". The issue was opened 2026-11-09, after the 2026-11-05 commit that added `unverified_items` (268f82bf52). It is still open: unverified items show as "pending confirmation" but do not change the gate (L582-L584).

## Lessons
- Validate the reviewer's findings against a schema before rendering any verdict, and derive the final counts from the validated record, not the model's prose: touches plugin/agents/reviewer.md:42-52 (markdown output) and plugin/lib/review-findings.mjs:1 (a regex over headers, used by evals); gap; cost medium.
- Refuse a review whose base, head or reviewed files moved since the snapshot: touches plugin/skills/review-pr/SKILL.md:33 (lenses get a pinned head and base SHA); overlap for the pin; a stale-report refusal at render time is a gap; cost low.
- "Not checked" must be visible next to "no findings", or a clean verdict over-claims: touches plugin/agents/reviewer.md:52 (`Read: <n> files; skipped: ...`); overlap; issue 9 shows a listed-but-non-blocking gap still misleads, so put the count in the headline; cost low.
- Severity tiers plus "high cannot be wontfix": touches plugin/agents/reviewer.md:40 ("No severity scores"); a deliberate kit difference, keep it unless a case shows labels alone mis-rank; cost low.
