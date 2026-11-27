# 0054: A tester role hands the app run for one change to a fresh-context agent, with a removal rule fixed in advance

Status: accepted 2026-11-26 (user decision: a tester that checks one change before its PR, spawned by the roles themselves; then, asked whether it should be a skill like dev and pm, the user left the choice to research); adds a fifth role skill and a second subagent beside the reviewer of [ADR 0023](0023-roles-run-inline-and-the-job-layer-is-removed.md); moves the app run of [ADR 0027](0027-dev-runs-the-app-review-converges-and-gates-may-observe.md) and [ADR 0033](0033-review-checks-env-names-and-every-role-can-run-the-verify-recipe.md) out of the dev, review-pr and reconcile sessions; changes the 2026-10-18 conclusion "no QA role" for the app run only

## Context

- The app run is a step inside the role that wrote or read the code. Measured on one project since 2026-11-17, on the app its verify recipe covers: 21 of 35 role reports never ran the app; of 11 dev reports, 2 cite a screenshot. Every signed run that started reached a screenshot (10 of 10). The step is skipped, not done badly.
- The earlier conclusion (2026-10-18) was about who writes tests: tests before code, a fresh-context read-only reviewer and frozen tests give independence, so no QA role. It predates the app run and says nothing about who runs the app.
- New evidence since then is listed under Prior art. One study of verification designs for coding agents finds a separate critic that sees the task and the changes a better trade than a self-check, and finds its visual benchmark improved by every independent-review design. One study finds tests written from the task description alone detect more faults than tests written with the code in view.
- Evidence against, read by a research delegate and not re-read here: two budget-matched comparisons find no gain from a coder plus reviewer over the same budget spent on more attempts; one vendor calls its evaluator overhead on tasks the generator already handles; a vendor benchmark of exploratory testing by an agent with a browser found 4.2% of labelled bugs. No study compares a tester that drives a real app with the coder running it at a matched budget.
- Two projects removed or narrowed a tester: one deleted its QA agent and moved the capability into the developer agent; another spawns its tester only for risky changes.
- Checked in this host on 2026-11-26: a subagent can drive the browser driver, start and stop a server and list the host's secret prompt tool; it has no tool to ask the user a question.
- Skill or agent. Claude Code's docs give a subagent to work that is self-contained, returns a summary and needs its own tool limits, and a skill to a workflow that runs in the main conversation. The kit ran its roles as background subagents for two days and removed them on 2026-11-13: 25 spawns against 235 inline runs, and a subagent cannot ask the user. The read-only reviewer stayed a subagent because it never asks. Of the studied projects that wire a tester into a workflow, most pair an entry the user calls (a skill or a command) with a separate agent for the run; that count comes from a research delegate's table.

## Decision

0. **A role skill and an agent, paired like review-pr and its reviewer.** `/tedy:tester <work item | branch | commit>` runs inline: it reads the task and the spec, finds the recipe, hands the run to the agent, settles with the user what the agent cannot (an unclear task, a value the recipe needs), opens the media of every `fail` and writes the test report. It changes no code and posts nothing; a teammate's PR stays with review-pr. A skill alone would run in the session that may have built the change; an agent alone cannot be called by the user and cannot ask.
1. **A `tedy:test-runner` agent.** It gets the task text and acceptance criteria, the spec locators, the commit range, the worktree and an evidence folder, and nothing about how the change was built. It writes its check list from the task and the spec before it opens the diff, uses the diff only to choose screens and routes, follows the repository's verify recipe, looks at every screenshot, builds the evidence report and returns `pass`, `fail` or `not-run` per check. It runs on the reviewer's model, without the user's `CLAUDE.md` files.
2. **Who spawns it.** The tester skill; dev before the PR, review-pr under the `run.app` answer, reconcile for an item reading cannot settle. Only when the main checkout has a recipe and the change has a runtime surface. Devops, and any role on a host with no agent tool, runs the steps itself as before.
3. **A gate for the tester.** In that subagent, `git` and `gh` run as reads only, and Edit, Write, MultiEdit and NotebookEdit work only inside a folder whose name ends in `-evidence`. Every other command runs, because a recipe's commands cannot be listed in advance.
4. **The caller checks the worktree.** `git status --porcelain` and `HEAD` are compared before the spawn and after the report; a difference outside the evidence folder discards the report.
5. **A `fail` leaves no app-run record.** The fix is a new commit and a fresh tester. A second run with a `fail` ends the loop and goes to the user. The record of [ADR 0052](0052-opening-a-pr-asks-when-the-branch-has-no-app-run-record.md) is otherwise unchanged.
6. **When it needs the user.** It returns `blocked: <need>` and the role settles it. For a value the recipe names, it may ask through the host's secret prompt with file delivery.
7. **A fixed last line.** `Tester: <n> pass, <n> fail, <n> not-run`, copied unchanged into the role's report. A `fail` the role finds wrong is written as `disputed` and goes to the user with the media; the role does not settle it, and it never records `none` on a branch whose last tester run had a `fail`.
8. **The removal rule, fixed now.** Count after 20 tester runs or on 2026-12-24, whichever comes first. Keep the agent when at least 3 runs reported a defect that led to a code change before the PR, and fewer than 1 in 4 `fail` verdicts were disputed. Otherwise remove the agent, its gate and the tester skill, and return the step to the roles.
9. **Left out.** Test cases kept between runs for a whole feature, exploratory testing, a tester for devops promotes, a question tool for the tester. A `fail` status in the evidence report was left out too, until the amendment below.

