---
name: joydle/borg
pinned: https://github.com/joydle/borg/tree/7030d45a39f1910cd556ef5e7738b9a22c44c74b
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: guardrails, cost
use-when: Writing a loop or budget guard for an agent (repeated tool calls, text-only turns, identical outputs, spend before fan-out), especially one that should escalate instead of hard-blocking at once.
verdict: IMPLEMENTED
stars: 107 (created 2026-11-07)
---

# joydle/borg

A Rust agent runtime (crates `borg`, `borg-loop`, `borg-mcp`, `borg-sandbox`, `borg-tools`, `borg-tracing`), dual MIT/Apache-2.0. The screen row holds in code, with two qualifiers. Guardrails are opt-in: `ExecCtx.guardrails` is `None` by default. Budget admission is a per-call `remaining > 0` check in the default agent `invoke`, plus a fan-out admission for parallel compositions; neither reserves tokens. Checkpoints save completed composition steps with a structural fingerprint, not per-event state. The kit cannot embed it (it runs inside Claude Code); the value is the rule shapes.

## Evidence
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/guardrails.rs#L8-L14 "Guardrails fill that slot: rules see windowed behavioral"
  - note: built-in rules at pin are MaxContinuations, RepeatedToolCall, IdenticalOutput, TextOnlyEndTurn, RunawayCost and ConsecutiveFailure.
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/guardrails.rs#L47-L50 "returns the max-severity verdict, and collects"
  - note: correctives from every non-Ok rule reach the next prompt even when one rule halts.
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/guardrails.rs#L845-L866 "halting to prevent budget burn"
  - note: the same rule returns Throttle (corrective plus a 2,000 max_tokens clamp) and Warn at lower counts inside a 120 s window.
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/executor.rs#L154-L158 "Behavioral guardrails; `None` disables them."
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/executor.rs#L2287-L2292 "Evaluate the guardrail engine at the iteration boundary"
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/agent.rs#L188-L193 "if !ctx.budget.can_invoke() {"
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/budget.rs#L137-L150 "How many of `branches` parallel calls we can afford"
  - note: returns Full, Partial with an allowed count, or Denied before any branch spawns.
- https://github.com/joydle/borg/blob/7030d45a39f1910cd556ef5e7738b9a22c44c74b/crates/borg/src/checkpoint.rs#L1 "Composition checkpoint & resume — survive crashes mid-pipeline."

## Issues and changelog
- none read (4 issues at pin: three dependency advisories and an open USD-budget feature request, no runtime failure)

## Lessons
- Escalate a loop guard in steps (warn with a corrective, then clamp, then halt) over a sliding window, rather than a single deny: touches plugin/hooks/hooks.json:3 (PreToolUse has deny gates only, no repeat detector) and docs/prior-art/private/notes/block-repeated-identical-tool-calls.md:2; gap (the note exists, no hook implements it); cost medium.
- Count text-only turns and identical outputs (by hash) as loop signals, not just repeated tool calls: touches plugin/lib/session-hooks.mjs:31 (the Stop hook reads the current turn only to catch a prose question, no loop signals); gap; cost medium.
- Admit a parallel fan-out against the remaining budget before spawning: touches plugin/skills/review-pr/SKILL.md:33 (lenses spawn with no budget check); gap, but the user chose no spend cap and quality first, so log rather than block; cost low.
