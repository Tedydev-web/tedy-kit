---
name: globalmpc/backendskills
pinned: https://github.com/globalmpc/backendskills/tree/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac
license: MIT
studied: 2026-11-18
channel: github
domains: evals, backend
use-when: you build a with/without skill benchmark whose checks the agent must not see, and need proof each check can fail
verdict: IMPLEMENTED
stars: 60 (created 2026-11-05)
---

# globalmpc/backendskills

Not archived. `bench/run.sh` copies a fresh app and database per run, installs the skills only in the `with` arm, runs Claude Code from a clean config folder, then copies the hidden check in after the agent finishes and runs it on a reset database. A test proves every hidden check fails a naive reference on exactly the listed sub-checks and passes a safe one. 15 tasks, `run-all.sh 5` for 5 runs per task per model. The headline numbers are the author's bench (the screen's note stands): issue #1 counted 20 of 25 mistakes in two tasks, and found that the skills and the checks share examples.

## Evidence
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/run.sh#L6-L9 "the hidden check (tasks/<task>/check.test.ts, never visible to the agent) runs on a freshly reset"
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/run.sh#L76-L77 "mkdir -p "$work/hidden-check""
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/run.sh#L52-L55 "so results stay tied to a skill version even when the skills were edited but not committed"
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/test/checks.test.mjs#L1-L2 "Each hidden check must fail the naive reference (the typical mistake) on exactly the expected"
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/test/checks.test.mjs#L73-L80 "assert.deepEqual(naive.failed, [...expected].sort());"
- https://github.com/globalmpc/backendskills/blob/f1e2139bb8ba98c6534b6af3fb63d1240dc9bfac/bench/README.md#L13-L17 "Runs where the agent itself errors (API error, usage limit, timeout) are left out"

## Issues and changelog
- https://github.com/globalmpc/backendskills/issues/1 "These skills get copied literally, so the bugs in the "Good" examples matter most."
  - Broke: the rate-limit example never expired its window (accounts locked for good), a lockout could be used against a victim, and a charge that succeeded could be reported as failed. Fixed: PR #3 (merged 2026-11-09, empty body) edited the three SKILL.md files, `bench/run.sh` and `bench/README.md`; at the pinned head `skills/api-endpoint/SKILL.md` lines 62-65 reset `n` and `since` after 15 minutes and lines 73-75 name the lockout trade-off and a reset link.

## Lessons
- Prove every eval check against a naive reference (must fail on exactly the listed sub-checks) and a safe reference (must pass) before spending on agent runs: touches plugin/skills/dev/SKILL.md:37 (break or revert the change and see the new test fail) and docs/adr/0011-kit-development-standard-canon.md:29 (no live eval runner; plugin/evals holds results only); overlap for code tests, gap for evals; cost medium.
- Store a hash and a copy of the exact skill files each run used, so a result stays tied to an uncommitted skill edit: touches KB card lloydjf/ratchet (index line 340, baselines record the skills commit); gap in the kit; cost low.
- Treat the "Good" examples in a skill as code that gets copied literally, and review them for bugs like code: touches plugin/shared/style/ and plugin/skills/*/references/ (examples not audited in this study); gap; cost low.
- Write some tasks without reference to the skill, because checks that share the skill's examples cannot show the skill generalises: touches KB note llm-judge-needs-swapped-order-binary-holdout (index line 356, holdout inputs); overlap in the KB; cost medium.
