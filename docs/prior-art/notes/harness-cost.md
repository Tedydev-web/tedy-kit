---
title: Vals AI measures cost per test with the model held fixed
domains: cost, evals
use-when: comparing host costs across model families
channels: report
verified: yes
read: 2026-12-16
tier: owner-implemented
positions: none
---

The December 9 leaderboard for Gemini 4 Neon at medium effort reports $7.12 per test and 54.87% for Antigravity versus $4.73 and 53.64% for OpenCode. Vals cautions that gaps of this size are comparable to the error bars. Comparing the Claude Code Opus row with the Antigravity Neon row would also change the model.

For a kit decision, hold model, effort, cases and grading fixed. Preserve failed trials, missing costs and wall time. Rerun when a host changes pricing or tool routing. This public leaderboard provides no local cost estimate.

## Sources
- https://www.vals.ai/benchmarks/harness-benchmark (Vals AI, 2026-12-09)
