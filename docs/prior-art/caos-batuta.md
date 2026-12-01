---
name: fsantibanezleal/CAOS_Batuta
pinned: https://github.com/fsantibanezleal/CAOS_Batuta/tree/f854580600eddee3612836a9cc324b36c1442420
license: Apache-2.0
studied: 2026-10-18
channel: github
domains: testing, guardrails
use-when: you want proof from git history that every green test run came after a red one
---

# fsantibanezleal/CAOS_Batuta

## Evidence
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/areas/tdd.py#L5 "proves from git history that every green came after a red"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L48 "(red|green|refactor)\] (T-\d{3})"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L795 "has no earlier [red] commit for"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L942 "a red commit holds tests and the lock only"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L322 "a failure of somebody else's test do not"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L325 "a red test must fail before the code exists"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L46 "temporary worktrees get random names that contain no"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L327 "a red reports a failing test of its own, not an empty run"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L494 "nothing ran, so each locked test is reported as not run"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L938 "is not locked with its content at this commit"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1030 "the lock file is append-only"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L12 "The only exemption is a commit whose message carries"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/guards/locked_tests.py#L4 "denies Edit, Write and shell writes"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/guards/locked_tests.py#L9 "only the human approves it"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/hooks/hooks.json#L46-L50 "guard-locked-tests"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1083 "assertion count dropped in"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1086 "weakening marker '{name}' added in"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1080 "how tests are collected changes"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/test_markers.py#L23 ""it.only", "describe.only", "test.only", "it.skip""
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/test_markers.py#L639 "a project cannot remove a default marker by configuration"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/test_markers.py#L664 "whose failure is swallowed (a try that catches AssertionError) is not"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1246 "each locked test must have run, not be skipped, deselected or reported as an expected failure"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L1198 "one process, the real one, so nothing in it can tell a check from a run"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L489 "must equal the tally after"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L499 "lines were added or are missing"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/test_markers.py#L556 "could forge a test run from the inside"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/scripts/batuta_lib/tdd_history.py#L898 "cannot be told from a forged run"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/skills/red/SKILL.md?plain=1#L10 "never by the agent that will write the code"
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/skills/red/SKILL.md?plain=1#L15 "A test that passes before the code exists tests nothing: fix the test."
- https://github.com/fsantibanezleal/CAOS_Batuta/blob/f854580600eddee3612836a9cc324b36c1442420/plugins/batuta/README.md?plain=1#L20 "are not part of this plugin yet"

## Issues and changelog
- https://github.com/fsantibanezleal/CAOS_Batuta/pull/12 "Code that detects a replay worktree can hide intermediate states only"
  - Broke: recorded at merge as a known limit, no user report: product code that recognises the replay worktree can fake red or green at intermediate commits. Fixed: partly; worktrees get neutral random names, the caller's environment is untouched, and the head check runs the configured test command in the real checkout, so only intermediate states stay exposed.
- https://github.com/fsantibanezleal/CAOS_Batuta/pull/12 "In-process forgery that none of the checks sees is an accepted residual"
  - Broke: recorded at merge, no user report: test or product code can forge a run from inside the process. Fixed: not fully; a static Python AST scan for runner patches, replaced streams and parent-process reads, the per-test tally check, and human review of the diff are the controls.
- https://github.com/fsantibanezleal/CAOS_Batuta/pull/7 "F-24: variables and concatenation, a known limit listed in the matrix"
  - Broke: review finding: a shell command built from variables or string concatenation gets past the locked-tests PreToolUse parser. Fixed: accepted as a known limit; a CI twin (`guard scan`) is the backstop.
- https://github.com/fsantibanezleal/CAOS_Batuta/pull/7 "Every internal failure exits 1 with a reason, so it fails open"
  - Broke: by design, a crashing guard exits 1, which Claude Code treats as non-blocking, so the write goes through. Fixed: fail-closed only where the hook entry sets `onFailure: "block"`.
- Provenance: every hit is a self-merged PR with 0 comments and 0 reactions; no tag, and `CHANGELOG.md` holds only `[Unreleased]` with no tdd entry. The plugin README (L20) still says hooks and skills are not part of the plugin while `hooks.json` L46-L50 wires `guard-locked-tests`. Searches run (`gh api search/issues`, `is:closed`): test (15), skip (11), tdd (3), red (7), lock (5), mutation (0), bypass (0), forge (0).

