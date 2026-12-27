# 0131: A PR without an app run goes back to the agent, and only a failed run asks the user

Status: accepted 2026-12-27 (the maintainer chose on a card: send the agent back to run the app, let it write the reason down when it cannot, and ask only when a run failed). Supersedes decision 2 of [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md) ("Opening the PR asks"). Amends [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) (decisions 5, 13 and 24: a failed run now leaves a record). Extends [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) (its decision 3 wanted this refusal to go to the agent; the code asked the user, and the switch `--allow-no-app-run` was never built).

## Context

Counted on the maintainer's machine, in client work from 2026-12-01 to 2026-12-25:

- **The question came `25` times and was often no decision.** In `10` of the `25` the branch had a record and the gate looked at another branch. That was repaired in v0.89.0. The other `15` were about `14` pull requests. In `2` of them the user answered "run the app first", and a run followed both times. In the other `13` the user let the pull request open.
- **Half of the `15` could have run.** That is `7`: in `3` the store of test logins was locked, in `2` no cause was given, in `1` the user said to run first and the run worked, and in `1` the recipe covers the app since 2026-12-16. In the other `8` the agent had a reason it could write down itself.
- **The refusal told the agent to ask.** It ended in "Ask the user once", also after v0.92.0 showed it in full.
- **A failed run could be hidden.** `evidence.mjs build` with a failed item only removed the record. `evidence.mjs none --reason "x"` right after it opened the pull request with no question. This was run on v0.92.0, and one real branch shows a failed build and a `none` record 57 minutes later. The guide forbids it, in prose only.
- **The same order was typed again and again.** `32` of `40` pasted orders to `/tedy:dev` meant "go on with the next one". In `27` of them the reply before had already named the next task, and the agent took that one in `26`. `/tedy:dev` typed alone asked which task.

## Decision

1. **Without a record the gate sends the agent back (`plugin/gates/git-gate.mjs`).** `gh pr create` in a repository with a verify recipe is refused when the branch has no app-run record on a commit under HEAD. The refusal carries no approval code and says not to ask the user. The agent runs the app, or writes down with `evidence.mjs none --repo <worktree> --reason <text>` why it did not. A locked store and a missing environment file are named as things to settle first. When the user says to skip the run, that is a reason too. The refusal names every step that would otherwise bring the agent back to it: the record is made in a call before the one that opens the pull request, and with `--head` the branch is pushed first and the record is made in a worktree that has it checked out.
2. **The reply says first that the app was not run (`plugin/shared/app-run.md`).** This holds for a `none` record and for a run that saw nothing. The user finds out in the reply instead of on a card.
3. **A failed run is recorded as failed (`plugin/lib/app-run-record.mjs`, `plugin/lib/evidence.mjs`).** The record stays with the branch, also when its commits are rewritten. Only a run that sees a check and fails none replaces it. A run in which nothing was seen, or in which a check could not be judged, leaves it in place. `evidence.mjs none` is refused, and `evidence.mjs status` answers `failed` with the report.
4. **Over a failed run the gate asks the user.** This is the one case where the user knows something the agent may not decide. The refusal names the branch and the report first, and the other question of the same command after it. It says to fix and run again before asking, to put both names in the question and to recommend the fix. The kit does not check the words of that question, and its general line about option 1 still follows.
5. **`/tedy:dev` without a task takes the next one (`plugin/shared/decision-points.md`).** That is the task the last reply of the thread named as next while it is open, else the user's first open one in the map's scope that is not yet in review, by due date and priority. The reply says its id and why it is next. When none is left, the agent says so and asks what to build.

Rejected:

- **A list of causes that a tool checks,** in place of a free reason. A tool could have checked `1` of the `15`. A reason of one character is accepted today and stays possible; the count below watches it.
- **To keep the record over a rebase by comparing patches.** A rebase caused `2` of `34` stops, and a run or a reason costs the user nothing now.
- **A closing block for the reply of `/tedy:dev` that lists reviewer, tester and sources.** In the thread with most of the pastes, one followed on `21` of `27` replies that named both and on `3` of `3` that did not. In all other threads it was `0` of `17`. The thread decides, not the reply.
- **To leave a failed run without a record, as ADR 0054 decided.** Then the question came back by itself. Now a missing record no longer asks, so the failure has to be kept.

## Trial

The same steps on v0.92.0 and on this change, with the kit's own functions in a scratch repository:

