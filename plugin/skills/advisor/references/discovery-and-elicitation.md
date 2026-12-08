# Playbook 0 — Pre-Coding Discovery, Brainstorming, Grilling & Requirements Elicitation

Load on demand before planning or coding when requirements are fuzzy, trade-offs are contested, or the user asks to brainstorm, grill a design, interview requirements, or pressure-test a spec (`0` idle tokens otherwise).

## 1. Explore Stance (Hard Non-Code Boundary)

Write **zero** production code, schema migrations, or config edits while exploring.

1. **Read code before asking:** Inspect the repository, map, PRD, and existing modules first so you never ask the user a factual question that files already answer.
2. **Interview & brainstorming dialogue mechanics:**
   - **Open before options:** Start fuzzy discovery with an open question about the real job-to-be-done before collapsing into A/B options.
   - **Want vs Should Want:** Separate the surface feature request from the underlying goal or constraint; push back if a simpler path achieves the goal.
   - **`HYPOTHESIS + CONFIDENCE %`:** State your working model explicitly with a calibrated confidence percentage before proposing an approach so wrong premises are corrected immediately.
   - **`Q + GUESS`:** Walk the decision tree one frontier at a time (`1–4` independent questions per `AskUserQuestion`, `<plugin>/shared/decision-points.md`), pairing each question with your best informed guess so the user can quickly confirm or correct instead of writing essays.
3. **Challenge the premise first:** Name what happens if we build nothing, what existing capability already covers 80%, and which hidden assumption would be costliest if wrong.
4. **Stay skeptical of hollow agreement:** Record factual answers as `OBSERVED`, inferences as `DERIVED`, and unresolved guesses as `UNVERIFIED:` — never rush ambiguity into fake certainty.

## 2. Statement of Intent, One-Page Throwaway Proposal & Scope Posture

Before writing a multi-file implementation plan or ADR, lock alignment with a **6-line Statement of Intent** (`Play It Back` to the user and pass a **Builder Check**: could a cold implementer build it without silent assumptions?), then sketch a **1-page throwaway proposal** cheap to discard or rewrite:

- **6-Line Statement of Intent (`Play It Back` + `Builder Check`):**
  1. **Goal:** concrete user/system outcome.
  2. **Users / Actors:** who triggers or feels the change.
  3. **Core flow:** thinnest end-to-end behavior.
  4. **Constraints:** hard invariants, domain profile, or compatibility rules.
  5. **Success check:** deterministic test or observable proof.
  6. **Out of scope:** explicit exclusions that stay untouched.

- **Problem & Outcome (3-Tier OKR):**
  - *Objective:* the concrete user/system end-state in plain words.
  - *Key Result:* 1–3 observable, tool-checkable outcomes (metric, invariant, or test assertion).
  - *Slice (Wedge):* thinnest end-to-end verifiable vertical slice shippable first; defer the rest.
- **Design It Twice:** Sketch **two genuinely distinct architectures or approaches** (not a strawman vs preferred) and compare failure modes, blast radius, and maintenance cost.
- **Scope Posture (`4 Scope Postures`):** Name which posture fits this bet (`EXPANSION` for 2x effort -> 10x leverage, `SELECTIVE` to harden failure modes/invariants, `HOLD` for minimal contract-preserving change, `REDUCTION` for smallest falsifiable core — cutting user-requested scope always needs explicit user approval).
- **Kill / Continue Line:** One falsifiable condition fixed up front that tells you when to revert, narrow, or stop.

## 3. Advanced Elicitation (18 Pressure-Testing Moves)

Do not dump all 18 moves mechanically. Pick the **2–3 moves** sharpest for the current risk and run them against the proposal:

| Lens | Moves |
|---|---|
| **Challenge & Inversion** | 1. **Pre-mortem** (assume it failed in prod 3 months later — why?) · 2. **Inversion** (what guarantees failure?) · 3. **Steelman** (strongest case for the rejected alternative) · 4. **Red Team** (how an adversary or misuse breaks it) · 5. **First Principles** (strip inherited conventions; what is strictly required?) |
| **Boundaries & Failure** | 6. **Boundary Stress** (`0`, `1`, max, empty, unicode, stale clock) · 7. **Failure Cascade** (downstream impact when dependency X times out or partially writes) · 8. **Abuse-Case Modeling** (privilege escalation, replay, injection, cross-tenant leak) · 9. **Rollback Rehearsal** (exact undo steps if migration or rollout fails midway) · 10. **Silent-Assumption Hunt** (list what the spec never explicitly stated) |
| **Users & Stakeholders** | 11. **Stakeholder Swap** (read the flow as PM, designer, end-user, on-call SRE) · 12. **Second-Order Effects** (what changes in adjacent teams/workflows after shipping?) · 13. **Constraint Removal** (if constraint X disappeared, would the design change?) · 14. **Time-Horizon Shift** (does this choice survive 10x volume or 12 months?) |
| **Structure & Clarity** | 15. **Simplify-by-Half** (remove half the moving parts — what actually breaks?) · 16. **Data-Ownership Audit** (single source of truth per mutable state field) · 17. **Observability Blindspot** (how will we prove it worked or diagnose a silent bug?) · 18. **Reverse Engineering** (trace backward from the final acceptance test to minimum required code) |

## 4. Ten-Category Ambiguity Scan & Stakeholder Handoff

Scan requirements across **10 categories** before locking a spec; mark each `Clear`, `Ambiguous`, or `Out of scope`:

1. **Actors & Permissions** (who can trigger, approve, view, or mutate each state)
2. **State Transitions** (allowed transitions, terminal states, illegal jumps)
3. **Edge Inputs & Empty/Null** (zero items, duplicates, max length, Unicode/RTL, malformed payloads)
4. **Concurrency & Idempotency** (double submit, retries, race conditions, replay keys)
5. **Timeouts & Retries** (deadlines, backoff, partial failures, offline behavior)
6. **Failure & Partial Writes** (atomicity, compensating actions, user-visible error state)
7. **Units, Precision & Timezone** (integer currency units, rounding direction, UTC vs local display)
8. **Compatibility & Migration** (old clients, Expand–Contract rollout, schema rollback)
9. **Observability & Audit** (logs, alerts, redaction, audit trail)
10. **Non-Goals & Exclusions** (what must explicitly NOT change)

When **3 or more** stakeholder ambiguities remain unresolved across PRD/Figma/business rules, hand them to `/tedy:pm`'s structured clarification questionnaire (`to-questionnaire` in `<plugin>/skills/pm/references/discovery-and-issue-hygiene.md`) instead of guessing in code.

## 5. Six EARS Requirement Patterns

Rewrite every load-bearing acceptance criterion into constrained **EARS** sentences so every clause maps directly to a test case (write **Unwanted** lines first — they catch the silent edge cases teams miss):

| Pattern | Template | Use for |
|---|---|---|
| **Ubiquitous** | `THE SYSTEM SHALL <response>.` | Always-true invariants |
| **Event-driven** | `WHEN <trigger>, THE SYSTEM SHALL <response>.` | Reactions to discrete events |
| **State-driven** | `WHILE <precondition/state>, THE SYSTEM SHALL <response>.` | Mode-dependent behavior |
| **Unwanted** *(write first)* | `IF <unwanted condition>, THEN THE SYSTEM SHALL <response>.` | Edge cases, errors, invalid states, abuse |
| **Optional** | `WHERE <feature/flag/role is present>, THE SYSTEM SHALL <response>.` | Conditional or tiered capability |
| **Complex** | `WHILE <state>, WHEN <trigger>, THE SYSTEM SHALL <response>.` | Combined state + event rules |
