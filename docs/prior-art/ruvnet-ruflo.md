---
name: ruvnet/ruflo
pinned: https://github.com/ruvnet/ruflo/tree/c2949a38abfbcd697aceec44a28e2aab90bdbe99
license: MIT
studied: 2026-12-06
channel: github
domains: evals, agent-skills, governance
use-when: you evaluate multi-agent swarm claims, self-learning hook telemetry, or benchmark multipliers
---

# ruvnet/ruflo

Studied on 2026-12-06 at `c2949a38` (`claude-flow` v3.82.1). 60-agent swarm and self-learning framework whose own committed internal audit (`docs/reviews/intelligence-system-audit-2026-05-29.md`) documents fabricated runtime speedup telemetry (`Math.random()`), hardcoded `0.99` benchmark recall constants, silent mock-embedding fallbacks, and inert no-op `hooks intelligence` learning commands.

## Evidence
- https://github.com/ruvnet/ruflo/blob/c2949a38abfbcd697aceec44a28e2aab90bdbe99/docs/reviews/intelligence-system-audit-2026-05-29.md#L53 "flashSpeedup = 2.49 + Math.random()*4.98"
- https://github.com/ruvnet/ruflo/blob/c2949a38abfbcd697aceec44a28e2aab90bdbe99/docs/reviews/intelligence-system-audit-2026-05-29.md#L70 "Benchmark "recall" is a hardcoded `0.99`"

## Issues and changelog
- Self-reported swarm metrics, uncalibrated recall constants, and cosmetic learning loops mask negative or zero gains until audited against deterministic hidden tests and raw session JSONL logs.

## Lessons
- Enforce 3-state eval calibration (`base` fail, `naive` trap-taken fail, `reference` pass) and verify hook liveness directly from `gate-log.jsonl` and `permission_denials` instead of trusting synthetic telemetry: touches `plugin/lib/verified-eval.mjs:210`; gap closed in ADR 0076; low cost.
- Not taken: 60-agent swarm coordination, vector-DB memory daemons, or unreviewed Q-learning routers (`ADR 0023`, `ADR 0032`).

## Follow-up on 2026-12-16

- https://github.com/ruvnet/ruflo/blob/9c032d260830b225d9c75e995d664b1a8cdfe625/v3/@claude-flow/mcp/src/tool-registry.ts#L159 "second identical override (A -> B -> B) cannot clear the flag."
- https://github.com/ruvnet/ruflo/blob/9c032d260830b225d9c75e995d664b1a8cdfe625/v3/@claude-flow/mcp/src/tool-registry.ts#L161 "const driftDetected = definitionHash !== pinnedHash"

Keep the original baseline through repeated changes. In mcp-pin, only the operator records a reviewed local snapshot. This leaves runtime implementation changes and server authenticity outside coverage.
