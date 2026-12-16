---
title: GoodCodeBench separates passing tests from completing a review
domains: evals, qa
use-when: a green patch might leave downstream callers on the old path
channels: paper
verified: yes
read: 2026-12-16
tier: owner-implemented
positions: none
---

Liu and colleagues report 1,700 runs across 100 review tasks. Of all patches, 91.4% compiled and passed existing tests. Of those passing patches, 46.5% failed maintainability review. The second percentage uses a smaller denominator. Three model judges saw callers and the merged change. Their judgments can share errors.

Check the downstream caller and exercise the previously untested path before closing a migration. Keep reviewer questions separate from verified findings. Revisit automated scoring when independent human labels and judge disagreement can be measured on held-out changes. The paper's rates describe its sample only.

## Sources
- https://arxiv.org/abs/2612.07307v5 (Liu et al., 2026-12-14)
