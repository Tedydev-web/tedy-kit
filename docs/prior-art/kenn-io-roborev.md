---
name: kenn-io/roborev
pinned: https://github.com/kenn-io/roborev/tree/d1eb4c981ab3c8c41f785edd8329ab2ec8b7efed
license: MIT
studied: 2026-12-06
channel: github
domains: guardrails, platform, qa
use-when: you normalize multi-agent hook payloads fail-closed on malformed tool input JSON
---

# kenn-io/roborev

Studied on 2026-12-06 at `d1eb4c98` during the 25-repo OSS benchmark audit to compare multi-agent review hooks and fail-closed JSON decoding against `antigravity-hook.mjs` and `reviewer-gate.mjs`. `roborev` decodes normalized hook tool inputs strictly and rejects malformed payloads before dispatching review state transitions.

## Evidence
- https://github.com/kenn-io/roborev/blob/d1eb4c981ab3c8c41f785edd8329ab2ec8b7efed/cmd/roborev/agent_hook_handler.go#L33-L49 "decode normalized tool input:"

## Lessons
- Fail closed whenever normalized MCP or host hook tool arguments cannot be decoded as JSON, and bound background-task tools (`manage_task`) on read-only reviewer subagents: overlap with `plugin/lib/antigravity-hook.mjs:315` (`invalidMcpArguments`) and tightened on `manage_task` in ADR 0075.
