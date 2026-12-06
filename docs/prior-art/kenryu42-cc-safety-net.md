---
name: kenryu42/cc-safety-net
pinned: https://github.com/kenryu42/cc-safety-net/tree/267e8d083eccd0512da3652c6b632bb20b33d2fd
license: MIT
studied: 2026-12-06
channel: github
domains: guardrails, platform, security
use-when: you normalize multi-host PreToolUse payloads across Claude Code and Google Antigravity background tasks
---

# kenryu42/cc-safety-net

Studied on 2026-12-06 at `267e8d08` during the 25-repo OSS benchmark audit to audit host-specific tool bypasses on Google Antigravity. Its `antigravity-cli` adapter checks `inputSentToTask(input.toolCall?.args, toolName)` so shell commands piped into a background session via `manage_task` (`Action: "send_input"`) cannot bypass `run_command`-only `PreToolUse` guards.

## Evidence
- https://github.com/kenryu42/cc-safety-net/blob/267e8d083eccd0512da3652c6b632bb20b33d2fd/src/hosts/antigravity-cli/hook.ts#L67-L79 "const sent = inputSentToTask(input.toolCall?.args, toolName);"

## Lessons
- Route Antigravity `manage_task` `send_input` payloads through the `Bash` gate pipeline and restrict read-only subagents (`tedy-reviewer`) to `manage_task` `list` and `status` only: touches `plugin/lib/antigravity-hook.mjs:78` and `plugin/lib/antigravity-hook.mjs:226`; closed in ADR 0075.