## Amended 2026-11-27, before release

Two measured passes came before any release: 36 runs on small pages with known answers, then 12 runs that replayed three past defect and fix pairs of a real admin app, with the grading rules written first. The second pass had no false alarm in 12 runs, wrote its checks before any code in 12 of 12 and changed nothing under test. It also caught a defect the spec states in 0 of 2 runs, and raised a two-readings question in 2 of 4. The maintainer chose to fix what those runs showed and to reverse one line of decision 9.

10. **A line of the spec cannot vanish.** Every criterion and spec line the caller sends ends in `checks.md` as a check, under `Unclear`, or under `Not checked` with the reason. The role passes a spec line word for word, compares `checks.md` with what it passed, and names an uncovered line first. In the replay the spec line was dropped once, named but not driven once, and left undone twice, and nothing showed it.
11. **The tester makes the state a check needs.** A check that needs a state the app does not show at first gets that state made through the app (more rows per page, a smaller window, a filter, another record) before it becomes `not-run`, and `not-run` says what was tried. In the replay a table of ten rows never scrolled in the window given, and no run made it scroll.
12. **Every option of a control is driven.** In the replay a run that tried only the option whose result is the same under both readings saw nothing to ask about.
13. **The evidence report has a `fail` status.** A failed check needs what was seen and its media like a `seen` one, is shown ahead of the other groups, and the build writes no app-run record while an item is `fail`. This reverses "left out" in decision 9 and moves decision 5 from an instruction to the build tool. In 11 of 11 replay runs with a `fail`, the failed check sat in the file as `seen` and the verdict lived only in the report's prose.

Not changed: a command another gate refuses (6 of 12 replay runs had one, and each agent rewrote it) is counted again in real use.

## Amended 2026-11-27, after the reruns

Five reruns on the same three pairs followed decisions 10 to 13 (the sixth, a control, was cut by the cost stop). Their numbers are tuned on that set: the wording was written from it. Decision 13 held: 6 of 6 failed checks were stored as `fail`, and the 3 runs that had one left no app-run record. Decision 11 held once in two tries: the spec-stated defect was caught in 1 of 2 runs, by a tester that made the table scroll, and the miss was named as not checked. Decision 10 did not hold as wording: the spec line was in the check list in 2 of 5 runs, and the role noticed its absence in none of the other 3. Decision 12 did not hold either: one run skipped an option, and the two-readings question was raised in 0 of 2. No run recorded a video (0 of 17 across both passes), although the run reference already asked for one per flow, and six screenshots landed outside their evidence folder. The maintainer then chose to keep `agent-browser` as the browser driver, to use what its own guide offers, and to fold a mechanical step for spec lines into the same change.

