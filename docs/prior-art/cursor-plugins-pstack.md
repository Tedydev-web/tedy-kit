---
name: cursor/plugins pstack
pinned: https://github.com/cursor/plugins/tree/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack
license: MIT
studied: 2026-12-18
channel: github
domains: agent-skills, governance, guardrails
use-when: you decide where a rule lives (check, agent definition or prose), where a spawned role's rules go, or whether docs and decision records belong in the repo
verdict: PARTIAL
---

# cursor/plugins pstack

Lauren Tan's plugin in Cursor's plugin repository: 67 skills (24 of them one-principle leaves), 22 playbooks, two agent definitions and no hooks, ported to Claude Code by generated trees and by community ports (backnotprop/pstack, michael-denyer/pstack-claude, ericlitman/open-pstack, chhoumann/t3-pstack). Studied because a 2026-12 tweet said pstack and mattpocock/skills now keep ADRs and docs out of the codebase. pstack has no ADR mechanism: 0 case-sensitive hits for "ADR" in its 640 files at the pin. What it does say: write docs and agent rules last, because nothing fails when an agent skips them; pair each rule with what enforces it; take design rationale from commits and PR discussions; and put a spawned agent's rules in a file the agent reads first. Its "feature map" lives inside the repo, in the generated verify skill. Weak spots for the kit: the worker runs with no questions and opens PRs ready for review, and 75 of 89 upstream issues that mention pstack were open on 2026-12-02.

## Evidence
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/correct/SKILL.md#L22 "Nothing fails when an agent skips them."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/correct/SKILL.md#L26 "Prove each new check fails on a real past mistake."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/correct/SKILL.md#L30 "keep a table in the agent instruction file that pairs each rule with what enforces it"
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/principle-encode-lessons-in-structure/SKILL.md#L11 "The instruction is the symptom."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/why/SKILL.md#L9 "Answer from the record, not the code"
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/technical-writing/SKILL.md#L70 "Make every count or tree claim true at the commit that lands it"
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/poteto-mode/SKILL.md#L20 "before anything else."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/poteto-mode/worker.md#L4 "The bar in your kickoff is the whole bar."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/poteto-mode/worker.md#L7 "Never call a tool that shows a person a question."
- https://github.com/cursor/plugins/blob/398a4386fc824cb5e5aa538b156fccc93c73857a/pstack/skills/create-verification-skill/SKILL.md#L34 "Seed the feature map"

## Issues and changelog
- https://github.com/michael-denyer/pstack-claude/issues/264 "The router was opened in 332 (19%)"
  - Broke: one user's 45 days of Claude Code logs showed the session-start hook text in 1,725 main sessions with the router opened in 19%, the hook text in about 14 of 5,400 subagent logs, and plain subagents opening the router in 4% against 76% for the named agent type. Closed in the port.
- https://github.com/cursor/plugins/issues/864 "Three gaps showed up. They compound"
  - Broke: in one Claude Code coordinator chat with eight background delegates, `TodoWrite` was missing from every delegate's tool list, delegates skipped the principle reads their kickoff asked for, and nothing between the brief and the merge checked either. Open on 2026-12-02.
- https://github.com/cursor/plugins/pull/1249 "gives started agents one rules file"
  - Changed: every spawned agent now reads `worker.md` first, and skill texts were cut.
- https://github.com/cursor/plugins/pull/704 "It also adds a script that finds the next drift."
  - Broke: README claims about the skill tree had gone stale. Fixed: a check compares the docs with the tree.
- https://github.com/chhoumann/t3-pstack/issues/21 "Nothing tells a delegate that it is a leaf."
  - Broke: in the T3 port, leaf delegates re-read the orchestrator skill and spawned more delegates. Closed.

## Lessons
- Put a spawned role's rules in its agent definition, not in hook text or the parent's prose (#264, worker.md line 4): overlap with `plugin/agents/reviewer.md:4` (tools list without Agent, so it cannot fan out) and `plugin/agents/test-runner.md`; no change.
- Keep one table that pairs each rule with what enforces it, and prove a new check fails on a past mistake (correct lines 26 and 30): touches the user's `rules.md` (27 numbered rules) and the README gate table; gap, no table maps a rule to its gate or test; cost low; not taken until a prose-only rule is seen skipped.
- Check docs claims against the tree (#704, technical-writing line 70): touches `plugin/lib/prior-art.mjs:193` (commit trailers must name an existing ADR) and `plugin/lib/prior-art-index.mjs:157` (a position's `kit-surfaces` ADR must exist); partial, no check that a page's cited ADR number exists, and 0 such dangling cites were found on 2026-12-02; cost low if ADRs ever get deleted.
- Take design rationale from commits and PR discussions (why line 9): overlap with the kit's Red/Change/Checked commit bodies (`CLAUDE.md`); no change.
- Not taken: keeping docs and decision records out of the repo; neither pstack nor mattpocock/skills says it, and the kit's pages cite ADR numbers.
- Not taken: the worker's no-question default and ready-for-review PRs (worker.md line 7); they contradict the kit's draft-and-approve rules.

## Follow-up on 2026-12-18 (`aa9d1dfec8a1`)

- https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/harness/pstack/claude-code/skills/poteto-mode/playbooks/eval.md#L7-L8 "The candidate prompt looks like an organic user request. State the goal, not the meta."
- Commit `aa9d1dfec8a1` (`#1422`) added `/no-prose` auditing and strict eval blinding controls (no `eval`/`judge`/`benchmark` names in candidate dirs/prompts, organic user phrasing, negative controls, pairwise A/B order swap, intention-to-treat totals before per-protocol slices). Aligns with `verified-eval.mjs` routing & negative-control hardening (ADR 0106).
