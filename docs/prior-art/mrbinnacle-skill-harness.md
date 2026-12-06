---
name: MrBinnacle/skill-harness
pinned: https://github.com/MrBinnacle/skill-harness/tree/f3418a719803aaf62896c0175a3ad7a8cfdca95a
license: MIT
studied: 2026-12-06
channel: github
domains: evals, agent-skills, ai-models
use-when: you compare skill-enabled versus baseline evaluation arms and need to detect skill reactance (TREATMENT_WORSE) without scipy dependencies
---

# MrBinnacle/skill-harness

Studied on 2026-12-06 at `f3418a71` during the 25-repo OSS benchmark audit to upgrade one-sided Wilson intervals in `dev-eval` and `devops` evals. `skill-harness` computes exact Beta-posterior difference quadrature $P(\theta_{\text{treat}} - \theta_{\text{ctrl}} > \delta)$ under $\text{Beta}(1,1)$ priors to classify arms symmetrically into `TREATMENT_BETTER`, `NULL`, or `TREATMENT_WORSE` (catching skill reactance when a prompt degrades a newer frontier model).

## Evidence
- https://github.com/MrBinnacle/skill-harness/blob/f3418a719803aaf62896c0175a3ad7a8cfdca95a/src/skill_harness/aggregation/two_arm.py#L96-L105 "return float(beta_dist.pdf(x, a1, b1) * beta_dist.cdf(x - delta, a2, b2))"
- https://github.com/MrBinnacle/skill-harness/blob/f3418a719803aaf62896c0175a3ad7a8cfdca95a/src/skill_harness/aggregation/two_arm.py#L117-L125 "def two_arm_gate("

## Lessons
- Implement two-sided Beta posterior quadrature (`TREATMENT_BETTER | NULL | TREATMENT_WORSE`) in pure JS (`lgamma` + Lentz incomplete Beta + Simpson quadrature, zero npm/Python deps) so model upgrades flag skills that hurt pass rates: touches `plugin/lib/beta-stats.mjs:1` and `plugin/skills/devops/evals/harness/score-results.mjs:1`; closed in ADR 0075.
