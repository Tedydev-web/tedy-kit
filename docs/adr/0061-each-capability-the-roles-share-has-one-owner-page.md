# 0061: Each capability the roles share has one owner page

Status: accepted 2026-12-01 (user decision: the five-line plan "one owner page per capability the roles share", approved as "Duyệt cả 5 dòng"). Keeps ADR 0023 (roles run inline and never run as each other), ADR 0050 decision 5 (review-pr and the reviewer agent do not run `figma-read changes`) and ADR 0054 (the `tedy:test-runner` agent, not the tester skill, is the shared app-run engine). Decision 2 moves the page that ADR 0054 decision 15 names, `plugin/skills/dev/references/browser-driver.md`, to `plugin/shared/browser-driver.md`, together with the app-run page of [ADR 0027](0027-dev-runs-the-app-review-converges-and-gates-may-observe.md) it sits beside; the page's content and ADR 0054's design stay as they were. Decision 2 also reverses where ADR 0033 decision 4 kept the app-run page ("`running-the-app.md` stays in dev's references, since dev's SKILL.md is at its size cap"); that reason still holds, since the page stays out of dev's SKILL.md, which shrank. Neither point was stated when the ADR was accepted; both were added on 2026-12-02 after the maintainer asked, and the maintainer chose to keep the move ("Giữ việc dời, ghi vào 0061"). Extended by [ADR 0080](0080-track3-on-demand-craft-references-and-role-depth-across-nine-roles.md) (on-demand craft references and role depth across all nine skills with `0` idle token growth), [ADR 0086](0086-three-layer-architecture-spine-writing-craft-and-proportional-density.md) (adding single-owner on-demand `plugin/shared/writing-craft.md` and the `Infra <-> BE <-> FE` contract spine), [ADR 0087](0087-pre-coding-discovery-decision-briefs-track3-surfacing-and-setup-help.md) (pre-coding discovery & elicitation, `D<N>` decision briefs, `/aside` & `/wait-what`, visible prior rulings, Track 3 surfacing, and read-only `/tedy:setup help`), and [ADR 0088](0088-guided-pr-chapters-zero-drop-dto-parity-decision-canvas-and-fe-craft.md) (Guided PR Review Chapters, zero-drop BE-to-FE DTO parity, `:::question` Decision Canvas, Architecture Health Scorecard, and FE/review craft upgrades), and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (`ketchup.md`, `Source × Theme` + Orthogonal Tension Ledger + Zero-Quota Honesty in `research-and-distill.md`, Dispatch Ledger + No-Restatement Synthesis in `reviewer-reply.md`, and optional 5-tier `HEAD^{tree}` commit `tidy` in `opening-the-pr.md`).

## Context

The maintainer asked whether review-pr's test step reuses the tester work or runs a mechanism of its own, and whether dev, pm and review-pr cross-check sources through reconcile or each in their own way. A read of every role page on 2026-12-01 (v0.37.0) found that the roles already share work through pages, scripts and agents rather than by calling each other's skills, and found three places where that broke:

- The app-run page lived in `skills/dev/references/` although tester, review-pr, reconcile, devops and the test-runner agent all followed it since ADR 0033. An edit made for dev could break four other users unseen.
- The typecheck, lint and test list existed twice. Dev step 6 ran the format check and treated a run of 0 tests as not green; review-pr's `checkout.md` had neither rule, and nothing recorded why.
- Review-pr step 5 and the reviewer's spec lens each restated how to read and compare the sources instead of pointing at `reconcile-flow.md`. The spec lens did not apply the map's `truth_overrides`, so it could conclude against an override the map sets.

Claude Code 2.1.333 also records a verify recipe in a second place: `/run-skill-generator` writes `.claude/skills/run-<name>/`. The kit only found `.claude/skills/verify/SKILL.md`. Of 8 mapped repositories on disk, 2 have the first form and 0 the second.

## Decision

