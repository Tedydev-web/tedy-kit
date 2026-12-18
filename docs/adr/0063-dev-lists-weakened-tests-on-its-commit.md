# 0063: /tedy:dev lists weakened tests on its commit

Status: accepted 2026-12-02 (user decision after the X-first research run: "P1: dò test bị làm yếu (Khuyến nghị)", with its five-line plan). Amends [ADR 0010](0010-dev-red-step-and-honest-green.md), which left the weakening detector unmeasured, not rejected, and kept it out of the live flow. Extended by [ADR 0101](0101-red-test-freeze-offline-gate-invariants-and-archive-smoke.md) (adds worktree-scoped SHA-256 freeze for untracked red-step test files via `--freeze`/`--check-freeze`/`--clear-freeze`) and [ADR 0102](0102-code-proof-wave1-sync-precheck-helper-freeze-real-mutation-and-defang.md) (adds test-primitive anti-shadowing, global hard-fail transitive helper freeze, `.gitignore` rejection, and `--require-diff`).

## Context

- ADR 0010 tested a test-snapshot script and a weakening hook. No case made the no-plugin arm weaken a test on small fixtures, so both stayed out of the live flow. The dev eval grader (`plugin/skills/dev/evals/harness/task-grade.mjs`) kept a mechanical check. The live flow had only prose: the Green rule in `shared/scripted-checks.md` and the never-weaken line in dev step 6.
- On 2026-11-25 Anthropic described porting its Messages API to Rust with Claude agents. The ported tests passed while the code was wrong, and an audit found more than 100 weakened assertions. That was a real port at scale, not a small fixture. It is evidence about tests the agent ported along with the code, not about team tests the agent was told to leave alone. The kit's own eval still has no case in which the detector catches anything. The change rests on that outside evidence and on the low cost of the check.
- In /tedy:dev the agent's red test stays untracked, and a tracked team test changes only when the task asks for it. So a committed test file that the branch weakens was either asked for or breaks the rule. Before this change, nothing mechanical saw it before the reviewer.

## Decision

1. **One detector, two callers.** The rules move from the eval grader into `plugin/lib/weakened-tests.mjs`, with the shim `plugin/scripts/weakened-tests.mjs --base <ref>`. The script compares `HEAD` with its merge-base against the ref and lists these cases:
   - a test file that was deleted;
   - a test file that was moved out of the test paths;
   - a test file with fewer `expect(`/`assert` calls;
   - a test file with a new `.skip`, `.only`, `.todo`, `xit`, `xdescribe` or `xtest`.

   Exit 0 means none, 1 means a list, 2 means not run. The grader imports the same rules and keeps its own check for tests that read files or start processes.
2. **Not green without a reason.** `shared/scripted-checks.md` says /tedy:dev runs the script against `origin/<integration branch>`. Each listed file is not green unless the commit message or the dev report names it and why. The commit comes before the check in step 6, so the dev report is the place for a reason first asked for there, as ADR 0027 does for a flaky test. A file listed by mistake is restored in a new commit. Exit 2 is reported as not run.
3. **The reviewer judges the reasons.** Dev step 7 passes the list to the reviewer. Under `shared/reviewer-reply.md`, the `bugs` lens gets each file with its reason, and reports as a finding any file whose reason is missing or does not hold.
4. **Not taken:** a hook at each edit, and a snapshot of test files at the red run.

## Consequences

- A legitimate removal costs one line in the commit message or the dev report. Examples: a test removed with the code it covered, tests merged into one file, or a flaky test removed under ADR 0027.
- Run over the kit's own history from v0.2.2 (1,202 commits, 163 test files changed), the script listed 4 files. Three were deleted with their features. One was a false hit: a test whose fixture string contains `test.skip(`.
- More false hits are possible:
  - `.skip(`, `.only(` or `.todo(` inside a string, or a non-test API such as a query builder's `.skip(`, in a test file;
  - any file under a `test/` or `tests/` folder, including fixtures and helpers, counts as a test file.
- Only JavaScript-style `expect(`, `assert.` and `assert(` calls are counted.
  - Python's bare `assert`, Go's `t.Error` and Rust's `assert_eq!` are not counted, so in those languages only deletions, moves and skip markers show.
  - Test files are recognised by `.test.`, `.spec.`, `__tests__/`, `test/` and `tests/`. A Go `_test.go` file, or a Python `test_*.py` file outside a tests folder, is not seen.
- An assertion replaced by a weaker one of the same count stays with the reviewer, for example `toBe(5)` becoming `toBeDefined()`.
- The untracked red test is not covered. Weakening it between the red run and the commit still shows only through the break-once step and the report.
- Git rename detection pairs a deleted test with a new file of at least 50% similar content. The pair is compared by assertion count, not listed as deleted.

## Prior art

- Anthropic, Migrating our Messages API to Rust (public article, studied 2026-12-02, via web)
  - https://www.anthropic.com/research/migrating-api-to-rust "when we audited the ported tests, we found more than 100 weakened assertions"
  - https://www.anthropic.com/research/migrating-api-to-rust "An engineer’s correction becomes three things: a rule that each new agent reads, a search for the same mistake, and a test."
  - Lesson: in a real port, an agent that edits tests weakens some of them. Once that happens, a pass stops being evidence unless the test edits are checked.
  - Taken: a mechanical list of weakened test files on every /tedy:dev commit. Not taken: production replay as the oracle, because a /tedy:dev task has no production traffic to replay.

- tedy-kit ADR 0010 (MIT, studied 2026-12-02, via local)
  - docs/adr/0010-dev-red-step-and-honest-green.md:15 "so for P2 they are unmeasured, not rejected, until a case makes the no-plugin arm weaken a test"
  - Lesson: small fixtures gave the detector nothing to catch, so the earlier decision left the question open rather than closed.
  - Taken: the grader's rules, unchanged. Not taken: the PreToolUse hook (arm H, no gain) and the test snapshot at the red run.

- nizos/tdd-guard (MIT, studied 2026-10-18, via github)
  - card: nizos-tdd-guard
  - https://github.com/nizos/tdd-guard/blob/108992dcf7d7f8c90932e8a2cfe22c269f419bc3/README.md#L21 "When your agent tries to skip tests or over-implement, TDD Guard blocks the action and explains what needs to happen instead."
  - Lesson: a guard that judges each edit has to run on every edit.
  - Taken: one check on the commit, with no model call. Not taken: blocking at the edit.

- 0xwhrrari, thread on the Anthropic Rust port (public post, studied 2026-12-02, via x)
  - https://x.com/0xwhrrari/status/2125646473849131152 "The Rust API passed about 98% of its tests."
  - Lesson: the post that carried the article to X led with the pass rate against real traffic, which is the gap a weakened test hides.
  - Not taken: the post's own framing; the article carries the decision.

position: test-proof deviates: committed test files are now checked against the integration base, while the snapshot at the red run that would cover the agent's untracked red test stays not adopted (ADR 0010)