14. **Spec lines carry numbers, and the build counts them.** The role numbers every criterion and spec line it passes (`S1`, `S2`, …), one requirement per id, so a line that lists several becomes several, and writes the list to `spec.md` in the evidence folder. `evidence.mjs` refuses to build or check while an id of `spec.md` is missing from `checks.md`. This replaces the comparison by reading in decision 10, which no role carried out when it mattered. Splitting a line is still the role's judgement; what the tool adds is that a number, once given, cannot be lost without a refusal.
15. **A browser driver page.** `plugin/skills/dev/references/browser-driver.md` binds a run that drives `agent-browser`: its guide is read from the tool, one named session per run, absolute paths inside the evidence folder, the limits the recipe names at session start, the console read after each screen. The kit names this one driver because the recipes in use name it; a recipe with another driver is unaffected.
16. **An action is proved by a video, and the agent reads its contact sheet.** A check that takes an action and every `fail` gets a video of that check alone, recorded with a pointer and a contact sheet; a state at rest gets a screenshot. The agent opens the sheet, since it cannot play the video. `evidence.mjs` prints how many items carry a video, so the rate is counted and not asserted. Nothing refuses a `fail` without a video: a wrong label needs none.
17. **A sign-in saved in the driver is used by name.** The maintainer chose that a browser sign-in may be kept in the driver's own vault, saved once from a file through standard input, and used by the tester as `auth login <name>`, so the value reaches neither a command line nor the agent. The tester never saves, shows, lists or deletes one. This adds a second home for one kind of value beside the personal store of ADR 0053, which stays the way a recipe's helper gets a value as a file. Tried with a dummy value: the vault file is mode 600 and holds no plain text, and its key sits beside it.
18. **Left out.** The driver's accessibility audit, web vitals, live dashboard and screenshot diffs stay off unless a recipe names them: they add checks the task did not ask for, and the measured false alarm count is zero. No gate reads the driver's `auth` commands. A video records whatever the screen shows, real data of a shared backend and the account's name included, and the report's secret filter reads text only: an evidence report with video stays on the machine until the user sends it.

Not changed: refused commands (3 of 5 reruns had one) are still counted in real use.

Tried on one app after these decisions, six runs. Two ran on a tree the wording was never written from, which holds no defect a user can see; four were a third pass on the earlier pairs, so their catch counts are tuned numbers. One run was blocked at sign-in for a cause not established, and one lost the role's report to an API timeout.

- Decision 14 held as built: the role wrote `spec.md` in 6 of 6, and no id was missing from `checks.md`. It did not split a line: the same input became 38 to 68 ids, and the requirement that names the defect stayed inside one id with two others in 6 of 6. The defect was still caught in 2 of 2, by an agent that made the table scroll.
- Decision 15 held for the session, the paths and the sign-in: no media outside its folder (six before), one `auth login` and no secret in a command in 6 of 6. It did not hold for the console, read in three of five runs, and a host the allowlist blocked was never named.
- Decision 16 held for recording and not for the report: the five runs that reached the app recorded 40 videos, each with a contact sheet, 1.9 to 6.8 MB a run against the 25 MB limit. The agent then cited the sheet or a screenshot: 3 of 85 items carry the video file, and of the 6 failed checks that involved an action 1 does (the other 5 fails were states at rest, which need none), so three of five reports embed no video, and the agent opened 12 of 40 sheets. Part of this is the kit's own wording: the agent definition says a video is cited through its contact sheet, which reads as the sheet in place of the file, while the driver page asks for both. The count the build prints made this visible. Rewording that sentence, and a build step that attaches the video to a cited sheet, is the open change.
- Decision 17 as tried by hand: a save needs the form's selectors when its button carries no `type` attribute, and a save opens the tool's default session, which is then closed.
- A fail on the tree without the defect: one known from earlier passes, asked only by the spec as read later, in 2 of 2; and one new verdict on a sample record the backend does not hold, in 1 of 2. No blocked host was reported as a defect.

19. **The build puts the video beside its contact sheet.** When an item cites `<name>.contact-sheet.png` and `<name>.webm` or `<name>.mp4` sits beside it unlisted, `evidence.mjs` adds the video after the sheet for the check, the size limit and the report, and prints how many it attached; the manifest file is left as written. The agent definition now says the video goes into the item's media as its own file. The maintainer chose this after the six runs: the agent recorded and then left the file out, and the reader of the report is the one who can play it. Replayed on the five stored manifests of those runs, the step raises the items that carry a video from 3 of 85 to 15 of 85 and the videos in the reports from 3 to 16; the other 24 of the 40 recorded videos are cited by no item, through a sheet or otherwise, and stay beside the report.

