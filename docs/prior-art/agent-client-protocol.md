---
name: agentclientprotocol/agent-client-protocol
pinned: https://github.com/agentclientprotocol/agent-client-protocol/tree/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: platform, security, cost
use-when: you integrate with ACP hosts (Antigravity ACP, T3 Code, Zed), track subagent completion state, or aggregate parent and subagent usage/cost telemetry
---

# agentclientprotocol/agent-client-protocol

Studied on 2026-12-05 at `69b215b6` because ACP is the wire protocol underlying `antigravity-acp` and T3 Code. The ACP v1 specification establishes three critical harness invariants: remembered permission grants must re-prompt whenever the command or resolved target changes; a parent `session/prompt` return does not mean spawned subagents have finished; and an ancestor session's reported `cost` already includes all descendant subagent costs (so summing parent + child `cost` double-counts spend, whereas context-window tokens remain per-session).

## Evidence
- https://github.com/agentclientprotocol/agent-client-protocol/blob/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb/docs/protocol/v1/tool-calls.mdx#L249 "request again if the command or resolved target changes."
- https://github.com/agentclientprotocol/agent-client-protocol/blob/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb/docs/protocol/v1/subagents.mdx#L406 "The parent's `session/prompt` response does not mean that its children have stopped."
- https://github.com/agentclientprotocol/agent-client-protocol/blob/69b215b69a45d4fad91a767aefe0cd3cbda7b8bb/docs/protocol/v1/subagents.mdx#L542 "Clients **MUST NOT** add a child's cost to an ancestor's, because the ancestor's cost already includes it."

## Issues and changelog
- https://github.com/agentclientprotocol/agent-client-protocol/issues/554 "there is no protocol-level signal indicating that all `session_update` notifications for that turn have been delivered."
  - Broke: asynchronous `session/update` notifications raced with `session/prompt` return, causing immediate transcript readers to miss trailing chunks unless settled or re-read.

## Lessons
- Bind approvals to exact command+target fingerprints, wait on subagent completion messages rather than parent turn return, and never sum ACP descendant `cost_usd` fields onto ancestor session costs: touches `plugin/lib/action-grant.mjs:130` and `plugin/lib/kit-digest.mjs:80`; indexed in ADR 0074; zero runtime overhead.
