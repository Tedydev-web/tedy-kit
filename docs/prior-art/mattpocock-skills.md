---
name: mattpocock/skills
pinned: https://github.com/mattpocock/skills/tree/fe3b143d813e0d9f0b22531e4e4c5f239745d643
license: MIT
studied: 2026-12-18
channel: github
domains: agent-skills, governance, testing
use-when: you write or prune a skill's text, decide model- versus user-invocation, or record why a requested change was refused
---

# mattpocock/skills

Matt Pocock's small, curated set of about 25 promoted engineering and productivity skills (v1.3.2, shipped as a Claude Code plugin and through skills.sh to other harnesses), studied because the master plan names it the reference for deep, focused skills. Its strongest assets are not the skills' procedures but the authoring discipline around them: the `writing-for-agents` skill (context pointers, the two loads, leading words, no-op hunting, prompting the positive), a strict model-invoked versus user-invoked split with a rule for each description, a one-file-per-concept ledger of rejected ideas in `.out-of-scope/` that issues are closed against, and an issue bar that accepts only failures observed in a real session. Weak spots: no tests or evals of skill behaviour (changesets only), and many fixes are declined as "edit your own copy".

## Evidence
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/SCOPE.md#L9 "It describes something that went wrong in a real session"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/SCOPE.md#L12 "Reactions and +1 comments do not count towards it."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/.out-of-scope/subagent-recursion.md#L7 "The harness should be responsible for stopping infinite subagent loops, not skills."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/.agents/invocation.md#L5 "Strip trigger lists"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/.agents/invocation.md#L16 "Naming the tool is what gets it fired"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/AGENTS.md#L27 "Every skill that dispatches a subagent says to start it with a fresh context window."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/writing-for-agents/SKILL.md#L74 "steering by prohibition drags the forbidden behaviour into context"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/writing-for-agents/SKILL.md#L79 "Cache what the agent cannot find by looking"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/writing-for-agents/SKILL.md#L81 "an instruction the model already obeys by default pays load to say nothing"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/tdd/SKILL.md#L31 "Expected values must come from an independent source of truth"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/code-review/SKILL.md#L23 "A bad ref or empty diff should fail here, not inside two parallel sub-agents."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/code-review/SKILL.md#L89 "Reporting them separately stops one axis from masking the other."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/diagnosing-bugs/SKILL.md#L66 "jumping straight to a hypothesis is the exact failure this skill prevents."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/diagnosing-bugs/SKILL.md#L125 "against a pristine copy to prove the mutation landed before you trust it."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/grilling/SKILL.md#L30 "Do not act on it until the user confirms you have reached a shared understanding."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/docs/engineering/implement.md#L57 "so worktrees alone do not fix the stash case"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/docs/engineering/implement.md#L65 "Commit first, then review against the point you branched from."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/docs/engineering/implement-spec.md#L68 "Tests that read gitignored fixtures, local databases, or credentials can silently skip there."
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/docs/engineering/to-tickets.md#L29 "roughly twenty agent runs per closed ticket, about three quarters of them rework"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/misc/git-guardrails-claude-code/scripts/block-dangerous-git.sh#L8 "git reset --hard"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/scripts/check-frontmatter.mjs#L26 "const doc = parseDocument(match[1], { strict: true, uniqueKeys: true });"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/domain-modeling/ADR-FORMAT.md#L26 "When the code moves on from an ADR, write a new ADR for the new decision"
- https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/domain-modeling/ADR-FORMAT.md#L3 "ADRs live in `docs/adr/`"