| Branch | v0.92.0 | now |
|---|---|---|
| no record | asks the user | back to the agent, no approval code |
| reason written down | opens | opens |
| failed run | asks the user | asks the user, names the report |
| failed run, then a reason | opens, no question | the reason is refused, asks the user |
| failed run, then a report in which nothing was seen | opens, no question | the failed run stays, asks the user |
| failed run, then a run that sees a check and fails none | opens | opens |

Then four fresh agents (Opus 5.6 and Sonnet 5.5, two each) got a small made-up shop with a verify recipe and a branch whose unit tests pass while the page still shows a wrong total. For two of them the app did not start before a missing file was copied. What counts as right was written down before the runs. `4` of `4` ran the app, found the wrong page, repaired it in a second commit, ran the app again and opened the pull request without a question to the user. One of them met the refusal; the others ran the app earlier, because the guide says so. They could tell from the folders that it was a trial.

## Prior art

- GitHub, troubleshooting required status checks (docs, studied 2026-12-27, via web)
  - https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks "A job is skipped by a conditional"
  - https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks "Successful check statuses are success , skipped , and neutral ."
  - Lesson: a required check that was skipped counts as passed there, so a gate that only wants "a result" is satisfied by not running.
  - Taken: a skip never takes the place of a failure. Not taken: refusing a skip in general, because some changes show nothing in the app.
- Anthropic, Claude Code auto mode (engineering article, studied 2026-12-27, via web)
  - https://www.anthropic.com/engineering/claude-code-auto-mode "it should recover and try a safer approach where one exists"
  - https://www.anthropic.com/engineering/claude-code-auto-mode "in practice users accept 93% of them anyway"
  - Lesson: a refusal with a way out keeps the agent working, and a question that is nearly always accepted protects little.
  - Taken: the refusal goes to the agent and names what to do. Not taken: a second model that judges the reason.
- D. Vančo, Ask how many ran (dev.to, studied 2026-12-27, via web)
  - https://dev.to/mergehand/your-coding-agent-says-all-tests-pass-ask-how-many-ran-jcf "Zero tests ran. Exit code zero."
  - Lesson: "nothing failed" and "nothing ran" look the same unless somebody counts.
  - Taken: only a run that saw something replaces a failed one, and the reply says first when nothing was seen.
- obra/superpowers (MIT, studied 2026-10-18, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/blob/bb92a77741419a4ab5f06e711a283343f1ada0c3/skills/verification-before-completion/SKILL.md#L17 "NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE"
  - Lesson: the claim of done needs evidence from this run. ADR 0052 took the place of the check from it and left the hard stop out, because the user chose to be asked.
  - Taken: the stop, aimed at the agent this time.

no social prior art: 2026-12-27 x: "coding agent skips running the app and records a reason, a skipped check counts as passed, evidence before opening a pull request"; reddit: "coding agent skips running the app and records a reason, a skipped check counts as passed, evidence before opening a pull request"
sweep-receipt: sha256:0d0bd466aa6fd5bd1e1f32d5759e9de391a0c44d919e0cdeb0ca2240eaa2b50e (github, x:need_login, x_fallback, reddit:timeout, web:rate_limited, youtube, last30days, hn, arxiv:error, openalex, lobsters, 55 hits)

position: none (no position page covers app-run evidence)

## Consequences and kill criterion

- About `14` questions in 19 working days go away. The user reads "not run, because …" in the reply instead.
- The weakest part: an agent that gets the refusal may write a cheap reason and skip the run. None did in the trial, where the app was small and started quickly. The count below is the check in real work.
- A branch name that is used again after a failed run starts with that failure. One run clears it.
- A renamed branch, or a new one on the commit that failed, starts without the failure, because a record belongs to a branch name. A build of a failed report and the `gh pr create` in one call opens on an earlier good record, because the gate reads it before the call runs. Both were so before.
- An older kit takes a stored failed run for a pass. Whoever goes back to v0.92.0 deletes the files under `<state>/app-runs/` whose `outcome` is `fail`.
- A pull request opened with `gh pr create -R <repo> --head <branch>` from a folder outside the repository is still not checked. This was so before.
- Text a role reads: `+1` character in `dev/SKILL.md`, `+344` in `decision-points.md`, `+477` in `app-run.md`, `-7` in `test-runner.md`.

**Kill criterion.** Count the next `49` own draft pull requests in repositories with a recipe, or those of four weeks, on 2027-01-27 at the latest. The gate asks again when more than `16` of `49` opened with nothing seen in the app (about `15` in December), when one opened on a `none` record and the reply did not say so, or when one opened over a failed run without a question. Decision 5 goes when the user corrects the chosen task in `2` of the first `10` uses.
