---
name: pingdotgg/t3code
pinned: https://github.com/pingdotgg/t3code/tree/62611089b92bf7d378cbec5692f8f6c2e58570e8
license: MIT
studied: 2026-12-26
channel: github
domains: platform, guardrails
use-when: you rely on a click in T3 Code as the user's own decision, or let one thread message, steer or answer another
verdict: REFERENCE
stars: 113022 (created 2026-02-08)
---

# pingdotgg/t3code

The app the maintainer runs Claude Code, Codex and Antigravity in. Its MCP server gives every agent tools for its own thread and for others. Read on 2026-12-26: the tools for threads, their handlers, the `t3 thread send` command, and issue 54296.

## Evidence
- https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/apps/server/src/mcp/toolkits/thread/tools.ts#L165 "respond: answer one with `answers`; this cannot approve a permission request."
- https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/apps/server/src/mcp/toolkits/thread/tools.ts#L119 "edit: replace its `text`; attachments stay."
- https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/apps/server/src/mcp/toolkits/thread/handlers.ts#L377 "createdBy: \"agent\","
- https://github.com/pingdotgg/t3code/blob/62611089b92bf7d378cbec5692f8f6c2e58570e8/apps/server/src/cli/thread.ts#L1262-L1263 "message answers the question instead, as the app's composer does."

## Issues and changelog
- https://github.com/pingdotgg/t3code/issues/54296 "the asking agent cannot tell the text from the user's answer, so a status message can be read as a yes to an approval question."
  - Broke: a script sent a status line to a thread that waited on a question, and the thread took it as the user's answer. Not fixed: closed as not planned on 2026-12-24. The server notes that an agent sent it, and nothing of that reaches the agent that asked.

## Lessons
- An answer in a card proves that somebody answered, not that the user did. Touches plugin/gates/host-write-gate.mjs; gap closed on Claude Code and Antigravity: no agent answers a card of its own thread or gives an answer that carries an approval code, and any other answer needs the user; cost: a question on a call that no session here has made so far.
- A command line of the host reaches the same doors as its tools. Touches plugin/gates/git-gate.mjs (`thread-send`); gap closed for `t3 thread send`; other subcommands act on threads too and were not read.
