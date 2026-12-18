# Systematic Root-Cause Debugging Protocol

Load on demand when diagnosing non-trivial bugs, test failures, race conditions, or production regressions (`0` idle tokens otherwise).

## 1. Red-Command Gate & Two-Hypothesis Falsification Before Editing

1. **Red-command gate before Phase 2:** Capture the exact reproducible failing command, verbatim error/assertion line, stack frame, or HTTP payload before forming edits. If the failure cannot be reproduced yet, add narrow diagnostic instrumentation first instead of guessing fixes.
2. **Hold at least two competing hypotheses:** Write down Hypothesis A and Hypothesis B with the exact causal chain (`input -> boundary -> state -> symptom`) and one cheap read/probe that falsifies each. Same symptom as an earlier bug is a hypothesis, never proof.
3. **Trace backward to the first corrupt boundary:** Fix the defect where invalid data or state first enters or transitions, never by slapping defensive null-checks or `try/catch` around the downstream crash site.

## 2. Boundary Bisection, Scoped Probes & Attack-the-Premise Escalation

- **Multi-component flows (`UI -> API -> Service -> DB/Queue`):** Log or inspect the exact payload at the midpoint boundary once (`git bisect` for regressions across commits) to cut the search space in half per probe instead of guessing across layers.
- **Scoped `[DEBUG-<hex>]` probe discipline:** Prefix any temporary runtime diagnostic log with a single session token (e.g. `[DEBUG-a1b2c3]`), inspect output once, and run `rg "DEBUG-a1b2c3"` before committing so zero temporary logs leak into a PR.
- **Concurrency, races & flaky tests:** Suspect shared mutable state, unawaited promises, missing `AbortController` cleanup, clock/timezone assumptions, or non-atomic read-modify-write (`TOCTOU`). Reproduce race windows with synchronized `Promise.all` / barrier bursts rather than `sleep()` delays.
- **Two-strike attack-the-premise escalation:** If two consecutive fix attempts fail to make the reproduction test green, **stop patching** — revert both failed attempts, explicitly challenge the underlying premise (caller contract, stale build/env, database isolation level, or wrong layer), and re-read the full execution path before proposing fix #3.

## 3. Ten-Rung Root-Cause Ladder & Red-Green-Revert Proof

Walk the ladder in order without skipping rungs:

1. Capture exact failing command and verbatim output (`Red-command gate`).
2. Minimize the failing input or state to the smallest deterministic trigger.
3. Write at least two falsifiable causal hypotheses (`A` vs `B`).
4. Bisect the midpoint boundary (or `git bisect` across commits) to narrow the fault domain.
5. Locate the first boundary where valid state turns corrupt.
6. Check concurrency, ordering, clock/timezone, and cleanup/abort invariants on that boundary.
7. Verify contract, schema, and environment assumptions (env vars, migrations, stale artifacts).
8. Write a deterministic failing test asserting literal expected values, then apply the minimal surgical fix at the root boundary.
9. Run a Sibling Sweep (`git -C <repo> grep -n -w -F -I`, `<plugin>/shared/source-access.md`) for adjacent call sites sharing the same flawed pattern.
10. Verify the full affected suite passes, temporarily revert the fix to confirm the test fails again, restore the fix, and confirm `rg` finds zero leftover `[DEBUG-*]` probes.
