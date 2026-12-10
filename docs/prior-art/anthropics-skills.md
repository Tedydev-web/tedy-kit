---
name: anthropics/skills
pinned: https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0
license: Apache-2.0
studied: 2026-12-10
channel: github
domains: agent-skills, ai-models, guardrails, evals, cost
use-when: you audit agent prompts, skill files, tool surfaces, or harness code for anti-patterns written for older Claude generations
---

# anthropics/skills

Anthropic's official skills repository, pinned at PR #2335 (`2026-12-04`) which added `harness-audit.md` alongside `prompt-audit.md`, `agent-design.md`, and `model-migration.md` under `skills/claude-api/shared/`. Studied to ground `tedy-kit` against Anthropic's `2026-12-08` *Unhobbling agent harnesses* guidance (`Q19`).

## Evidence
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L12 "Prime directive: a harness setting is a per-model artifact."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L76-L79 "Guards the model now supplies itself"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L93 "Where the request or repository needs a quality check kept, run it once on the finished result instead of on each step"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L126 "The model tends to follow a denial's widest reading"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L144 "Start or resume code whose side effects are not safe to repeat"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L150 "Give the agent one tool to call when the task or its environment looks broken."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L166 "Deterministic checks and security layers stay"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L200 "Strengthen the eval before loosening the harness"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L7 "Every token earns its place"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L16 "an audit that finds nothing should change nothing"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L160 "frontend design direction on Claude Opus 5.5."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L164 "Fixed interim-update cadences"
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L212 "One deliberate split: trigger text is not behavioral text."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/prompt-audit.md#L236 "Context is never cruft."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/agent-design.md#L33 "Start with bash for breadth. Promote to dedicated tools when you need to gate, render, audit, or parallelize the action."
- https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/model-migration.md#L2517 "hard style rules"

## Issues and changelog
- https://github.com/anthropics/skills/pull/2335 "guide for finding agent harness code written for older models."
  - Broke: earlier `prompt-audit` only covered prompt text, leaving loop caps, tool-result reminders, denial copy, and start/resume side effects unaudited. Fixed: merged `2026-12-04` adding `shared/harness-audit.md` and tightening tool-loop/approval handling.
- https://github.com/anthropics/skills/issues/1486 "`claude-api` skill consumes context to the point unusable."
  - Broke: loading oversized monolithic skill trees ballooned context (`320k` tokens reported). Fixed: open at the pin; reinforces keeping `SKILL.md` under budget (`9,000` chars) and progressive disclosure via references.
- https://github.com/anthropics/skills/issues/1959 "These came out of a prompt audit run against Claude Opus 5.5 as the reading model."
  - Broke: even first-party skills (`pptx`, `web-artifacts-builder`, `pdf`) accumulated contradictory style rules and vague anti-slop nudges ("Don't create boring slides"). Fixed: open at the pin; demonstrates the concrete value of running `prompt-audit` per target model.
- https://github.com/anthropics/skills/issues/1478 "an infrastructure failure is scored as a correct result"
  - Broke: `skill-creator/scripts/run_eval.py` collapsed subprocess crashes and timeouts into `False` (non-trigger), scoring broken runs as PASS on negative queries. Fixed: open at the pin; confirms `tedy-kit`'s 3-state (`pass`/`fail`/`inconclusive`) eval invariant.

## Lessons
- Classify every harness component into four buckets (`model-supplied guard`, `per-model setting`, `measured value`, `model-impossible fact/boundary`) with an explicit keep list protecting deterministic checks, security/permission gates, and completion-stage grading: touches `plugin/skills/advisor/references/kit-and-model-evolution.md:33`; partial (kit uses a 2-way `model-gap` vs `user-policy` split); low cost.
- Audit guard denial messages for stale host contracts and overly broad prohibitions, because models adopt the widest reading of a denial and waste turns retrying when error messages omit the valid form: touches `plugin/gates/git-gate.mjs:67`, `plugin/gates/git-gate.mjs:83`, `plugin/gates/infra-gate.mjs:87`, `plugin/gates/reviewer-gate.mjs:149`, and `plugin/agents/reviewer.md:20`; gap (stale pre-ADR-0067 permission-prompt copy and `114` 7-day reviewer-gate denies); low cost.
- Separate mechanical prompt hygiene (contradictions, CAPS boosters without gates, hard numeric word/sentence ceilings like `<=20 words/sentence` that make Fable 5.2 prose choppy) from behavioral verification changes, and add a regression test for the prevented failure before loosening any check: touches `plugin/shared/agent-core.md:25`, `plugin/shared/agent-core.md:128`, `plugin/shared/agent-core.md:170`, `plugin/shared/writing-craft.md:39`, `plugin/skills/dev/SKILL.md:38`, and `plugin/skills/pending/references/ketchup.md:15`; gap; low cost.
- Provide unattended agents and evals a single fixed-ack problem-reporting path (deduplicated, no secrets) so silent environment or tool-contract failures surface alongside gate denials in digests: touches `plugin/lib/kit-digest.mjs` and `plugin/lib/kit-telemetry.mjs`; gap (`gate-log.jsonl` records only gate decisions, not silent tool/env breakages); low cost.
