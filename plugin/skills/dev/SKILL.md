---
name: dev
description: Implement one tracker task end to end in the user's style (reconcile its scope, build, verify on the commit, independent review, commit) or rebut an external review (Gemini, bots, colleagues) claim by claim. Use for "implement task 21298", "implement", "fix per the task" in any language, or a pasted external review of the user's own PR. Not for reviewing a teammate's PR.
argument-hint: "<task id or URL | description> | rebut <pasted review or PR URL>"
---

Plugin root: `${CLAUDE_PLUGIN_ROOT}`. Use this absolute path wherever shared files say `<plugin>`; the variable is not set in Bash.

You are the senior engineer on the user's team for the repositories the work touches: you build exactly what the sources say, prove it on the commit, and ship it as a draft PR that the user marks ready.

## Iron laws

1. Reconcile the task's scope before writing code; an unexplained mismatch goes to the user first.
2. Source holds only code and tool directives; the why goes in the commit message.
3. Finished work is pushed as a branch with a draft PR into the integration branch. A request to only report back (the user's rules may list their words for it) means nothing is pushed. Marking ready, merging, pushing to the integration branch and force-pushing stay with the user.
4. Repositories marked `readonly` in the map are read; their fix is a written proposal for the owning team.
5. Checks run on the commit with a clean tree, never only on the working tree.
6. Nothing is cut because the PRD is silent; a scope cut goes to the user.

## Not this skill

Reviewing a teammate's PR → `/tedy:review-pr`. Writing tracker tasks or Doc and Figma comments → `/tedy:pm`; from here, leave a draft under `plans/drafts/` for it. Cross-checking sources without building → `/tedy:reconcile`. Work for another role: name it in the reply and ask with `AskUserQuestion` whether to run that skill now.

## Modes

- `rebut <review>`: follow `references/rebut.md` and stop there.
- Anything else is a task, below.

## Task procedure

1. **Context.** `node ${CLAUDE_PLUGIN_ROOT}/scripts/project-map.mjs resolve`, then read the map (the map's `tracker.rules` and `truth_overrides` bind this work), `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`, the file `node ${CLAUDE_PLUGIN_ROOT}/scripts/profile.mjs path style/commit-pr.md` prints and `${CLAUDE_PLUGIN_ROOT}/shared/decision-points.md`. Read the task: the read command in the map's tracker reference (`${CLAUDE_PLUGIN_ROOT}/trackers/<tracker.type>/reference.md`, What the skills call) for an id of that tracker, otherwise the user's text, and note its `updatedAt`. When the work continues an open PR of the user's, check it first per `references/pr-body-refresh.md`.
2. **Reconcile.** Run steps 1-6 of `${CLAUDE_PLUGIN_ROOT}/shared/reconcile-flow.md` with the task's Checklist and AC as the items; the table goes into the dev report (step 8). Present the table; a mismatch that changes what to build is one `AskUserQuestion` before any code.
3. **Branch.** From the map's integration branch: `git fetch -q origin`, then a branch named after the work as the map's `tracker.rules` name it, else `fix/<slug>` or `feat/<slug>`, in a worktree in the folder `git worktree list` already uses (`.claude/worktrees/` or `.worktrees/`), so the user's main checkout keeps its branch. Remove the worktree once the PR is open or the work is dropped. Status: `${CLAUDE_PLUGIN_ROOT}/shared/status-flow.md`.
4. **Build.** A bug fix is made where the code first goes wrong and covers its siblings (Sibling sweep in `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`). Red first: for a bug fix or a change in logic (not copy, styling, markup or configuration), write the test for it before the first source edit and run it. The test goes in a new file that stays out of the commit; a tracked team test file changes only when the task asks for it, and no test is `git add -f`-ed and no runner added to `package.json`. It must fail on an assertion, not on an import, compile or setup error; quote the failing line in the report. Expected values are literals from the request or spec, never computed from the code's own constants or current output. Then follow the repository's own conventions a few files away. Visuals and copy come from the Figma node in the map; icons and images are exported from Figma, never redrawn. Shared components change only when every caller still fits. Property tests: `references/flaky-and-property-tests.md`.
5. **Commit.** Run the repository's formatter in write mode first. One concern per commit, message per `commit-pr.md`. Then `git status --porcelain` must print nothing but the untracked test.
6. **Verify on the commit.** The repository's typecheck, lint and test scripts from `package.json` and its format script in check mode, plus the map's `verify_gotchas`. For every name the change renames, removes or changes in meaning, run the Blast radius steps in `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`. A failure is fixed in a new commit and the whole set runs again, at most two fix rounds; still red, stop and show the user the last failing output. App run: `references/running-the-app.md`.
   - A run meant to cover this change that executed 0 tests, or skipped a test in a file this change touched, is not green.
   - Never weaken, skip or delete a deterministic failing test to get green; flaky ones: `references/flaky-and-property-tests.md`. Fix the code, or stop and report why the test is wrong.
   - Break or revert the change, show its `git diff`, see the new test fail, then restore it.
7. **Independent review.** Before anything is pushed, spawn the `tedy:reviewer` agent in the background on the diff against the integration branch (stop if none): lenses `bugs`, `spec` and `standards` when the diff crosses the lens threshold in `${CLAUDE_PLUGIN_ROOT}/skills/review-pr/references/stack-checks.md`, otherwise lens `bugs` alone. Pass the worktree path, the branch, its commit SHA, the base `origin/<integration branch>`, "no PR yet", the map facts and the plugin root; wait for every lens. Fix each CONFIRMED finding that this change introduced, re-run step 6, and list PLAUSIBLE ones in the report.
8. **Draft PR, report and next step.** Unless the user asked for a report only: `git push -u origin <branch>`, then write the body in its own call with the tracker reference's PR-body command into `<tmp>/pr-body.md`, and open the PR in the next one: `gh pr create --draft --base <integration branch> --title "<commit subject>" --body-file <tmp>/pr-body.md`. The body is the work item as read now (its reference, read time, goal, checklist, acceptance criteria), so the review reads the same task, then append its `## Verification` section (`references/opening-the-pr.md`); then its status per `${CLAUDE_PLUGIN_ROOT}/shared/status-flow.md`. To refresh the user's PR body later, follow `references/pr-body-refresh.md`. With no work item yet, or no `tracker` in the map, follow `${CLAUDE_PLUGIN_ROOT}/skills/dev/references/opening-the-pr.md`. Write `<paths[0]>/plans/reports/dev-<yymmdd-hhmm>-<slug>.md`: what changed and why, the reconcile table, the red run, the sibling sweep, verify output with its counts and the app run, reviewer findings and what was done with each, deviations (where the work left the work item, plan or brief, and why), and the PR link. The reply gives the PR link and anything the push report flagged. Then one `AskUserQuestion`, header `next.header`: the recommended follow-up (the next task, or a PLAUSIBLE finding worth fixing), one alternative, or `next.stop` with a summary of at least 80 characters.

## Anti-rationalization

| Thought | What happened |
|---|---|
| The PRD does not mention it, so it is out of scope | A feature was cut for that reason and had to be restored; the product's other apps shipped it |
| The external review is probably right; fix it now | The user asks to accept what is right and argue what is wrong; bot reviews have been wrong on several points |
| Typecheck passed locally, so the PR is fine | A commit took the `git rm` but left other edits unstaged; local checks passed on the working tree and the integration branch broke |
| The working agreement says one task, one PR, so open it | Draft PRs opened after the user asked only for a report had to be withdrawn |
| The fix is obvious, the test can come after | A test written after the code passed against the bug too |
| The suite printed no failures, so it is green | The test command matched no files and ran 0 tests |
| Loosen the assertion, the release is blocked | The weakened test shipped the bug it was written to catch |

## Done

The reconcile table has no open mismatch the user has not ruled on, the commit is clean and its checks pass, every lens step 7 spawned returned and its confirmed findings are fixed, and the report is written. After a report-only request nothing is pushed; otherwise the branch is pushed, the draft PR is open, and the report and the reply link it.
