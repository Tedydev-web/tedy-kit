# 0052: Opening a PR asks when the branch has no app-run record, and review recommends the app run

Status: accepted 2026-11-26 (user decisions: with no record the gate asks the user rather than refusing; review recommends `run.app`); supersedes decision 4 of [ADR 0034](0034-the-pr-body-is-written-for-the-reviewer.md) ("nothing refuses a PR without it"). Amended by [ADR 0067](0067-binary-gates-script-contracts-user-intent-and-outbox-question-grants-replace-shell-asks.md) (holds via `[AP-<8hex>]` question grant rather than a shell `ask` prompt). Amended by [ADR 0120](0120-a-one-way-door-opens-for-words-the-user-wrote-and-an-answer-that-cannot-count-is-sent-back.md). Decision 2 superseded by [ADR 0131](0131-a-pr-without-an-app-run-goes-back-to-the-agent-and-only-a-failed-run-asks.md) (a missing record goes back to the agent; only a failed run asks). Decision 3 amended by [ADR 0132](0132-a-colleagues-code-runs-by-a-rule-the-user-set.md) (a standing rule of the user can answer the run question).

## Context

- ADR 0033 made git-gate refuse `gh pr create` in a repository with a verify recipe unless the PR body had an app-run line. ADR 0034 removed that line with the rest of the `## Verification` section, because the body is written for the reviewer, and recorded the cost: "A skipped app run is no longer stopped by a gate; the dev report is the only record of it."
- Measured on one project, by keyword classification of the reports written since 2026-11-17: of 11 dev reports on the app the recipe covers, written after the gate was dropped, 2 cite a screenshot, 2 record `none:` with a reason, 4 mention the run without a clear outcome and 3 do not attempt it. Only 2 dev reports exist from the days the gate was live, too few to compare, so the case for a check rests on the mechanism, not on a before and after.
- Every signed run that was started reached a screenshot (10 of 10). The recipe works when a step uses it.
- The run question of review-pr was asked 10 times in that period. `run.app` was among the options 3 times and the recommended option 3 times; the user took the recommended option in 8 of 9 answered questions. 13 of 19 review reports on that app ran nothing.
- v0.33.0 added `evidence.mjs`, which builds one HTML report from screenshots and refuses a claim the files do not back.
- The complaint ADR 0034 answered was the verification log in the PR body. A check on a record kept outside the body leaves decisions 1 to 3 of that ADR in place.

## Decision

1. **One record per branch, written by the tool.** `evidence.mjs build --repo <worktree>` records the branch, its commit, how many items were seen and the report's path under `<state>/app-runs/`. `evidence.mjs none --repo <worktree> --reason <text>` records that the app did not run and why; it refuses a reason shaped like a secret. The file name is a hash of the repository's git folder and the branch name.
2. **Opening the PR asks.** git-gate asks the user before `gh pr create` in a repository whose main checkout holds a verify recipe, when the branch has no record whose commit is an ancestor of HEAD. The user chose asking over refusing. A commit made after the run keeps the record; an amended or rebased branch needs a new one. The PR body is unchanged.
3. **Review offers and recommends the app run.** `run.app` is offered whenever the main checkout has a recipe, and is the recommended answer when the diff changes code the app runs or a finding needs the running app. Its description says first that it installs and runs the PR's code. The question is still asked for every head, and the answer is still recorded by `review-run-approval`.
4. **Every role cites the evidence report.** A run through the recipe ends in an evidence report beside the role's report, and the report cites its path, or `none: <reason>`. The record is for the PR: review and reconcile open none and leave none.
5. **Left out.** No switch for the check. No check that the recipe covers the app the change touches: a repository with a recipe for one app asks for a `none` record on changes to its other apps. No exemption by role: a devops draft PR in such a repository is asked too, and passes with a `none` record.

## Consequences

