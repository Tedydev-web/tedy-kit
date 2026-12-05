# Systematic Root-Cause Debugging Protocol

Load on demand when diagnosing non-trivial bugs, test failures, race conditions, or production regressions (`0` idle tokens otherwise).

## 1. Two-Hypothesis Falsification Before Editing

1. **Reproduce the exact failure signal first:** Capture the verbatim error, stack frame, HTTP payload, or failing assertion before touching source code.
2. **Hold at least two competing hypotheses:** Write down Hypothesis A and Hypothesis B with the exact causal chain (`input -> boundary -> state -> symptom`) and one cheap read/probe that falsifies each. Same symptom as an earlier bug is a hypothesis, never proof.
3. **Trace backward to the first corrupt boundary:** Fix the defect where invalid data or state first enters or transitions, never by slapping defensive null-checks or `try/catch` around the downstream crash site.

## 2. Boundary Bisection & Multi-Layer Isolation

- **Multi-component flows (`UI -> API -> Service -> DB/Queue`):** Log or inspect the exact payload at the midpoint boundary once (`git bisect` for regressions across commits) to cut the search space in half per probe instead of guessing across layers.
- **Concurrency, races & flaky tests:** Suspect shared mutable state, unawaited promises, missing `AbortController` cleanup, clock/timezone assumptions, or non-atomic read-modify-write (`TOCTOU`). Reproduce race windows with synchronized `Promise.all` / barrier bursts rather than `sleep()` delays.
- **Two-strike escalation:** If two consecutive fix attempts fail to make the reproduction test green, **stop patching** — revert the failed attempts, re-read the full execution path and caller assumptions, and verify whether an environmental or contract mismatch explains both failures.

## 3. Red-Green-Revert Proof & Sibling Sweep

1. Write a deterministic test that fails on the exact assertion before editing production code.
2. Apply the minimal surgical fix at the root boundary and run the full affected suite.
3. Search the repository (`rg`) for sibling call sites sharing the same flawed pattern (`Sibling sweep` in `<plugin>/shared/source-access.md`) and verify the test fails again when the fix is temporarily reverted.
