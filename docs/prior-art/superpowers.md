---
name: obra/superpowers
pinned: https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7
license: MIT
studied: 2026-12-18
channel: github
domains: testing, agent-skills, qa
use-when: you need test-first work, fresh verification evidence before claiming done, a plan or review that names the cases nobody wrote down, or skill-writing discipline
---

# obra/superpowers

Restudied on 2026-12-01 at v7.0.2. The first study (2026-10-18) took the test-first and verification skills. This one adds three things the release notes date before that pin and the first study did not record: a plan section for the inputs the spec implies and no test exercises, a reviewer list of what it set aside, and a rule that the caller does not pre-judge the reviewer's findings. The skill-behaviour evals are public in a separate repository (prime-radiant-inc/superpowers-evals, no licence, so studied only): planted-defect scenarios judged against acceptance criteria. Two of the first study's gaps are closed in the kit since.

## Evidence
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development/SKILL.md#L34 "NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development/SKILL.md#L37 "Write code before the test? Delete it. Start over."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development/SKILL.md#L126 "You're testing existing behavior. Fix test."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development/SKILL.md#L186 "green run of the test you wrote is not a green suite."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/test-driven-development/writing-good-tests.md#L168 "A mutation nothing catches marks the behavior as unprotected"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/verification-before-completion/SKILL.md#L17 "NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/verification-before-completion/SKILL.md#L47 "VCS diff shows changes"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/verification-before-completion/SKILL.md#L84 "Revert fix"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/verification-before-completion/SKILL.md#L46 "Red-green cycle verified"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-skills/SKILL.md#L95 "A skill's `description` says only when to use it: triggering conditions and"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-skills/SKILL.md#L166 "NO SKILL WITHOUT A FAILING TEST FIRST"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-skills/SKILL.md#L257 "Conditional keyed to an observable predicate"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L188 "sessions ran only that file in 11 of 12 probe runs"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L266 "Trivial code and human prose earn no test"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L267 "Deleting the section outright measurably degraded test-first behavior"
  - Not replicated by a larger run in the eval repository (follow-up of 2026-12-28).
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/SKILL.md#L235 "Never dispatch multiple implementation subagents in parallel (conflicts)."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-plans/SKILL.md#L84 "its silence on an input is not permission for that input to"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-plans/SKILL.md#L86 "for each line, add the test that pins it to the task that"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/requesting-code-review/code-reviewer.md#L47 "executor rules on each line; nothing you set aside is dropped"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/SKILL.md#L285 "Do not pre-judge findings for the reviewer"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/references/fix-loop.md#L21 "Five rounds maximum per task"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/subagent-driven-development/task-reviewer-prompt.md#L45 "Do not crawl the broader codebase."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L175 "In evals, every implementer shipped the same crash on an input the spec implied but never named; this section exists to catch that."
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L364 "Real runs caught controllers coaching reviewers to skip a finding or call it"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L78 "Claude Code re-attaches each skill cut off at 20,000 characters"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/RELEASE-NOTES.md#L70 "it skipped the doc without asking in 24 of 24 runs before this change and 3 of 24 after"
- https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/AGENTS.md#L110 "grades them against scenario acceptance criteria plus deterministic post-checks."

## Issues and changelog
- https://github.com/obra/superpowers/issues/633 "Subagents create files and commit their work"
  - Broke: the commit lacked new files the working tree had, so checks passed locally and a fresh checkout failed. Fixed: PR #661 (post-commit `git status` check) was closed unmerged after nobody could reproduce on newer Claude Code, whose system prompt gained staging instructions.
- https://github.com/obra/superpowers/issues/2112 "each one could add new acceptance criteria"
  - Broke: each fresh re-reviewer added new criteria, tests grew 25 to 62 and the task never converged. Fixed in v6.3.0: re-reviews are scoped to the prior findings list, out-of-scope observations become deferred items, a breaker stops at round 5.
- https://github.com/obra/superpowers/issues/384 "Hooks are rules, markdown files are suggestions."
  - Broke: with TDD mandated in CLAUDE.md the agent still wrote the implementation first and tests after. Not fixed in the plugin: closed with "add it to CLAUDE.md". The issue proposed a PreToolUse hook gate; a commenter pointed to nizos/tdd-guard.
