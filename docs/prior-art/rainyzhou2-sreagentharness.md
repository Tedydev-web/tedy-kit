---
name: rainyZhou2/SreAgentHarness
pinned: https://github.com/rainyZhou2/SreAgentHarness/tree/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e
license: none
studied: 2026-11-18
channel: github
domains: guardrails, infra
use-when: designing how an agent's production action is authorized, bound to what was approved, locked per target, and handled when its effect is unknown after dispatch
verdict: IMPLEMENTED
stars: 201 (created 2026-11-06)
---

# rainyZhou2/SreAgentHarness

Go control plane plus desktop app (~1,086 files). No LICENSE file in the tree and the GitHub license API returns 404, so all rights are reserved by default: studied, described in my own words, not quoted. Screen row confirmed for the policy contract, intent binding, lock and unknown-effect handling. Not verified: the claim that evidence, verdict and outcome are kept separate (root-cause verdict constants sit in the evidence package; the `internal/outcome` package was not opened). One merged PR, no issues.

## Evidence
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/security/contract.go#L21 "model.egress"
  - note: one list of governed operations (L11-L22) spans tools, sandbox, MCP, artifacts, memory and model egress, and each is answered with one of three effects (L24-L30).
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/security/contract.go#L69 "type PolicyDecision struct"
  - note: the decision record (L69-L81) holds the effect with reasons, a policy version, an approval count, time and canary constraints, revocation stamps, a hash of the request, and decision and expiry times.
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/security/binding.go#L26 "func BindDecision"
  - note: when enforcing, a decision attaches to a request context only once, and only if its stored request hash matches a fresh hash of the normalized request (L26-L51).
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/policy/gate.go#L54 "func floor"
  - note: `Guarded` (L25) wraps any plugin policy with a minimum: unknown tools or absent targets are refused, the middle risk tier always waits for an approval, the top tier and anything unclassified are refused, and an unrecognised policy answer counts as a refusal (L54-L84).
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/action/action.go#L202 "IntentHash"
  - note: per the package notes (L11-L22), plans come from the server, approvals tie to a hash of the plan so any change voids them, the dispatched state is saved before the outside call, an unclear result is checked read-only or escalated rather than rerun, and each resource takes one action at a time with its version checked just before dispatch.
- https://github.com/rainyZhou2/SreAgentHarness/blob/4d1b763d2263ef0b663ddfc69b97f4f31dd6601e/internal/action/action.go#L63 "StateEffectUnknown:"
  - note: in the state table (L58-L69) a dispatched action ends applied, failed or effect-unknown, and an effect-unknown action can only become applied, failed or manual recovery.

## Issues and changelog
- none read (one merged PR, no issues)

## Lessons
- Risk classes with a floor no extension can relax, where an unreadable or unknown verdict is a refusal: touches plugin/lib/infra-classify.mjs:13-20 (R0, R1, M, P, D, X; unknown target is P, unreadable is X); overlap; cost low.
- An approval binds a hash of everything that matters (target, version, args, policy) and any drift voids it: touches plugin/gates/infra-gate.mjs:41 and :64-75 (P and D runs need a recorded preview hash shown to the user, with live, deploy and head SHAs); overlap; cost low.
- After dispatch, an unknown effect is inspected read-only or handed to a human, never retried: touches plugin/lib/infra-run.mjs:21 and :40 (a P or D run killed at the 30-minute timeout returns status 124 like any failure) and plugin/skills/devops/references/operate.md:64 (only a timed-out approval is covered); gap; cost medium.
- One in-flight change per target with the target version re-checked right before dispatch: touches plugin/lib/infra-run.mjs:234-236 (every mutating run holds a lock on `infra <map>/<environment>`); overlap for the lock; plugin/gates/infra-gate.mjs:76-77 checks that the preview's SHAs were shown to the user, but a re-read of the live version right before dispatch was not seen; cost low.