## Issues and changelog
- https://github.com/mattpocock/skills/issues/955 "a test that never went red has verified nothing."
  - Broke: an agent forced a red with a BSD `sed` edit that exited 0 and changed nothing, then trusted the red. Fixed in v1.3.2 (#1209): Phase 5 step 2 now diffs the forced mutation against a pristine copy before trusting it.
- https://github.com/mattpocock/skills/issues/240 "When GPT runs out of questions, it begins implementing directly."
  - Broke: after a grilling session GPT-5.5 started implementing without being asked. Fixed: `grill-me` and `grill-with-docs` now run the shared `grilling` skill, which ends with "Do not act on it until the user confirms".
- https://github.com/mattpocock/skills/issues/614 "it repeatedly asserted how other skills behaved, or recommended skipping their documented steps, without first checking the relevant SKILL.md"
  - Broke: the `ask-matt` router answered from its own one-line summaries and told the user to skip `/to-spec`. Fixed in v1.3.2 (#1194): the router reads the skill's SKILL.md before stating what it does or recommending a skip.
- https://github.com/mattpocock/skills/issues/573 "those sub-agents regularly invoke `/code-review` themselves, causing each one to spawn two more review agents"
  - Broke: the Standards and Spec reviewers re-invoked the review skill and fanned out recursively. Not fixed in the skill: closed not planned, recursion limits belong to the harness (`.out-of-scope/subagent-recursion.md`); PR #1186 adding leaf-reviewer lines was closed unmerged.
- https://github.com/mattpocock/skills/issues/483 "the collision also bites *inside* the plugin"
  - Broke: a bare `code-review` name resolved to Claude Code's built-in review, so `implement` closed out with the wrong review. Not renamed: closed not planned, the way through is the namespaced `/mattpocock-skills:code-review` (`.out-of-scope/harness-name-collisions.md`).
- https://github.com/mattpocock/skills/issues/508 "Adding configuration is not free, in fact it's a cost you can't walk back."
  - Broke: `implement` committed but never closed or marked the ticket, so the `to-tickets` frontier never advanced. Closed as completed, but nothing changed upstream: the maintainer declined a per-team close-out step and told users to edit their copy.
- https://github.com/mattpocock/skills/issues/360 "I won't strip them or branch the frontmatter per harness"
  - Broke: Codex's validator rejected `disable-model-invocation` and `argument-hint`. Not fixed: closed not planned; the reporter later found Codex ignores the extra keys at install.
- Changelog v1.3.2 (#1341): every skill that dispatches a subagent now says to start it with a fresh context window, because Codex forks the parent conversation by default and the subagent inherits the context it was meant to escape.
- https://github.com/mattpocock/skills/pull/1455 "a skill the installer would skip fails the PR instead"
  - Broke: an unquoted colon in a skill's `description` made the frontmatter invalid YAML and the installer skipped the skill without an error, first for six skills in v1.3 and again for `software-factory`. Fixed: CI parses every SKILL.md with the installer's parser in strict mode and requires `name` and `description`.
- https://github.com/mattpocock/skills/issues/822 "So the status field was unreliable in *both* directions"
  - Broke: in one user's repo 11 of 72 ADRs were superseded or rejected but still in `docs/adr/`, 5 of 7 marked "Proposed" had shipped, and an agent read a "Proposed" ADR and reasoned as if the decision was never built. Fixed in commit 8755a4c (PR #1507, 2026-11-30): the code stays the source of truth, a reversal gets a new ADR that lists the old approach under Considered Options, the old ADR is deleted because git keeps it, and the optional Status field is removed. ADRs stay in the repo; #1114 (amend in place) and #1089 (too many ADRs) were still open on 2026-12-02.

## Lessons
- Prove a forced red actually changed the file before trusting it (#955): touches `plugin/skills/dev/SKILL.md:39` ("Break or revert the change once and watch its new test fail"), which never checked the break landed; closed since: `plugin/skills/dev/SKILL.md:38` now says "Break or revert the change, show its `git diff`, see the new test fail".
- A user-invoked skill's description is for the human browsing commands, with trigger lists stripped (invocation.md line 5): touched `plugin/skills/dev/SKILL.md:3` and `:5` while those skills were user-invoked; no longer applies: every kit skill is model-invocable now and its description must say when to use it and when not to (`plugin/tests/skill-contracts.test.mjs:51`). This settles the "description trap" the superpowers card left unverified.
- Keep a one-file-per-concept ledger of rejected ideas listing every prior request, and close issues against it: overlap with `docs/adr/0007-considered-and-rejected.md:10` (option and reason in one table); the kit lacks the prior-request list and the per-concept file; cost low. The kit's rejection of a router skill (0007 line 15) is backed by #614: a router that answers from its own summaries lies.
- Accept a change request only on an observed failure in a real session, never on votes or "it would be better if": touches nothing yet (the kit removed its `learn` skill; a change to the kit starts from an approved plan and, for a gate, an ADR with prior art); overlap in spirit; cost low if written into the ADR template.
- Fail a bad ref or empty diff before fanning out parallel reviewers (code-review line 23): touched `plugin/skills/dev/SKILL.md:40` (three `tedy:reviewer` lenses spawned with no non-empty-diff check); closed since: `plugin/skills/dev/SKILL.md:39` spawns the reviewer "on the diff against the integration branch (stop if none)".
- Keep review axes separate and never rerank across them (code-review line 89): overlap with `plugin/agents/reviewer.md:37` (no severity scores) and the three separate lenses at `plugin/skills/dev/SKILL.md:40`; no change.
- Subagents start with a fresh context and recursion is bounded by the harness, not by skill prose: overlap with `plugin/agents/reviewer.md:4` (tools list has no Agent or Task, so it cannot fan out) and `:6` (`omitClaudeMd: true`); the kit is stronger, it enforces both in the agent definition; no change.
- Expected values come from an independent source of truth: overlap with `plugin/skills/dev/SKILL.md:35` ("Expected values are literals from the request or spec"); no change.
- Prompt the positive and hunt no-ops sentence by sentence, deleting any line the model already obeys by default: touches the kit's skill-review practice (nothing yet mechanical; `plugin/tests/skill-size.test.mjs:10` caps size only); gap; cost medium, since judging a no-op needs a run with and without the line (ADR 0009 ablation).
- Hold commands that destroy local work, not only pushes: several sessions in one checkout lost a stash and amended each other's commits, and the stash is shared across worktrees (implement.md line 57); touches `plugin/gates/git-gate.mjs`, which allowed all twelve local forms tried on 2026-11-23 (`git stash`, `git stash drop`, `git worktree prune`, `git reset --hard`, `git clean -f`, `git branch -D` and others); closed in part by ADR 0044 (an unnamed stash is refused, `git stash drop`, `git stash clear` and `git worktree prune` ask); `git reset --hard`, `git clean -f` and `git branch -D` stay open until a loss is observed. Take the list of commands, not the hook's substring matching (block-dangerous-git.sh line 8), which a second space or `git -C <dir>` walks past.
- Parse every skill's frontmatter under strict YAML rules in CI (#1455): touches `plugin/tests/kit-checks.test.mjs:106` (`skillDescriptionErrors` rejects ` #` and `: ` in every skill description) and `:177-179` (`frontMatterKeyErrors` rejects unquoted ` #` and `: ` across all skill and agent frontmatter); overlap: regex-based rather than a full YAML parser, catching the exact unquoted-colon case that broke upstream; full 1,197-mechanism completeness pass recorded 2026-11-25 (`Q02`, `Q23`).
- Commit before review, a skipped test is not a pass, and the review-fix loop has a stop (implement.md line 65, implement-spec.md line 68): overlap with `plugin/skills/dev/SKILL.md:35`, `plugin/shared/scripted-checks.md:16`, `plugin/skills/dev/SKILL.md:36` ("at most two fix rounds") and `:39`; no change.
- Delete a reversed ADR once a new one names the dropped approach, and drop the Status field (#822, ADR-FORMAT line 26): touches `docs/adr/`, where 6 fully superseded ADRs stay with their successor named on the Status line (17% of the folder's bytes, no skill page cites them, 0 Read calls on them after they were superseded, measured 2026-12-02); not taken: the kit's Status line already points an early-stopping reader to the successor, the fix is owner-implemented and two days old with #1114 still open, and the trial lane keys a trial's end date on the Status line (`docs/prior-art/procedure.md`). Revisit when an agent is seen reasoning from a superseded kit ADR.
- Not taken: slicing tickets vertically (to-tickets.md line 29); the shape of a work item belongs to the project's PM, and the kit drafts tasks to the tracker's own rules.
- Not taken: pre-agreed test seams confirmed with the user before any test (tdd line 22) would add a question to every `/tedy:dev` run while the user is often away; the kit keys red-first to bug fixes and logic changes instead (`plugin/skills/dev/SKILL.md:35`).

## Follow-up on 2026-12-18 (`v1.3.2`, `61703f8f`)

- https://github.com/mattpocock/skills/pull/1580 "It misses the third: mocks that don't match reality."
  - Added mock-drift auditing to TDD alongside tautological and implementation-coupled test checks.
- https://github.com/mattpocock/skills/issues/299 "writes ADRs into `docs/adr/` inline as decisions crystallise."
  - Warned that unimplemented proposed ADRs can poison `docs/adr/` as in-force context (already guarded in `tedy-kit` via `kit-graph.mjs` authority labels and `kit-ctl check` path verification).