## Consequences

- The gate does not stop a shell command that rewrites a file: `sed -i`, a redirect, a script. Decision 4 notices a change to a tracked or untracked file afterwards; it does not notice a change to an ignored file or to anything outside the worktree.
- The tester's tool list names one host's secret prompt. On a host without it, a signed flow whose stored value cannot be read is `blocked`. Whether that prompt reaches the user from a subagent is not shown yet.
- A one-time code cannot be carried into a fresh tester, so a flow that needs one mid-run can end as `not-run`.
- In review-pr the tester runs a pull request's code with a signed-in session, under the same `run.app` approval as before; the review-run gate applies to it by checkout and head.
- The user does not see the tester's steps, only its report and the evidence file.
- The cost of a run is not measured. The reviewer's model was measured for reading diffs, not for judging screenshots.
- The question asked when a PR opens without an app-run record shipped the same day, so a later count cannot separate its effect from the tester's.
- "Checks before code" is prose: nothing stops the tester from reading the diff first.
- The dev skill's step 6 still names only the reference file, because the skill sits at its size limit; the instruction to spawn lives in that reference.

## Prior art

- Rethinking Verification in Agent Harnesses, arXiv 2610.34577 (paper, studied 2026-11-26, via web)
  - https://arxiv.org/abs/2610.34577 "Independent review by a critic offers a more favorable accuracy–cost tradeoff"
  - https://arxiv.org/abs/2610.34577 "On VisualBench, all four independent-review designs outperform the evaluated L0–L2 designs"
  - https://arxiv.org/abs/2610.34577 "Changes-based review outperforms trajectory-based review both with and without required visual inspection"
  - Lesson: across 17 verification designs, a critic separate from the coder that sees the task and the changes does better per unit of cost than a completion gate, and seeing the coder's whole trajectory does not help. Only the abstract page was read here. The critic was a different, cheaper model, so fresh context and a different model are mixed, and there was no arm that spent the same budget on more attempts.
  - Taken: a separate agent that gets the task and the commit range and not the coder's reasoning, on a different model from the coder, and that must look at the screen. Not taken: the claim that this beats spending the same budget elsewhere, which the paper does not test.
- wshobson/agents, ship-mate plugin (MIT, studied 2026-11-26, via github)
  - card: wshobson-agents
  - https://github.com/wshobson/agents/blob/c96b5f6552dba32e4492307493ee613581430715/plugins/ship-mate/agents/qa.md#L3 "Tests all acceptance criteria and edge cases from orchestrator-output.md."
  - https://github.com/wshobson/agents/blob/c96b5f6552dba32e4492307493ee613581430715/plugins/ship-mate/agents/qa.md#L3 "Loops back to implement if bugs found (max 2 iterations)."
  - https://github.com/wshobson/agents/blob/c96b5f6552dba32e4492307493ee613581430715/plugins/ship-mate/agents/qa.md#L15 "NO production code editing — you test and validate, you do not fix bugs"
  - Lesson: a QA agent called by a pipeline tests from the acceptance criteria, may not edit product code, and sends a failure back to the implementer for a bounded number of rounds.
  - Taken: checks from the criteria, no product edits, two rounds. Not taken: a prose-only ban on edits, which here is also a gate; a triage of bugs by severity.