- The check proves that a run or a reason was written down, not that the flow passed. The four stops measured so far (two sign-in service failures, a refused install, a missing route) would each pass with a `none` record; removing those causes is separate work.
- A session that opens a PR with no record costs the user one prompt. In a repository whose recipe covers one of several apps this happens, or a `none` record is written, on every change to the others.
- Recommending `run.app` means the default answer installs and runs untrusted PR code with the user's credentials in reach, on every head whose diff changes code the app runs. The user accepted this; the review-run gate still refuses any run on a head without a recorded answer.
- The 13 review reports that ran nothing and the 10 run questions were counted from different sources (report files and session transcripts). How many of the 13 reviews were asked the run question at all is not shown, so the share a changed recommendation can move is not known.
- `run.app` is recommended whatever the execution surface lists; the description names changed scripts, dependencies and lockfiles, and the user answers for every head.
- The record lives on this machine. A PR opened from another machine, or with `gh api`, is not asked by this check.
- Whether dev reports cite evidence more often after this change is to be counted again from the reports written in the two weeks after the release.

## Prior art

- Simon Willison, Agentic manual testing (public guide, studied 2026-11-26, via web)
  - https://simonwillison.net/guides/agentic-engineering-patterns/agentic-manual-testing/ "`exec` records a command, then runs that command and records its output."
  - https://simonwillison.net/guides/agentic-engineering-patterns/agentic-manual-testing/ "This shows you what the agent did and what the result was, and is designed to discourage the agent from cheating and writing what it hoped had happened into the document."
  - Lesson: proof of manual testing is written by the tool that ran the step, so the agent cannot put a hoped-for result in its place.
  - Taken: the record is written by the script that read the screenshots, and a run that did not happen needs its own command with a reason. Not taken: recording every command and its output, because the role's report already holds them.
- obra/superpowers (MIT, studied 2026-10-18, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/blob/bb92a77741419a4ab5f06e711a283343f1ada0c3/skills/verification-before-completion/SKILL.md#L17 "NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE"
  - Lesson: a claim of done needs evidence produced in this run, and a skill line alone states the rule without checking it.
  - Taken: the check sits at the step that claims done, opening the PR, and looks for a record on this branch's commits. Not taken: a hard stop, because the user chose to be asked.
- Show HN: Showboat and Rodney, so agents can demo what they've built (Hacker News thread, studied 2026-11-26, via web)
  - https://news.ycombinator.com/item?id=46963887 "Otherwise it's just writing a document, not building a demo you can review."
  - https://news.ycombinator.com/item?id=46963887 "the generated .md document is for you (the user) to read through, observe the output of the CLI call, and ensure that the output matches what you would expect."
  - Lesson: the author keeps the agent from writing the demo file itself, and readers take the file as something a person checks. One commenter says prompting alone already gets demos from their agents.
  - Taken: the report and the record come from the script. Not taken: relying on the prompt alone, which gave 2 screenshots in 11 dev reports here.
- u/ziwi_wiwi on r/OpenAI (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/OpenAI/comments/1ue98q4/i_built_a_tiny_gate_that_stops_ai_coding_agents/ "records command + exit code + SHA-256 of the output"
  - https://www.reddit.com/r/OpenAI/comments/1ue98q4/i_built_a_tiny_gate_that_stops_ai_coding_agents/ "blocks the agent from finishing unless the latest check is fresh and passing"
  - Lesson: a practitioner answers "done" without a run with a receipt the tool writes, and treats a stale receipt as none. Only the post was read, not its 41 comments.
  - Taken: a record written by the tool that goes stale when the branch is rewritten. Not taken: blocking, and hashing the output.
- u/ProudCordonian on r/aiagents (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/aiagents/comments/1vhx5sm/claude_said_the_feature_was_done_it_had_never/ "The tests were green because they were testing the function, not the actual rendered flow."
  - Lesson: green unit tests said nothing about the rendered flow, and the agent reported done without opening the page. Only the first part of the post was read.
  - Taken: the app run, not the test run, is what the record stands for.

position: none (no position page covers app-run evidence)