- https://github.com/obra/superpowers/issues/1576 "subagent skips TDD entirely"
  - Broke: the implementer prompt applied TDD only when the task text asked for it, and generated plans never asked, so every run skipped TDD. Closed as a duplicate of #853, which carries the planning-to-execution TDD contract.
- https://github.com/obra/superpowers/issues/237 "this is a Claude Code platform limitation"
  - Broke: subagents did not receive SessionStart hook context, so TDD discipline faded in dispatched work. Not fixable in the plugin; the workaround is restating the rules in every dispatch prompt.
- https://github.com/obra/superpowers/issues/2186 "to track instrument-failure gaps in this skill."
  - Broke: a session ran its verification command, read the output and was still wrong, because the search could not have matched, the tool reported success with no effect, or the check exercised another surface than the one the user uses. Not fixed: a collaborator confirmed on 2026-10-21 that the skill's gate and table do not cover silence, absence or surface coverage; the issue stays open as a tracker, because skill wording there changes only behind an eval.
- https://github.com/obra/superpowers/issues/1803 "got a lot of hate from end users about the additional performance hit and token spend."
  - Broke: nothing; a request for an adversarial review of every plan. Removed earlier: the owner had that step as a default in 5.0 and took it out for its latency and token cost, and would bring it back as an option.
