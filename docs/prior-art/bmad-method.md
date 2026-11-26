---
name: bmad-code-org/BMAD-METHOD
pinned: https://github.com/bmad-code-org/BMAD-METHOD/tree/e435a22574fe55722841086e5566420178b98df3
license: MIT
studied: 2026-11-26
channel: github
domains: qa, agent-skills
use-when: you decide whether testing gets its own agent persona or stays a capability of the developer agent
---

# bmad-code-org/BMAD-METHOD

A widely used agent method built from personas (analyst, architect, developer and others) and workflows. Studied for ADR 0054 for one fact: it shipped a separate QA agent and removed it, keeping test generation as a workflow the developer agent runs. Only the changelog entry and the pull request were read here; the QA workflow files were read by a research delegate.

## Evidence
- https://github.com/bmad-code-org/BMAD-METHOD/blob/e435a22574fe55722841086e5566420178b98df3/CHANGELOG.md#L410 "Consolidate three agent personas into Developer agent (Amelia): remove Barry quick-flow-solo-dev (#2177), Quinn QA agent (#2179), and Bob Scrum Master agent (#2186)"

## Issues and changelog
- https://github.com/bmad-code-org/BMAD-METHOD/pull/2179 "chore: remove QA agent (Quinn) and migrate to Developer agent"
  - Changed: merged 2026-04-02. The QA persona was deleted and its test-generation workflow moved under the developer agent. The pull request gives no measurement for the change.

## Lessons
- A separate QA persona was removed and its capability kept inside the developer agent, without a published measurement: touches `plugin/agents/test-runner.md`, which the kit adds as a subagent the roles spawn, not a persona the user calls, with a dated removal rule (ADR 0054); deviates, because the developer-run app step was skipped in most local reports.