- bmad-code-org/BMAD-METHOD (MIT, studied 2026-11-26, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/e435a22574fe55722841086e5566420178b98df3/CHANGELOG.md#L410 "Consolidate three agent personas into Developer agent (Amelia): remove Barry quick-flow-solo-dev (#2177), Quinn QA agent (#2179), and Bob Scrum Master agent (#2186)"
  - Lesson: a widely used method deleted its separate QA agent and kept the capability inside the developer agent. The changelog gives no measurement for the removal.
  - Taken: the tester is an agent the roles spawn, not a fourth role the user calls, and it carries a removal rule with a date. Not taken: folding the run back into the developer, which is the arrangement that was skipped in 21 of 35 reports here.
- u/Rdqp on r/ClaudeAI (Reddit post, studied 2026-11-26, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1m5ca34/automated_claude_max_to_run_a_team_of_2_qa_1_dev/ "17 minor to medium individual bugs were found and fixed by agents (confirmed by my test)"
  - https://www.reddit.com/r/ClaudeAI/comments/1m5ca34/automated_claude_max_to_run_a_team_of_2_qa_1_dev/ "dev was faster than QA and start hallucinating tasks"
  - Lesson: a practitioner running QA agents beside a dev agent reports real bugs found, and also invented work when the agents ran without a person between them. Self-reported; only the excerpt a search returned was read, not the 36 comments.
  - Taken: the tester reports and stops; a `fail` goes through the role, and a second one goes to the user. Not taken: QA agents that open their own tasks or fix what they find.
- Claude Code documentation, subagents and skills (public docs, studied 2026-11-26, via web)
  - https://code.claude.com/docs/en/sub-agents "The work is self-contained and can return a summary"
  - https://code.claude.com/docs/en/sub-agents "Consider Skills instead when you want reusable prompts or workflows that run in the main conversation context rather than isolated subagent context."
  - https://code.claude.com/docs/en/skills "The subagent doesn't see your conversation history, so the skill's instructions have to stand on their own."
  - Lesson: the platform draws the line by context: a subagent for isolated, tool-limited work that returns a summary, a skill for a workflow in the conversation the user is in, and it documents the two used together.
  - Taken: the run is the subagent and the role is the skill. Not taken: a skill with `context: fork`, which would make the whole role a subagent that cannot ask the user.
- tedy-kit ADR 0023 (MIT, studied 2026-11-26, via local)
  - docs/adr/0023-roles-run-inline-and-the-job-layer-is-removed.md:9 "A subagent cannot ask the user: Claude Code removes `AskUserQuestion` from every subagent."
  - Lesson: the kit already tried roles as subagents and removed them, keeping a subagent only for a checker that never asks.
  - Taken: the part of testing that needs the user stays in an inline role; only the run is handed off.
- tedy-kit reviewer gate (MIT, studied 2026-11-26, via local)
  - plugin/gates/reviewer-gate.mjs:19 "input.agent_type === REVIEWER"
  - Lesson: the kit already holds one subagent to a rule by its agent type, in a PreToolUse hook that fails closed.
  - Taken: the same hook shape for the tester, reusing the reviewer's reading of `git` and `gh` commands. Not taken: the reviewer's allow-list of programs, because a recipe's commands are not known in advance.
- vercel-labs/agent-browser (Apache-2.0, studied 2026-11-27, via github)
  - card: vercel-labs-agent-browser
  - https://github.com/vercel-labs/agent-browser/blob/d52a5e90c372ec4710c69adc3837ac14bbd852aa/skill-data/core/SKILL.md#L168 "Credentials passed as arguments can leak through shell history and process lists."
  - https://github.com/vercel-labs/agent-browser/blob/d52a5e90c372ec4710c69adc3837ac14bbd852aa/skill-data/dogfood/SKILL.md#L196 "Interactive bugs need video and step-by-step screenshots."
  - https://github.com/vercel-labs/agent-browser/blob/d52a5e90c372ec4710c69adc3837ac14bbd852aa/skill-data/core/references/video-recording.md#L103 "Pass `--contact-sheet` to create a timestamped summary with highlighted changes."
  - https://github.com/vercel-labs/agent-browser/blob/d52a5e90c372ec4710c69adc3837ac14bbd852aa/skill-data/core/SKILL.md#L21 "The default unnamed session is one browser shared with every other agent on the machine"
  - Lesson: the driver's own guide answers what 17 measured runs ran into: a secret in the process list, one shared session, screenshots where an action needed a video.
  - Taken: sign-in by name from the vault, one named session per run, a video with a contact sheet for a check that takes an action, the console read after each screen. Not taken: its audits and dashboard as defaults, and its rule never to read the app's source, since the tester reads the diff for routes after its checks are written.

position: none (no position page covers who runs the app)
