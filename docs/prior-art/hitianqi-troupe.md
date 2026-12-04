---
name: hitianqi/troupe
pinned: https://github.com/hitianqi/troupe/tree/c844a457132be4a87c12c3a6007d151ddacd96dc
license: MIT
studied: 2026-11-18
channel: github
domains: platform, guardrails
use-when: you design a gate where a human approves a plan or a step and later actions must refuse if the approved text changed, or you split work across parallel agents in worktrees
verdict: PARTIAL
stars: 135 (created 2026-10-24)
---

# hitianqi/troupe

A TypeScript CLI plus one skill. The session that runs the skill is the orchestrator. Each role runs as a Claude Code or Codex session in its own tmux window, git worktree and branch. Code enforces these: approval is bound to a sha256 of the plan and every role text it references, so dispatch refuses after any edit. A `touches` overlap between two roles needs a `depends_on` order. Each role's flags must pin the agent's permission mode. Files a role changed outside its `touches` are listed. Teardown refuses until every workflow gate is approved and each role branch is merged by ancestry or by equal content. Approval is a y/N prompt or a key in the panel. The CLI `approve` refuses unless stdin and stdout are both terminals, so an agent's non-interactive shell cannot approve. The panel path was not traced. The screen row is right except for one part: the MR OK gate before push is prose only. Nothing in code stops the orchestrator's own `git push` before that gate.

## Evidence
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/state.ts#L19 "over the plan's bytes and, in role order, the bytes of each text a role names"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/role-commands.ts#L116 "the plan as it is now is not approved; run troupe approve from a terminal"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/commands.ts#L63 "the plan or referenced text changed while approval was open; approve again"
  - note: the hash is re-read after the y/N answer, so an edit made while the prompt is open voids the approval
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/commands.ts#L240 "approve requires both stdin and stdout to be terminals"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/plan.ts#L189 "but neither depends on the other"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/plan.ts#L181 "flags must pin"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/state.ts#L129 "const outside = changed.filter(file => !touches.some(touch => overlaps(touch, file)))"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/role-commands.ts#L297 "not approved yet; teardown waits for it"
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/src/role-commands.ts#L274 "its changes differ from the target"
  - note: a squash or rebase merge still counts as merged when the branch's changed files match the target
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/skills/troupe-mission/SKILL.md#L145 "Nothing is pushed before"
  - note: prose rule only; no code path gates the push
- https://github.com/hitianqi/troupe/blob/c844a457132be4a87c12c3a6007d151ddacd96dc/skills/troupe-mission/SKILL.md#L138 "One fix round, then you rule"

## Issues and changelog
- https://github.com/hitianqi/troupe/issues/48 "Teardown is what deletes work, so the code should hold the line."
  - Broke: the orchestrator tore down role worktrees, branches and windows right after it opened the PR, so review changes had no builder context left. Fixed: a `merged` gate was added before teardown, and teardown refuses until every gate is approved (`--force` overrides).
- https://github.com/hitianqi/troupe/issues/82 "a role that is gone without a result never produces one"
  - Broke: a role that crashes before it writes its result sends no wake-up, so the mission stalls silently. Fixed: open as of the pin.
- https://github.com/hitianqi/troupe/issues/54 "so a later review ending is not seen as a new finish"
  - Broke: the orchestrator was not woken when a Codex reviewer finished a later review. Fixed: closed by commit e302b17; a comment suggests the cause is troupe reading Codex turn ends from the session log, which lost the reviewer after its first turns.

## Lessons
- Bind an approval to a hash of the exact approved bytes plus every file they reference, and re-check that hash at the moment of action: touches plugin/lib/infra-run-preview.mjs:9 (previewHash over infra preview fields) and plugin/gates/publish-quote-gate.mjs:100-104 (posted body must match text shown in the transcript); overlap, the kit binds approval to content too; KB has the same idea in didi/helixharness (index line 717); cost low.
- A cleanup that deletes work should refuse in code until a human gate is approved and each branch is provably merged (ancestor, or equal content after squash): touches plugin/lib/review-worktree.mjs:56 (review worktree removed with --force, not work-bearing); gap only if the kit ever owns work worktrees; cost low.
- Parallel roles need declared file scopes, a refusal when two scopes overlap with no order, and a post-run list of files changed outside scope: touches docs/adr/0023-roles-run-inline-and-the-job-layer-is-removed.md:1 (kit runs roles inline) and KB note worktree-session-tools-isolate-code-only (index line 283); gap, but out of scope while the kit has no parallel jobs; cost medium.
- A gate written only in the skill's prose (MR OK before push) is not enforced; the kit's push gate is a hook: touches plugin/gates/git-gate.mjs:201 (push classified for the PreToolUse gate); overlap, the kit is stronger here; cost low.
- Push-style wake-ups need a notice for every terminal state, including a crash with no result (issue 82): touches docs/adr/0019-jobs-run-as-native-background-subagents.md:3 (superseded by 0023); no current kit surface, so gap only if jobs return; cost low.
