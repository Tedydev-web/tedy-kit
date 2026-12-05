# 0027: Dev runs the app, re-review converges, PRs say how they were verified, calibration fires on the diff, and new gates may observe

Status: accepted 2026-11-17 (user decision); amends the verify step of [ADR 0010](0010-dev-red-step-and-honest-green.md) for flaky tests, the PR body of [ADR 0004](0004-pull-requests-follow-work-packages.md), and the gate config of [ADR 0002](0002-publishing-and-push-approval.md). Amended by [ADR 0031](0031-settled-decisions-join-the-calibration-ledger-and-reopen-when-their-source-changes.md). Extended by [ADR 0033](0033-review-checks-env-names-and-every-role-can-run-the-verify-recipe.md). Superseded in part by [ADR 0034](0034-the-pr-body-is-written-for-the-reviewer.md). Amended by [ADR 0054](0054-a-tester-role-hands-the-app-run-for-one-change-to-a-fresh-context-agent-with-a-removal-rule-fixed-in-advance.md) (delegates the app run to `tedy:test-runner`) and [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md) (moves `running-the-app.md` to `plugin/shared/running-the-app.md`).

## Context

Addy Osmani's post "How the Claude Code team thinks about verification" (claude.dev, 2026-11-16) describes a per-repo `verify` skill that drives the running app, a checklist whose items trigger on the diff, a flaky-test policy, and gates with off, observe and enforce modes. The kit's research report of 2026-11-17 compared each practice with kit v0.9.0 and measured the kit's own reviewer and gate data.

- `/tedy:dev` never ran the app. Step 6 ran typecheck, lint, tests and `verify_gotchas` only.
- A re-review on a new head was a full new review. 32 of 99 reviewed PRs got two or more line-comment drafts.
- The PR body carried only the work item, so how the change was verified lived only in the local dev report.
- `review-calibration.md` was free prose read whole by every lens, with no record of when an item last applied.
- Nothing measured which lens findings reached a posted draft.
- Gate switches were booleans, so a new gate could only start fully on or fully off.

## Decision

1. **Dev runs the app.** Step 6 reads the verify recipe of the repository being changed, at `<main checkout>/.claude/skills/verify/SKILL.md`, where the main checkout is the parent of `git rev-parse --git-common-dir`. Sessions often start in a project folder above the client repository, and dev works in a worktree, so neither the session's start folder nor the worktree decides the path. The recipe is run against the worktree's commit for the flow the change affects, and the evidence (what ran, what was seen, a screenshot path when there is one) goes into the dev report and the PR's Verification section. Without a recipe, dev offers once to write one in the main checkout, kept untracked through `.git/info/exclude`, or records `none: <reason>`. Detail lives in `plugin/skills/dev/references/running-the-app.md`.
2. **Re-review converges.** From the second round, review-pr reviews only `git diff <last posted head>..<head>` plus the Blast radius callers of what that range changes. The last posted head is the `original_commit_id` of the user's newest top-level line comment, so a thread reply, which posts at a head nobody reviewed, never moves it. The PR's base SHA stays the base for rule files and the lenses; the last posted head is only the diff start. When it is not an ancestor of the new head (a rebase or force-push), the review is a full one again. A finding already posted is never posted again; it is listed as "still open" in the findings report.
3. **PRs carry a Verification section.** The PR body ends with `## Verification`: the typecheck, lint and test commands with their counts, the app flow and its evidence, flaky tests and deleted tests with their reasons, or `none: <reason>`. The heading stays in English so scripts can find it; the prose follows `language.pr_body`. The section names no work item and links none, because the tracker pack reads links from the whole body. `github-write.mjs pr-body` hashes the body without its trailing Verification section when it checks a ready PR's body against the recorded `pr-body` output, so the tracker part must still be unedited, and it refuses a new body that drops a section the PR already has. This amends ADR 0004's "a ready PR takes only the unedited `pr-body` output" to "only the unedited output followed by its Verification section". `pr-body-refresh.md` re-attaches the section.
4. **Calibration fires on the diff.** A `review-calibration.md` item is a `### <title>` heading followed by `- Trigger:`, `- Check:`, `- Source:` and `- Last matched:` lines. A trigger term is a path glob in backticks or an added-line pattern between slashes. `review-calibration.mjs match` prints the items whose trigger matches the diff, plus every untriggered or free-form item, which still loads as before. The reviewer runs `match` read-only; review-pr runs `stamp` once per review, which writes today's date into the matched items only when it changes, because the profile syncs across machines. `stale` lists triggered items whose last matched date (or source date) is more than 90 days old: three months covers several release cycles of the projects the kit serves, and a quarter of silence is the first point where an item reads as dead weight. The flow proposes their removal and the user decides; nothing is deleted automatically.
5. **Lens yield is measured.** `lens-yield.mjs report` reads the `tedy:reviewer` subagent transcripts Claude Code writes under `~/.claude/projects` and the posted drafts under `plans/archive/drafts/`, joins them on PR number and head, and prints per lens how many findings reached the posted draft and how many no other lens found. `lens-yield.mjs replies <pr> --repo <o/r>` reads the PR's review comments with a GET and records each teammate reply under the user's comments in `<state>/review-replies.jsonl`, with the class follow-up step 3 assigned when one is given. Neither command writes to GitHub.
6. **Property tests and flaky tests.** Dev's red step proposes a property or round-trip test when the diff touches money, decimals, encode/decode or idempotency, only where the repository already installs `fast-check` or an equivalent; dev never adds the dependency. A test that fails and then passes on unchanged code is reported as flaky, with both outputs, and is never counted green. When an investigation finds no root cause, the test may be deleted, with the reason in the commit message and in the PR's Verification section. This replaces "never delete a test to get green" for the flaky case only: weakening, skipping or deleting a deterministic failing test stays forbidden.
7. **New gates may observe; ownership gates enforce.** A gate switch whose gate may observe takes `"off"`, `"observe"` or `"enforce"`, with `false` and `true` still meaning off and enforce. `observe` runs the check, writes what would have been refused to the gate log as `decision: "observe"`, and allows. Today only `noComments` may observe. The discriminator is whether observe would let the agent do something that belongs to the user:
   - `draftPrOnly` (marking a PR ready), `ghWrites` (publishing to GitHub outside `github-write.mjs`) and `publishQuote` (publishing an unquoted body) stay boolean, and `"observe"` on them is a config error naming why.
   - The gates with no switch stay always on and take no key: git-gate's push, merge and PR-body checks, the tracker token gate, the profile guard, the review-run gate and the reviewer gate. `"observe"` on any key other than `noComments` is refused before the unknown-key check, with one message naming what always enforces.

