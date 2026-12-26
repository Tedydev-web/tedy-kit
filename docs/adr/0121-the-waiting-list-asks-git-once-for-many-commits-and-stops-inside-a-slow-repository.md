# 0121: The waiting list asks git once for many commits, and stops inside a slow repository

Status: accepted 2026-12-26 (the maintainer approved it after the counts below). Corrects the squash check and the time limit of [ADR 0083](0083-track6-pr-safety-prd-sharding-wcag-hitl-wizard-and-eval-hardening.md). The text of the list stays as [ADR 0119](0119-the-waiting-list-shows-one-row-per-work-and-a-published-batch-leaves-it-by-itself.md) decided it.

## Context

`SessionStart` prints the waiting list, and the first request of a session waits for that hook. One line of the list counts branches and worktrees. To say that a worktree is safe to prune, `auditWorktrees` looks for a squash merge: since `v0.56.0` (2026-12-07) it ran `git diff-tree` and `git patch-id` once for each of up to `50` commits, for each worktree that was not merged.

Counted on 2026-12-25 in the transcripts of the maintainer's machine since 2026-11-20:

1. **The start-up became slow in the week after that release.** In the largest project the median was `0.46` to `0.66` seconds before it and `7.2` to `8.8` seconds on every day from 2026-12-08 to 2026-12-15, over `615` runs. The release brought a cost for each worktree, and their number set its size: on the afternoon of 2026-12-15, with the same code, the printed list went from `10` to `13` mentions of a worktree for each start to `3` at most, and the median from `9.8` to `0.6` seconds. A second project had a median of `9.1` and `12.5` seconds on its two days, over `48` runs. Today the hook needs `19.1` seconds there on an idle machine, more than its limit of `15`. No start was cut off there yet (the longest took `14.8`).
2. **Two compactions lost the active role.** The hook has a limit of `15` seconds. On 2026-12-25 two runs of `SessionStart:compact` passed it (`15,151` and `15,268` ms), and Claude Code threw their whole output away, the reminder of the role with it.
3. **The list's own limit of `8` seconds could not help.** It was read between repositories, never inside one, and no test covered it.
4. **Four answers were wrong.** Tests written for this change showed a worktree called squash-merged, and so safe to prune, when the branch also moved a submodule, when the merged change differed only in indentation, and when it differed in one byte of a file that is not UTF-8. A real squash merge was missed when the user has `diff.*` settings of their own.

## Decision

1. **One call for many commits (`plugin/lib/pending.mjs`).** The commits that are on no remote are read once per repository and counted for each branch from that one answer. For the squash check, one `git diff-tree --stdin --raw` lists the files of all `50` commits, and a patch id is computed only for a commit that touches exactly the files of the branch.
2. **Both sides of the comparison come from `git diff-tree`, and the patch id is `--verbatim`.** The user's settings no longer reach it, whitespace counts, and the patch is passed on byte for byte. A git older than `2.39` has no `--verbatim`; there no worktree is called squash-merged, so the list stops offering it as safe to prune, and does not say why. The README names the version.
3. **The limit is read before each worktree, not only before each repository.** A check that has started is finished. A list that ran out of time says how many worktrees it left out. After a compaction the limit is `2` seconds instead of `8` (`plugin/lib/session-hooks.mjs`), because the role reminder waits for them.
4. **The list says the same as before**, at a start, a reopening and after a compaction.

## Prior art

- max-sixty/worktrunk at `056528d5` (Apache-2.0, studied 2026-12-25, via github)
  - card: max-sixty-worktrunk
  - https://github.com/max-sixty/worktrunk/blob/056528d53e0b20d787add1cb0f5a0cb409474cc7/src/git/repository/integration.rs#L472 "Uses `--verbatim` (not `--stable`) to avoid false positives from"
  - https://github.com/max-sixty/worktrunk/pull/2821 "for any user with non-default diff config the two sides never agreed on a byte-identical change"
  - Lesson: the same check in a tool for worktrees had two of the four wrong answers, and both sides must come from the same plumbing command.
  - Taken: `--verbatim`, `git diff-tree` on both sides, the commit list on standard input. Not taken: answers kept on disk by commit id, because a second copy of the state goes stale (ADR 0008).
- mksglu/context-mode, issue 1457 (Elastic-2.0, studied 2026-12-25, via github)
  - card: context-mode
  - https://github.com/mksglu/context-mode/issues/1457 "On a cold page cache, `SessionStart:compact` is cancelled at 5 s."
  - Lesson: a compaction hook whose work grows with history is cut off, and the session then loses what the hook should have given back. Their cure is the same: read only what can be printed.
  - Taken: the idea. Nothing was copied.
- Claude Code, hooks reference (official docs, studied 2026-12-25, via web)
  - https://code.claude.com/docs/en/hooks#timeouts "Claude Code cancels it and discards its output"
  - Lesson: a slow part of a hook takes the fast parts down with it.
  - Taken: a limit of its own for the slow part. Not taken: `async`, whose output reaches Claude only on the next turn, after the answer that needed the role.

no social prior art: 2026-12-25 x: "detect squash merged git branches patch-id diff-tree stdin fast"; reddit: "Claude Code SessionStart hook slow timeout context lost after compaction"

sweep-receipt: sha256:ac4de5fe3ece484ff9a67f1dd90018d89cfbe8e8b0c2a445c01a10fc20c6b68d (github, x:need_login, x_fallback, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex:error, lobsters, 37 hits)

position: none (no position page covers what a session start may cost)

## Consequences and kill criterion

- A squash merge whose commit was reformatted on the way in is no longer recognised. The worktree is listed as not merged, the direction that never deletes.
- Only the `50` newest commits since the fork are read, as before. A squash merge that was reverted later still counts as merged, as before: its change is in the history of the base branch.
- The limits cover the `git` reads of the list, between checks: with a `git` that needs `0.4` seconds for each call, a limit of `1` second ended after `2.8` seconds. A `git` that hangs can still cost the hook its output. The other parts of the hook have no common limit.
- The gain was measured on an idle machine. Under load it is unknown.

**Checked, 2026-12-25.**

- The whole hook, old and new code in turn, same text in every run: the largest project, which has fewer worktrees now than in the slow week, `2.30` to `1.06` seconds (`5` runs for each of start, reopening and compaction), the second project `19.07` to `0.48` seconds (`1` run each). The `git` processes of the list went from `292` to `130` in the largest project.
- The list and the answer for each worktree are identical in all `8` mapped projects.
- The squash answer is identical for `217` real branch tips, `25` of them squash-merged: `151.4` seconds before, `5.5` after.
- `plugin/tests/pending-git-calls.test.mjs`: six of its eleven tests fail on the old code (the four wrong answers in three tests, the number of processes, the limit inside one repository, the role after a compaction with a slow `git`). The other five hold what must not change: the answers and counts, also when `git` cannot give many commits in one call, and that no program named by a repository is run.
- The new code was broken on purpose in `25` ways. The tests catch `22`. The other three change no answer: two make the file filter coarser, so more patch ids are computed, and one drops two flags that `git diff-tree` does not need.

**Kill criterion.** Thirty days after the release, counted from the transcripts: a `SessionStart` hook of the kit was cut off by its limit, or its median is over `2` seconds in a project with at least `10` runs. Then the count of worktrees leaves the session start. A worktree called safe to prune whose change the base branch never received removes the squash check.
