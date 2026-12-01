---
name: jwuthri-cloud/Tracely-ai
pinned: https://github.com/jwuthri-cloud/Tracely-ai/tree/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4
license: MIT
studied: 2026-11-18
channel: github
domains: evals, qa
use-when: you turn a real agent failure into a regression case that replays offline in CI and blocks the change that would bring it back
verdict: IMPLEMENTED
stars: 948 (created 2026-10-11)
---

# jwuthri-cloud/Tracely-ai

OUT OF WINDOW: created 2026-10-11. Not archived. Promoting a failing trace captures every tool and LLM call in order into a fixture bundle; the SDK's `fixtures()` replays it strictly, raising `ReplayError` on a call the recording cannot answer instead of running it live; the CI action gates the PR on the promoted suite. One limit on "no model cost": the agent's own calls replay from fixtures, but optional quality checks are graded by a judge model, and a judge that cannot run marks the case INCOMPLETE.

## Evidence
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/backend/tracely/domain/regression/fixtures.py#L1-L5 "Hermetic replay fixture bundle: the recorded tool/LLM calls captured at promote time."
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/backend/tracely/domain/regression/fixtures.py#L84-L88 "a recording that cannot be read must surface as an execution"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/sdk/tracely_sdk/__init__.py#L1352 "def fixtures(bundle: dict | None, *, strict: bool = True)"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/sdk/tracely_sdk/__init__.py#L1497 "raise ReplayError(reason, kind, key, msg"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/backend/tracely/services/regression_service.py#L182-L189 "asserting the recorded args would assert the bug"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/backend/tracely/domain/regression/outcome.py#L8-L12 "the candidate has NOT been shown to pass"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/backend/tracely/domain/regression/outcome.py#L206-L234 "if incomplete > 0:"
- https://github.com/jwuthri-cloud/Tracely-ai/blob/8c5c3d7e4ace9d8e2735049c8cfb8a4d91a6e1d4/.github/actions/tracely-gate/action.yml#L98-L99 "a check that CANNOT run must"

## Issues and changelog
- none read (issue #24 is an unsolicited scanner pitch, not a failure and fix; the rest are dependency bumps)

## Lessons
- A regression case built from a failure must be shown to fail on its own source run, or it stays a draft, and it asserts tool names rather than the recorded (buggy) arguments: touches plugin/lib/review-calibration.mjs:9-14 (ledger kinds decision, dismissal, lesson; no fail-on-source check) and KB note retire-agent-rules-by-replay (index line 246); gap; cost medium.
- Give a gate four outcomes: FAIL for a real regression, INCOMPLETE when a required check could not run, NO_COVERAGE when nothing was exercised, PASS only when every required check ran: touches plugin/shared/scripted-checks.md:16 (0 tests executed is not green); overlap; cost low.
- Make test doubles fail closed: a call the recording cannot answer must raise, never fall through to a default: touches plugin/tests/fake-gh-for-tests.mjs:35 (an unmatched call returns `fx.default ?? ""`); gap; cost low.
