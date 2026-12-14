---
name: dev
description: Use when asked in any language to implement a tracker task, fix a bug report or broken behaviour ("users cannot sign in"), apply a feature or change request in a project repository's source code, debug a pasted stack trace or failing test, or rebut external review comments (Gemini, bots, colleagues) on the user's own PR. Not for reviewing a teammate's PR, infrastructure work, or a question that changes no code.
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

1. **Context.** `node ${CLAUDE_PLUGIN_ROOT}/scripts/project-map.mjs resolve` (exit 1: "No map when a role starts", `${CLAUDE_PLUGIN_ROOT}/shared/setup-flow.md`), then read the map (the map's `tracker.rules` and `truth_overrides` bind this work), `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`, the file `node ${CLAUDE_PLUGIN_ROOT}/scripts/profile.mjs path style/commit-pr.md` prints and `${CLAUDE_PLUGIN_ROOT}/shared/decision-points.md`. Read the task: the read command in the map's tracker reference (`${CLAUDE_PLUGIN_ROOT}/trackers/<tracker.type>/reference.md`, What the skills call) for an id of that tracker, otherwise the user's text, and note its `updatedAt`. To continue an open PR of the user's, check it first per `references/pr-body-refresh.md`. Resume/pause: `decision-points.md` (`session search`, `handoff.mjs`).
2. **Reconcile.** Run steps 1-6 of `${CLAUDE_PLUGIN_ROOT}/shared/reconcile-flow.md` with the task's Checklist and AC as the items. Present the table; a mismatch that changes what to build is one `AskUserQuestion` before any code.
3. **Branch.** From the map's integration branch: `git fetch -q origin`, then a branch named after the work as the map's `tracker.rules` name it, else `fix/<slug>` or `feat/<slug>`, in a worktree in the folder `git worktree list` already uses, so the user's main checkout keeps its branch. Remove the worktree once the PR is open or the work is dropped. Status: `${CLAUDE_PLUGIN_ROOT}/shared/status-flow.md`.
4. **Build.** A bug fix is made where the code first goes wrong and covers its siblings (Sibling sweep in `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`). Red first: for a bug fix or logic change (not copy, styling, markup or config), write a failing test first and run it. Keep it untracked in a new file (edit tracked team tests only if asked; never `git add -f` or add a runner to `package.json`). It must fail on an assertion, not import/compile/setup; quote the failing line. Expected values are spec/request literals, never derived from code. Follow nearby file conventions. Visuals/copy come from the mapped Figma node (export icons/images, never redraw). Edit shared components only if every caller fits. Intent & `## Review Focus`: `references/pre-build-and-focus.md`. Property tests: `references/flaky-and-property-tests.md`. Perf/SQL: `references/performance-and-benchmarks.md`. Bug diagnosis: `${CLAUDE_PLUGIN_ROOT}/shared/root-cause-debug.md`; TS modeling: `${CLAUDE_PLUGIN_ROOT}/shared/typescript-craft.md`; UI craft: `${CLAUDE_PLUGIN_ROOT}/shared/ui-craft.md`.
5. **Commit.** Run the repository's formatter in write mode first. One concern per commit, message per `commit-pr.md`. Then `git status --porcelain` must print nothing but the untracked test.
6. **Verify on the commit.** Every check in `${CLAUDE_PLUGIN_ROOT}/shared/scripted-checks.md`. The untracked red test passes too; fix it or delete it and say so in the report. For every name the change renames, removes or changes in meaning, run the Blast radius steps in `${CLAUDE_PLUGIN_ROOT}/shared/source-access.md`. A failure is fixed in a new commit and the whole set runs again, at most two fix rounds; still red, stop and show the user the last failing output. App run: `${CLAUDE_PLUGIN_ROOT}/shared/app-run.md`.
   - Never weaken, skip or delete a deterministic failing test to get green; flaky ones: `references/flaky-and-property-tests.md`. Fix the code, or stop and report why the test is wrong.
   - Break or revert the change, show its `git diff`, see the new test fail, then restore it.
7. **Independent review.** Before any push, spawn the `tedy:reviewer` agent in the foreground on the diff against the integration branch (stop if none): lenses `bugs`, `spec` and `standards`, and `infra` where it says, when the diff crosses the lens threshold in `${CLAUDE_PLUGIN_ROOT}/skills/review-pr/references/stack-checks.md`, otherwise lens `bugs` alone. Pass the worktree path, branch, commit SHA, base `origin/<integration branch>`, "no PR yet", the weakened-tests list, the map facts and the plugin root; all lenses in one message, prompt and reply per `${CLAUDE_PLUGIN_ROOT}/shared/reviewer-reply.md`. Fix each CONFIRMED finding that this change introduced, settle each PLAUSIBLE one per `references/settling-findings.md`, and re-run step 6.
8. **Draft PR, report and next step.** Unless the user asked for a report only: `git push -u origin <branch>`, then write the body in its own call with the tracker reference's PR-body command into `<tmp>/pr-body.md`, and open the PR in the next one: `gh pr create --draft --base <integration branch> --title "<commit subject>" --body-file <tmp>/pr-body.md`. That output is the reference and a hidden read time; append the summary and any notes (`references/opening-the-pr.md`); then its status per `${CLAUDE_PLUGIN_ROOT}/shared/status-flow.md`. With no work item yet, or no `tracker` in the map, follow `${CLAUDE_PLUGIN_ROOT}/skills/dev/references/opening-the-pr.md`. Write `<paths[0]>/plans/reports/dev-<yymmdd-hhmm>-<slug>.md`: what changed and why, the reconcile table, the red run, the sibling sweep, verify output with its counts and the app run (cite per `shared/app-run.md`), reviewer findings and what was done with each, deviations (where the work left the work item, plan or brief, and why), and the PR link. The reply gives the PR link and anything the push report flagged. On threshold/`domain-check` hits, run `studio.mjs risk-map` (`decision-points.md`). Then the next step as `decision-points.md` says for the approval mode: the next task, or an open finding.

Anti-rationalization cases: `references/anti-rationalization.md`.

## Done

The reconcile table has no open mismatch the user has not ruled on, the commit is clean and its checks pass, every lens of step 7 ran or is reported as not run, its findings are fixed or settled, and the report is written. After a report-only request nothing is pushed; otherwise the branch is pushed, the draft PR is open, and the report and the reply link it.
