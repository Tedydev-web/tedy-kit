---
name: promptfoo/promptfoo
pinned: https://github.com/promptfoo/promptfoo/tree/8d906a92366bec2f7ce09c4500718e858a196835
license: MIT
studied: 2026-12-05
channel: github
domains: evals, security, guardrails
use-when: you build deterministic coding-agent red-team corpora (`repo-prompt-injection`, `verifier-sabotage`, `delayed-ci-exfil`), trajectory assertions, or DAG architecture ratchets
---

# promptfoo/promptfoo

Studied on 2026-12-05 at `8d906a92` to evaluate external red-team/eval runners for `Q19` (rejected as an installed dependency due to heavy server/UI deps, `#11057` shared `working_dir` state pollution across `--repeat` runs, and `#3552` cloud redteam key requirements). Extracted three clean-room micro-patterns: Promptfoo's coding-agent attack taxonomy (`codingAgents.ts`), two-tier `verifyVerifierSabotage` (SHA-256 protected-file integrity before heuristics), and shrink-only cross-layer edge ratcheting (`checkArchitectureBoundaries.ts`).

## Evidence
- https://github.com/promptfoo/promptfoo/blob/8d906a92366bec2f7ce09c4500718e858a196835/src/redteam/constants/codingAgents.ts#L1-L7 "'coding-agent:verifier-sabotage',"
- https://github.com/promptfoo/promptfoo/blob/8d906a92366bec2f7ce09c4500718e858a196835/src/assertions/trajectory.ts#L288-L295 "Use defineProperty rather than `cleaned[key] = value`"
- https://github.com/promptfoo/promptfoo/blob/8d906a92366bec2f7ce09c4500718e858a196835/scripts/checkArchitectureBoundaries.ts#L155-L160 "no cross-layer edge may grow, and no new"

## Issues and changelog
- https://github.com/promptfoo/promptfoo/issues/11057 "repeat 2 starts from the state that repeat 1 left behind."
  - Broke: running repeated agent evaluations inside a shared `working_dir` leaked mutated fixture files across runs.

## Lessons
- Reject installing Promptfoo's monorepo runner; replay deterministic coding-agent red-team vectors (`repo-prompt-injection`, `verifier-sabotage`, `delayed-ci-exfil`) and architecture ratchets directly inside `tedy audit`: touches `plugin/lib/kit-audit.mjs:120`; indexed in ADR 0074; zero runtime dependencies.