## Lessons
- A red counts only when one of the new tests fails by its own name: exit 0, zero tests run, or another test's failure is not red (L322-L327): touches `plugin/skills/dev/SKILL.md:35` (Build has no Red step) and `:38` (report records the red output); gap; cost low, a skill clause run in-session before the first source edit.
- History replay: each `[red]` commit is checked out in a neutrally named temporary worktree and its new tests must fail there (L46, L325): touches `plugin/skills/dev/SKILL.md:36` and `plugin/shared/scripted-checks.md:16`; gap; cost high, and it needs the tests in git history.
- `[red]`/`[green]`/`[refactor] T-NNN` commit grammar, green without an earlier red fails, red holds tests and the lock only: touches `plugin/skills/dev/SKILL.md:36` (message per `commit-pr.md`); gap; cost medium, and it changes team-facing commit subjects.
- Zero tests is not green, in the red run and the verify run (L327, L494): touches `plugin/shared/scripted-checks.md:16` and `plugin/shared/source-access.md:51`; gap, overlaps the nizos-tdd-guard card; cost low, require a non-zero count of tests run in the verify output.
- Locked test files: hash the test files at red, deny later edits except through a human-approved change request (locked_tests.py L4, L9; hooks.json L46-L50): touches `plugin/skills/dev/SKILL.md:37` and `plugin/hooks/hooks.json:11-13` (role-gate is the same PreToolUse shape); gap; cheap form low (hash after the red run, compare at verify, report drift), full deny-guard high (Batuta needs a shell parser across many spellings and still leaks via F-24).
- Weakening detector: a skip, only or todo marker added, an assertion count that drops, or a changed test-collection config fails unless approved (L1080-L1086; JS list at test_markers L23-L24; configuration can only add markers, L639): touches `plugin/shared/scripted-checks.md:16` and `plugin/agents/reviewer.md:31` (local tests are outside every diff the reviewer reads); gap; cost low to medium, a regex count over the local test files at red and at verify; Batuta reads only pytest settings files for deselection, so vitest or jest `exclude` and `passWithNoTests` are not covered by its design.
- Locked-test runtime presence: every test locked at red must appear as run and passed in the verify run, not skipped, deselected or expected-failure, whatever config, hook or import caused it (L1246, L1198): touches `plugin/shared/scripted-checks.md:16`; gap; cost medium (per-test output from the runner's JSON or JUnit reporter); the strongest P2 form because it checks the run, not the source.
- Result tally consistency: per-test result lines must equal the runner's own summary counts (L489, L499): touches `plugin/shared/scripted-checks.md:16`; gap; cost medium (parsers only for unittest verbose, pytest `-rA` and JUnit XML); it defends against forged output, not against an agent weakening tests.
- Runner forgery scan: an AST scan for runner patches, stdout or stderr replacement, parent-process reads and non-literal `exec` (test_markers L556, tdd_history L898): touches nothing in the kit; gap; cost high (Python-only; the kit's repos are TypeScript frontends, `plugin/skills/dev/SKILL.md:10`); the author records the in-process residual as accepted (#12).
- Tests written by a separate agent from the code (red SKILL L10): touches `plugin/skills/dev/SKILL.md:35` and `:37` (the kit already spawns `tedy:reviewer`); gap; cost medium, a test-author subagent before Build.
- Surface, red counts only by own failure: skill line in dev Build. Claude Code: no disqualifier. Kit: survives as an in-session rule.
- Surface, history replay: a `tdd check --replay` style script on Stop or before push. Claude Code: no disqualifier. Kit: disqualified in client repos, because the user's tests stay local and untracked (`plugin/shared/source-access.md:51`), so no commit holds them.
- Surface, red/green commit grammar: git-gate PreToolUse on `git commit`. Claude Code: no disqualifier. Kit: disqualified by the same `source-access.md:51` constraint and by the team's commit convention (`plugin/skills/dev/SKILL.md:36`).
- Surface, zero tests not green: skill line in dev Verify. Claude Code: no disqualifier. Kit: survives.
- Surface, locked test files: PreToolUse on Edit, Write, MultiEdit, NotebookEdit and Bash, with the lock file outside git. Claude Code: the F-24 shell-variable bypass (#7) is a known limit of every Bash-parsing PreToolUse gate, the kit's role-gate included; the #7 fail-open mode is already avoided, since every kit PreToolUse gate sets `onFailure: "block"` (`plugin/hooks/hooks.json:7`, `:13`, `:19`, `:25`, `:31`). Kit: survives in the cheap hash-and-report form; the committed append-only lock is disqualified by `source-access.md:51`.
- Surface, weakening detector: skill line in dev Verify, or a small script it calls. Claude Code: no disqualifier. Kit: survives.
- Surface, runtime presence: skill line in dev Verify reading the runner's per-test report. Claude Code: no disqualifier. Kit: survives.
- Surface, result tally: a script in dev Verify. Claude Code: no disqualifier. Kit: dropped on threat model; the kit's agent weakening tests is P2, forged runner output is not.
- Surface, runner forgery scan: a script in dev Verify. Claude Code: no disqualifier. Kit: dropped on threat model and language; Batuta itself leaves the residual open (#12).
