---
name: garrytan/g-harness-evals
pinned: https://github.com/garrytan/g-harness-evals/tree/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a
license: MIT
studied: 2026-12-16
channel: github
domains: evals, agent-skills
use-when: an uninvoked skill appears to pass a behavioral test
---

# garrytan/g-harness-evals

## Evidence
- https://github.com/garrytan/g-harness-evals/blob/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a/docs/benchmarks/2026-11-20-h10-rule-placement-rerun/report.md#L18 "One repetition per cell."
- https://github.com/garrytan/g-harness-evals/blob/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a/docs/benchmarks/2026-11-20-h10-rule-placement-rerun/report.md#L24 "Skill body loaded is turns where the skill's body reached a request."
- https://github.com/garrytan/g-harness-evals/blob/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a/docs/benchmarks/2026-11-20-h10-rule-placement-rerun/report.md#L24 "a gbrain call before the first reply"
- https://github.com/garrytan/g-harness-evals/blob/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a/docs/benchmarks/2026-11-20-h10-rule-placement-rerun/report.md#L35 "skill | 14 / 30 [27.3, 67.9] | 17 / 30 | 6 / 10 | 0 / 30 | 8 / 10"
- https://github.com/garrytan/g-harness-evals/blob/b931dcdbf7f5fd93985e240f380e66b6c7b0f19a/docs/benchmarks/2026-11-20-h10-rule-placement-rerun/report.md#L34 "told | 30 / 30 | 30 / 30 | 10 / 10 | 30 / 30 | 7 / 10"

## Issues and changelog

The rerun changed builds. Its sdk-default rows use an sdk-preset control with a different prompt. The told arm had more calls and fewer passing tasks in this sample. One repetition cannot establish harm or benefit.

## Lessons
- Measure exposure, behavior and outcome separately. In the Opus 5.5 sdk-default skill arm, 0/30 turns included the skill body in a request, 14/30 turns called a memory tool before replying and 8/10 tasks passed. A write also counted as a call.
- Keep plugin/lib/outcome-seeds.mjs for sampling. Require exposure evidence before attributing a gain to wording. Revisit placement on a matched trial with the same system prompt and clustered tasks.
