---
name: SWE-agent/mini-swe-agent
pinned: https://github.com/SWE-agent/mini-swe-agent/tree/04d809ceab9df28f9adaed044884180159172930
license: MIT
studied: 2026-12-05
channel: github
domains: agent-skills, evals, platform
use-when: you design stateless bash execution loops, subprocess process-group timeouts, or eval cost/truncation accounting without heavyweight agent frameworks
---

# SWE-agent/mini-swe-agent

Studied on 2026-12-05 at `04d809ce` while distilling minimalist harness invariants for `tedy-kit`. `mini-swe-agent` achieves top SWE-bench scores in ~190 lines of Python (`default.py`) using a stateless `bash`-only subprocess loop, POSIX process-group `SIGKILL` cleanup on timeout, head/tail observation truncation, append-only prompt-cache preservation, and explicit disambiguation between `finish_reason == "length"` cutoffs and malformed tool calls.

## Evidence
- https://github.com/SWE-agent/mini-swe-agent/blob/04d809ceab9df28f9adaed044884180159172930/src/minisweagent/agents/default.py#L100-L105 "The call was billed before parsing failed, so query() never got to charge it."
- https://github.com/SWE-agent/mini-swe-agent/blob/04d809ceab9df28f9adaed044884180159172930/src/minisweagent/environments/local.py#L72-L74 "kills the whole process group on timeout so no children are orphaned."

## Issues and changelog
- https://github.com/SWE-agent/mini-swe-agent/issues/737 "It didn't add the assistant message to history"
  - Broke: raising `FormatError` before recording the assistant turn desynchronized step counts, hid billed API spend, and prevented self-correction.

## Lessons
- Prefer stateless subprocess execution with process-group reaping, non-interactive `PAGER=cat` defaults, and append-only cache-friendly history over stateful PTY daemons: touches `plugin/skills/devops/evals/harness/eval-options.mjs:48` and `plugin/lib/dual-host-smoke.mjs:25`; indexed in ADR 0074; zero runtime overhead.
