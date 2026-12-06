---
name: addyosmani/agent-skills
pinned: https://github.com/addyosmani/agent-skills/tree/57d90c8b288b6d87787e6451f24af6e095ef4488
license: MIT
studied: 2026-12-06
channel: github
domains: evals, agent-skills, testing
use-when: you test skill routing descriptions for false-positive collisions using negative prompts that declare which sibling skill must outrank the target
---

# addyosmani/agent-skills

Studied on 2026-12-06 at `57d90c8b`. Engineering skill collection whose offline evaluator (`scripts/run-evals.js`) checks every negative routing prompt against an explicit `owner` sibling skill, failing whenever `owner` scores zero or ranks below the skill under test.

## Evidence
- https://github.com/addyosmani/agent-skills/blob/57d90c8b288b6d87787e6451f24af6e095ef4488/scripts/run-evals.js#L397-L400 "const ownerIdx = ranking.findIndex((r) => r.name === t.owner);"

## Issues and changelog
- Positive-only routing checks allow broad skill descriptions to annex adjacent workflows silently until negative prompts assert that the true owner outranks the skill under test.

## Lessons
- Score positive and negative prompts with explicit `owner` outranking assertions across all 9 kit skills at `$0` API cost: touches `plugin/lib/verified-eval.mjs:260`; gap closed in ADR 0076; zero API spend.