1. **One owner page per shared capability.** Work several roles share is written once, in `plugin/shared/` or an agent. A role page points at it by its plugin path and keeps only its trigger and whose consent it needs. No role runs another role's skill.
2. **The app-run page moves** to `shared/app-run.md`, with `shared/browser-driver.md` beside it.
3. **The recipe finder accepts the host's second form.** Without `.claude/skills/verify/SKILL.md`, the first `.claude/skills/run-<name>/SKILL.md` by name is the recipe. This widens when the app-run gate of ADR 0052 asks before a PR; it adds no gate.
4. **Scripted checks have one list**, `shared/scripted-checks.md`: typecheck, lint and test scripts, the format script in check mode, the map's `verify_gotchas`, and the rule that a test run that executed 0 tests, or skipped a test in a touched file, is not green. Dev runs it all on its commit. Review-pr runs what the run question allows; `run.all` now includes the format check, and its label and question say so, because a formatter loads config from the PR.
5. **Review-pr and the spec lens compare sources through `reconcile-flow.md` steps 3 and 4**, truth ladder and `truth_overrides` included, with recorded exceptions: the PR's own code is read at its head, no `figma-read changes`, no app run outside `run.app`, and the reviewer agent never fetches or runs the app.
6. **A table and a test hold it.** README lists each capability, its owner and its users. `capability-owners.test.mjs` checks that every user page points at its owner, and that the signature rule of three owners appears on no other page.

## Consequences

- A review that answers `run.all` now also runs the PR's format check. A formatting failure becomes a finding where before it went unseen.
- A repository whose only recipe is a `run-<name>` skill now gets the app-run question before a PR. No mapped repository is in that state today.
- With several `run-<name>` skills, the first by name is taken, and it may not be the one that starts the app.
- The spec lens now reads `reconcile-flow.md` as well, a longer read per lens run.
- The signature test catches a restatement only of the three rules it names. A copy written in other words still passes.
- Card citations of dev step 6 now point at `shared/scripted-checks.md` where the rule moved.

## Prior art

- addyosmani/agent-skills (MIT, studied 2026-12-01, via web)
  - https://github.com/addyosmani/agent-skills/blob/c4efec801df9bfcc682ee5a877e5b04c14dbc118/docs/skill-anatomy.md#L120 "live in `references/` at the repository root, deliberately *not* inside any skill directory"
  - https://github.com/addyosmani/agent-skills/blob/c4efec801df9bfcc682ee5a877e5b04c14dbc118/docs/skill-anatomy.md#L122 "pick one skill to "own" it and have the others reach into that directory. Both drift over time."
  - Lesson: a pack whose skills share material keeps it in one neutral place, because both a copy per skill and a page owned by one skill drift.
  - Taken: one neutral owner page per shared capability, and the app-run page moved out of dev. Not taken: generated per-skill copies, since the kit installs as one plugin and reads its shared pages in place.

- mattpocock/skills (MIT, studied 2026-12-01, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/abeeaf95660ba9e8b7c753eb38f441ca707a8823/.out-of-scope/subagent-recursion.md#L7 "The harness should be responsible for stopping infinite subagent loops, not skills."
  - Lesson: when skills call each other, nothing in the skills stops a loop, and the maintainer left it to the harness.
  - Taken: roles share pages, scripts and agents instead of calling each other's skills. Not taken: a skill-to-skill call with a loop guard.

- Claude Code documentation, Skills (public docs, studied 2026-12-01, via web)
  - https://code.claude.com/docs/en/skills "records the recipe instead"
  - https://code.claude.com/docs/en/skills "it writes what worked to `.claude/skills/verify/SKILL.md`"
  - Lesson: the host records a verify recipe in two places, and its own run and verify skills read both.
  - Taken: the recipe finder reads both, the verify skill first. Not taken: writing a recipe for the user.

no social prior art: 2026-12-01 x: "claude code skill calls another skill shared reference"; youtube: "claude code skills shared reference file across skills"; reddit: "claude code skills shared reference file"

position: none (the change places existing rules; it adds no gate, loop or review step)