- Changelog v6.4.1 (RELEASE-NOTES.md#L188, #2110): sessions told one test file ran only that file; the skill now requires the project's own test command and naming every failure. v6.2.0 (#L267): the notes say deleting the "why order matters" prose lowered test-first compliance (8/10 to 5/10), so the arguments moved into rationalization rows; a larger run did not replicate it (follow-up of 2026-12-28).
- Changelog v6.4.1: every plan gains a Review Focus section, because in the owner's evals every implementer shipped the same crash on an input the spec implied and never named. v6.0.0: the controller may not pre-judge findings for the reviewer, after real runs showed controllers coaching reviewers to skip a finding. v7.0.1: skill text past 20,000 characters is lost after a compaction, so a test fails any SKILL.md at that size.

## Lessons
- One implementation subagent at a time (`skills/subagent-driven-development/SKILL.md#L235`): touched `plugin/shared/jobs.md`, the job layer; no longer applies: that layer was removed on 2026-11-13 (ADR 0023) and each role now runs inline, one task per thread.
- Test-first, proven red, keyed to an observable predicate (bug fix or logic change, not copy or styling): was missing; closed since: `plugin/skills/dev/SKILL.md:34` ("Red first: for a bug fix or a change in logic (not copy, styling, markup or configuration), write the test for it before the first source edit and run it", failing "on an assertion, not on an import, compile or setup error") and the row at `:50`. Keyed to the predicate, not to task text, because #1576 shows "if the task says so" means never.
- Regression proof by reverting the fix and watching the test fail: was missing; closed since: `plugin/skills/dev/SKILL.md:38` ("Break or revert the change, show its `git diff`, see the new test fail, then restore it.").
- Project suite defines green: overlap with `plugin/shared/scripted-checks.md:10` (the repository's typecheck, lint and test scripts on the commit); no change.
- Verify the committed state, not the working tree (#633): overlap with `plugin/skills/dev/SKILL.md:17`, `:35` and `:48`; the kit is stronger (checks run on a clean committed tree); no change.
- Scope re-review to prior findings (#2112): overlap with `plugin/skills/dev/SKILL.md:39` (fix each CONFIRMED finding this change introduced, re-run step 6, no re-review loop), `plugin/agents/reviewer.md:16` (a re-review reads only the range since the last posted head) and `:48` (pre-existing problems kept out of findings); no change.
- Fresh evidence before any completion claim: partial at `plugin/skills/dev/SKILL.md:55` (Done lists conditions but not that each was observed in this run); cost low; weaker than the test-first lesson because the kit's report already carries verify output (`:40`).
- Rules reach subagents only through the dispatch prompt (#237): overlap with `plugin/skills/dev/SKILL.md:39` and `plugin/agents/reviewer.md:11-20` (map facts and plugin root passed explicitly); no change.
- Description workflow-summary trap (`skills/writing-skills/SKILL.md#L95`): closed in ADR 0076 — trimmed multi-step procedural summaries out of `description:` across 6 skills (`dev`, `tester`, `pm`, `review-pr`, `devops`, `reconcile`) so `description:` states triggering symptoms and `Not for` boundaries only, locked mechanically by `csoDescriptionErrors` in `plugin/lib/kit-governance-checks.mjs`.
- Prefer a gate over prose (#384): a PreToolUse test-first gate would be the strongest form, but frontend visual work from Figma would trip it constantly; cost high; revisit only if the skill-line change fails its eval.
- Name the inputs or failure modes the spec implies and no test exercises, and pin each with a test (Review Focus): touches `plugin/agents/test-runner.md:23` (the check list is written from the task and the spec, one line per behaviour a user or caller can observe) and `plugin/skills/dev/SKILL.md:46` (silence in the PRD is no reason to cut); gap: no rule asks for the cases nobody wrote down; cost low (one list at reconcile or build). Unproven for the kit: the section is generic and names no stored-state class.
- The reviewer lists every behaviour it set aside as outside the plan or spec, and the caller rules on each line: touches `plugin/agents/reviewer.md:63` (the report ends with files read and skipped and a status, and has no such list) and `:49` (what the reviewer skips without saying so); gap; cost low.
- The caller does not pre-judge findings for the reviewer: touches `plugin/skills/dev/SKILL.md:39` (lists what the reviewer is passed; nothing forbids a remark on what to skip or how to rank); gap; cost low (one clause).
- A capped fix loop (five rounds, the last two with a fresh implementer on a stronger model): overlap with `plugin/skills/dev/SKILL.md:36` (at most two fix rounds, then stop and show the user); no change.
- A check that ran and was still wrong (#2186: a search that could not match, a tool that reported success with no effect, a check on another surface): overlap for one source at `plugin/shared/source-access.md:18` (saying the PRD is silent needs the `0 hits … tried:` line); gap elsewhere: no line asks an outcome that rests on something being absent to say where it looked; cost low. Upstream confirms the gap and has not worded a fix.
- Skill text past 20,000 characters is lost after a compaction (v7.0.1, the owner's statement about the host): overlap with `plugin/tests/skill-size.test.mjs:12` (9,000 characters per SKILL.md); no change.
- Not taken: an adversarial review of every plan by default (#1803); the owner removed it for latency and token cost.

## Follow-up on 2026-12-18 (`v7.1.0`)

- https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/RELEASE-NOTES.md#L11-L12 "**Small fixes can skip the design doc and plan.**"
- `v7.1.0` (`#2792`, `#2756`) added a shorter path for small changes and standalone one-file tools (Sonnet 5.5 unnecessary opening questions dropped from `15/35` to `6/35`), `#2706` protected uncommitted and gitignored files during worktree cleanup, and `#2714` kept startup message timestamps stable between compactions to preserve prompt caching. Validates standalone `/tedy:dev` ergonomics and prompt-cache hygiene in `tedy-kit`.

## Follow-up on 2026-12-28 (the "why order matters" result)

- https://github.com/prime-radiant-inc/superpowers-evals/blob/82fa8ff60d4524de45e1247446002f8f828185fe/docs/experiments/2026-07-13-1934-tdd-prose-three-arm-rerun.md#L88-L89 "the campaign's #1934 TDD finding does not replicate."
  - On Claude, at twice the runs of the first test: 14/20 with the prose, 17/20 without it (p = 0.451), 10/20 with the arguments moved into table rows (p = 0.333). The Codex half (6/9 to 3/7) was not rerun. In 18 of the 19 failing runs the skill was never loaded, so its text could not have caused the failure (`L97-L104`). The report withdraws the advice to keep the prose (`L118-L121`).
  - The probe shows whether the skill gets loaded, not what its text does once it is. The report is on an unmerged branch, and the release notes still print 8/10 to 5/10 at `v7.1.0` (`#L400`). Nothing else in `docs/` or `plugin/` cites those figures.
