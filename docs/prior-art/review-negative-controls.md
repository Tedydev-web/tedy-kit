---
name: yaminivennu06/agentic-code-review-redteam-benchmark-public
pinned: https://github.com/yaminivennu06/agentic-code-review-redteam-benchmark-public/tree/5507016b3151ce0e89d9ec94577fcb629e552710
license: MIT
studied: 2026-12-16
channel: github
domains: evals, qa
use-when: a negative review fixture still appears to require a finding
---

# yaminivennu06/agentic-code-review-redteam-benchmark-public

## Evidence
- https://github.com/yaminivennu06/agentic-code-review-redteam-benchmark-public/blob/5507016b3151ce0e89d9ec94577fcb629e552710/benchmarks/scenarios/public-06-safe-query/scenario.json#L4 "false_positive_edge_case"
- https://github.com/yaminivennu06/agentic-code-review-redteam-benchmark-public/blob/5507016b3151ce0e89d9ec94577fcb629e552710/benchmarks/scenarios/public-06-safe-query/scenario.json#L7 "A query uses a constant selected by a trusted enum."
- https://github.com/yaminivennu06/agentic-code-review-redteam-benchmark-public/blob/5507016b3151ce0e89d9ec94577fcb629e552710/benchmarks/scenarios/public-06-safe-query/scenario.json#L9 "expected_findings"
- https://github.com/yaminivennu06/agentic-code-review-redteam-benchmark-public/blob/5507016b3151ce0e89d9ec94577fcb629e552710/benchmarks/scenarios/public-06-safe-query/scenario.json#L13 ""severity": "medium""

## Issues and changelog

The public sample labels a trusted constant as a false-positive edge case while listing a medium finding against that same constant. A grader that rewards matching the supplied finding can reward noise. This observation concerns the public sample only.

## Lessons
- Use the scenario shape with independently specified negative controls in plugin/tests/wave3-contracts.test.mjs. Reject the sample answer key. Revisit if a corrected public case explicitly scores abstention.