Rejected, as the research recommended and the user confirmed: an auto-allow after two blocks in a session (the kit's gates are authority gates, and `ask` already hands a stuck call to the user); verification stamps or trailers in client commits (team-visible under the user's name with no team convention); and merging the three reviewer lenses (each lens has posted findings no other lens found).

## Consequences

- A change with a runtime surface costs one recipe run per dev task, and the first run on each repository costs a supervised bootstrap.
- A recipe stays local to the user's machine; teammates see only the PR's Verification section.
- A re-review after a rebase is a full review again, by design.
- The lens-yield report depends on Claude Code's transcript layout (`subagents/agent-*.meta.json` with `agentType`). A layout change breaks the report, not a review.
- A calibration file the user has not migrated keeps working: every item loads, as before.
- A flaky test the dev deletes is visible to the reviewer only through the PR's Verification section and the commit message, since the user's tests stay untracked in client repositories.

## Prior art

- How the Claude Code team thinks about verification (public post, studied 2026-11-17, via web)
  - https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/ "To codify how to start the simulator or run your app, create a skill called verify."
  - https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/ "Claude reads the diff and checks only the items whose trigger matches–usually 3 to 10–so nobody has to memorize past outages."
  - https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/ "If it can't find the root cause, it deletes the test and writes down why."
  - https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/ "Observe mode will log what would have been blocked, so that we can review any false positives and ensure no one is impacted."
  - Lesson: verification is the app run, a diff-triggered checklist, an honest flaky policy and gates rolled out through observe.
  - Taken: the per-repo verify recipe, trigger-keyed calibration, flaky deletion with a reason, and observe for the convention gate.
  - Not taken: the auto-allow after two blocks and the per-commit verification stamp.
- The kit's verification research (kit research report, studied 2026-11-17, via local)
  - ~/Documents/workspace/plans/reports/research-261117-0830-verification-best-practice-for-kit.md:12 "re-review the diff since the last reviewed head plus Blast radius callers, never repeat a posted finding"
  - ~/Documents/workspace/plans/reports/research-261117-0830-verification-best-practice-for-kit.md:13 "Without the re-append, a refresh silently drops the section"
  - ~/Documents/workspace/plans/reports/research-261117-0830-verification-best-practice-for-kit.md:56 "Each lens contributes posted comments that no other lens found, so the data gives no support for collapsing the lenses."
  - ~/Documents/workspace/plans/reports/research-261117-0830-verification-best-practice-for-kit.md:200 "An auto-pass would let the agent merge, push to the integration branch, publish, leak the tracker token, or run PR code against the user's rules."
  - Lesson: re-review converges on the new diff, an appended PR section must survive the body refresh, each lens has unique posted findings, and an auto-pass on an authority gate breaks the user's ownership rules.
  - Taken: diff-only re-review, the Verification section with its re-attach, the lens-yield script, and observe only where the agent takes nothing from the user.
- Alex Prompter on X (public post, studied 2026-11-17, via x)
  - https://x.com/alex_prompter/status/2111834743948091665 "Anthropic says the trick is verification."
  - Lesson: practitioners repackage the team's practice as one prompt that asks the model to prove its work.
  - Not taken: a single prompt; the kit keeps the proof in its procedure, its scripts and the PR body, where a tool checks it.

position: test-proof deviates: a test that fails then passes on unchanged code may be deleted with a written reason when no root cause is found (user decision 2026-11-17); the never-weaken rule stands for deterministic failures
