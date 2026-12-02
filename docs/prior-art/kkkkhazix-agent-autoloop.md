---
name: KKKKhazix/agent-autoloop
pinned: https://github.com/KKKKhazix/agent-autoloop/tree/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef
license: MIT
studied: 2026-11-18
channel: github
domains: guardrails, platform
use-when: Designing unattended agent runs that must stop for a human decision on risky actions, or weighing prompt-listed ask rules against enforced gates.
verdict: PARTIAL
stars: 5820 (created 2026-11-03)
---

# KKKKhazix/agent-autoloop

A hub (`kernel/`, SQLite state) routes events to agents by rules. A worker runs one round of `claude -p` (or Codex, ACP and others) and the round exits. The agent's receipt can carry `ask` cards; an answer re-dispatches the run and resumes the same session. Implemented: one round per process, cards, zero-process waiting, resume by session id, an 8-hop event-chain breaker and a retry cap. Partial: the risky-action list (delete data, stop services, spend, message outside) is not enforced by the kernel. `askFirst` is a config list the worker pastes into the prompt as an instruction; enforcement comes only from the agent's permission mode and from recipes that move the risky step into a separate fixed command.

Star check: the stargazer list could not be read with this token (REST 404, GraphQL count 0), so farming was not checked directly. Proxies look organic: 239 commits, 34 distinct issue/PR authors in the last 100, 1073 forks, and the 30 oldest fork owners have accounts from 2012-2026, none newer than 30 days.

## Evidence
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/worker/contract.ts#L67 "其余能自己处理的直接做完。定过的事不要再问。"
  - note: the same line opens with the joined `askFirst` list; this prompt line is the only use of the list outside display code.
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/worker/contract.ts#L68 "要问人就把问题写进回执、结束这一轮；回答来了会再派给你，接着这个会话。"
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/protocol/rules.ts#L19 "const ASK_FIRST = ["
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/plugins/claude/agent.ts#L10 "const PERMISSIONS = { read:"
  - note: rule access maps to Claude Code permission modes (read to plan, edit to acceptEdits, full to bypassPermissions); line 33 passes `--resume` or `--session-id`.
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/kernel/decide.ts#L43-L46 "const MAX_HOPS = 8;"
  - note: line 45 caps retries because each try spends the owner's real tokens.
- https://github.com/KKKKhazix/agent-autoloop/blob/ca5c0ffe2c92be17502c4f1a75cdb71823eeafef/examples/recipes/ops-alerts/SKILL.md#L26 "重启由规则里的脚本做，结果会直接告诉人，你不用核实。"
  - note: the recipe agent runs with `access: read`; after the user picks restart it only emits an event that a separate command rule executes.

## Issues and changelog
- https://github.com/KKKKhazix/agent-autoloop/issues/318 "用默认 askFirst：15 轮里只有 2 轮"
  - Broke: a user test of 5 must-ask tasks x 3 runs found 10/15 acted without asking when `askFirst` was empty, and 2/15 still did with the default list (both service restarts). Fixed: docs only (#330); the default list was not extended.
- https://github.com/KKKKhazix/agent-autoloop/issues/268 "即使在“没事可做”的轮次，由于需要完整重读整段历史会话，单轮输入仍会额外消耗 18 万～19 万 Token。"
  - Broke: answers and rechecks always resume the original session, so idle rounds re-read the whole history. Fixed: no cap added; #272 documents probing with a command rule and starting a fresh session when the outside service recovers.

## Lessons
- A risky-action list given to the model as an instruction leaks (2 of 15 runs even with the list), so irreversible steps need an enforced gate: touches docs/adr/0022-one-approval-per-publish-at-the-command-prompt.md:13; overlap (kit publishes only through the native permission prompt and PreToolUse gates in plugin/hooks/hooks.json); cost low.
- Split capability: the agent that decides runs read-only and asks, and a fixed command performs the irreversible step after the answer: touches plugin/shared/decision-points.md:17; overlap (publish-batch.mjs is the only writer); cost low.
- Card-and-resume waiting for a human is the design the kit tried and removed, because subagents cannot ask and the user lost sight of the work: touches docs/adr/0023-roles-run-inline-and-the-job-layer-is-removed.md:9; overlap (rejected); cost high to revisit.
- Resuming a long session for a check that finds nothing still re-reads the full history; probe with a cheap script and start fresh from a state file: touches docs/prior-art/private/notes/resume-same-subagent-for-fix-rounds.md:1; gap (the note covers fix rounds within TTL, not idle rechecks); cost low.
