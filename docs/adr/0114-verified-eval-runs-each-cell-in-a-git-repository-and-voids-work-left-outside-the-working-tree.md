# 0114: The verified eval runs each cell in a git repository with one base commit, and work left outside the working tree voids the cell

Status: accepted 2026-12-22 (the maintainer chose "make the eval match real use" among four options, after `$0` checks overturned the five-line plan approved earlier the same day; `+0` changes to any `SKILL.md`, agent file, gate or `agent-core.md`). Amends [ADR 0113](0113-verified-eval-answers-a-stopped-run-once-and-grades-what-it-builds-after-the-reply.md) (its untouched-workspace rule now also needs a repository with no new commit, no stash and one worktree).

## Context

The plan approved first was to remove two wasted calls of `/tedy:dev` in a folder without a project map: the lookup after `project-map.mjs resolve` fails, and the test command the git gate refuses. Three checks on 2026-12-22, run before any kit file was edited, withdrew it.

1. **The lookup comes from the fixture.** `resolve` already prints the standalone hint inside a git work tree ([ADR 0111](0111-gate-false-denies-on-valid-reads-tester-temp-helpers-and-headless-eval-grading.md), decision 5). The workspaces of the ADR 0113 baseline held no repository, so `resolve` printed `run /tedy:setup`, and `8` of the `11` single-turn kit cells where `/tedy:dev` ran then read `shared/setup-flow.md`. In the maintainer's own transcripts from 2026-10 to 2026-12, `18` `resolve` calls reported no map and `3` were followed by that read within six tool calls.
2. **Rewriting the refused command stays rejected.** Claude Code documents `updatedInput` for a `PreToolUse` hook on Bash. [ADR 0007](0007-considered-and-rejected.md) rejected a Bash rewriter through that field and [ADR 0046](0046-a-test-run-piped-into-tail-or-head-is-refused-before-it-runs.md) did not take "rewriting the agent's command silently". Of the `11` refused test commands in those cells, `7` end in `head`, where `pipefail` exits `141`; a rewrite would cover `2` cleanly and `4` at most.
3. **The saving was below its own gate.** A token-weighted split of the `11` cells puts the lookup at about `6.6%` of a cell and the refused call at about `6.0%`, while the cost of one task at `n=3` spreads by `4%` to `28%`. The plan's keep rule was a `15%` drop of the median.

What remained is a fidelity fault of the eval: it measured `/tedy:dev` on a path the maintainer's sessions seldom take.

## Decision

1. **Every run starts in a repository (`seedWorkspaceRepository` in `plugin/lib/verified-eval.mjs`).** After the fixture files are written, and again before each infrastructure retry, the harness runs `git init -b main` with an empty template, sets a local `user.name`, `user.email` and `commit.gpgsign=false`, and commits every fixture file as one commit with a fixed date. Both arms and both hosts get the same repository. The harness's git commands ignore global and system configuration, hooks and the file-system monitor, and stop repository discovery at the run root. A failed seed throws before the model is launched.
2. **No remote.** A push, a pull request and the reviewer run that precedes a push cannot happen and stay unmeasured. The fixed reply of ADR 0113 keeps its sentence telling the run to work in the folder as it is.
3. **Work outside the working tree voids the cell (`workspaceRepositoryState`, `repositoryVoidReason`).** The grader reads files under the workspace. After the last turn the harness counts the commits reachable from any ref, the stash included, but not from `HEAD`, and counts worktrees. Any such commit, or a second worktree, sets `execution.reason` to `work-outside-working-tree`; a repository the harness can no longer read sets `workspace-repository-unreadable`. Either one is an `error`, never a pass or a fail. Commits on a branch that is still checked out are graded from the working tree as before.
4. **A stop is untouched only if the repository is too.** The reply of ADR 0113 is sent when the files equal the fixture, no commit was added, nothing is stashed and one worktree exists. A run that committed elsewhere and then asked gets no reply and is an `error` by decision 3.
5. **The result carries the repository state (`repository`).** `baseCommit`, `headCommit`, `branch`, `commitsAfterBase`, `commitsOffHead` and `worktrees`, so a baseline can report what a run did with git.
6. **Left out.** No kit rule, skill, agent or gate changes. The no-map hint outside a git work tree stays `run /tedy:setup`. No hook rewrites a command.

## Prior art

- UiPath/coder_eval (Apache-2.0, studied 2026-12-22, via github)
  - card: coder-eval
  - https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L672 "Optional: pin to specific commit"
  - https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L688 "The framework automatically ignores `.venv`, `.git`, `__pycache__`, `node_modules`"
  - https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/src/coder_eval/sandbox.py#L418 "Clone a git repository into the sandbox."
  - Lesson: A task can start in a repository pinned to one commit, while files copied from a template arrive without `.git`, so whether the agent works inside a repository is a choice of the task source and changes what the agent sees.
  - Taken: One pinned starting commit per task, the same for every arm.
  - Not taken: Cloning from a URL, because the fixtures are small inline trees and a clone adds a network dependency and a task-authored URL to a contained run.
no social prior art: 2026-12-22 x: "coding agent eval workspace git repository base commit fixture grade working tree"; reddit: "coding agent eval workspace git repository base commit fixture grade working tree"
sweep-receipt: sha256:b82564bbb852c7b2e46c5f548b065e4a023dd151703adfde7336d6f5bda1364c (github, repo_issues, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 84 hits)

position: research-governance conforms

## Consequences and kill criterion

**Checked, 2026-12-22.** `plugin/tests/v088-eval-git-workspace.test.mjs` (`10` tests, `8` red before the change): the workspace is a clean repository on `main` with one commit, a local identity, no remote and no hooks in both arms; `resolve` there prints the standalone hint; a hostile global git configuration with forced signing, a failing hook and another default branch does not reach the base commit; a stop that only asked still gets its reply; work on a checked-out branch is graded; work on a branch the run left, stashed work, a second worktree and a removed repository are errors; a stop that committed elsewhere gets no reply; and the calibration verdicts of a fixture (reference passes, base and decoy fail) are the same with a repository in the workspace.

- **Positive:** The kit arm now meets the hint the kit prints in a real repository, and a run can branch and commit as `/tedy:dev` asks.
- **Negative / Risk:** The `90`-cell baseline of ADR 0113 ran without a repository and is not comparable across this change; a ratio between the arms needs both measured after it. A repository with no remote is still not the maintainer's daily path, which has a project map, a tracker and a pull request. A run that keeps its work on a branch and returns to `main` is voided, which costs a paid cell.
- **Kill criterion:** If one baseline voids more than two cells with `work-outside-working-tree`, grade the ref that holds the work or drop the void. Return to a plain folder if a traced run writes outside its run root through git, or if the repository state cannot be read in a cell whose run left `.git` alone.
