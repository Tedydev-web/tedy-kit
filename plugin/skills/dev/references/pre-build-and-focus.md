# Pre-Build Intent Playback, Review Focus & Craft Triggers

Load at `/tedy:dev` step 4 before writing code on non-trivial features, refactors, or bug fixes (`0` idle tokens otherwise).

## 1. Four-Field Session-Start Intent Playback

Before editing the first source file on any Standard or Full task, state four compact lines so scope misunderstandings surface before code is written:

- **Goal:** the observable end-state in the running app or contract (not a task milestone).
- **Touched surface:** exact files/modules/routes expected to change (and any shared caller boundaries).
- **Non-goals:** what explicitly stays untouched (preventing accidental refactors or scope cuts).
- **Check:** the red->green test and verify command that proves the goal holds.

## 2. `## Review Focus` (Up to 5 Spec-Silent Edge Cases)

Before writing implementation code, write up to **5 concrete inputs or states that the spec implies without naming explicitly** (empty/zero/null input, duplicate or replayed action, concurrent race, boundary/unit/timezone edge, permission or offline failure). Pin each listed edge case to a failing-first test (`red -> green`) and include the `## Review Focus` list in the dev report so independent reviewers verify those exact seams instead of discovering crashes after shipping.

## 3. Surfaced Track 3 Craft Triggers

1. **Error & Rescue Map:** Whenever the diff adds or changes I/O, a database transaction, a webhook, or an external API call, trace four cells before committing: `Failure mode -> Caught or propagated? -> User-visible state -> Retry/idempotency safety` (`<plugin>/skills/review-pr/references/stack-checks.md`).
2. **Design It Twice:** Whenever introducing a non-trivial new module interface, state shape, or wire contract, briefly compare two genuinely distinct designs (failure modes and blast radius) before committing to one (`<plugin>/skills/advisor/references/discovery-and-elicitation.md`).
3. **Baseline Expand–Contract & Idempotency Key plus Cross-Domain Verification Discipline (all profiles including `web2`):** Breaking schema/API/wire changes follow Expand–Contract, retryable mutating endpoints or webhooks carry idempotency protection, and verification follows `## 0` and `## 5` of `<plugin>/shared/domain-overlays.md` (5-way triage, dual non-vacuity, `default-shared` concurrency, 5-mode dependency fakes, and kill-switch invariants).
4. **Root-Cause Debug Escalation:** Load `<plugin>/shared/root-cause-debug.md` on any pasted stack trace or failing test, and mandatorily before proposing a second fix attempt after round 1 fails.
