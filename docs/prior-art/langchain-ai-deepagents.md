---
name: langchain-ai/deepagents
pinned: https://github.com/langchain-ai/deepagents/tree/2abd693cc95517974e632e2fdca1780f32dd5327
license: MIT
studied: 2026-11-25
channel: github
domains: guardrails, testing
use-when: you weigh turning `pipefail` on for every command an agent runs, or relabelling a command result whose status came from the last stage of a pipeline
---

# langchain-ai/deepagents

An agent library whose `execute` tool returns a command's output with a status line built from the exit code. Read on 2026-11-25: the status-line code in `libs/deepagents/deepagents/middleware/filesystem.py` at the pinned commit, and the closed pull request that proposed to relabel a masked pipeline.

## Evidence
- https://github.com/langchain-ai/deepagents/blob/2abd693cc95517974e632e2fdca1780f32dd5327/libs/deepagents/deepagents/middleware/filesystem.py#L1662 "returns combined stdout/stderr with the exit code"
- https://github.com/langchain-ai/deepagents/blob/2abd693cc95517974e632e2fdca1780f32dd5327/libs/deepagents/deepagents/middleware/filesystem.py#L3221 "[Command {cmd_status} with exit code {exit_code}]"

## Issues and changelog
- https://github.com/langchain-ai/deepagents/pull/5943 "An agent that trusts the status line concludes the tests passed."
  - Broke: the status line said a command succeeded when its test stage failed behind a pipe. The pull request rejected `pipefail` for every command, because `seq 100000 | head -2` then reports 141, and relabelled the result instead. It was closed without a merge, so the status line at the pinned commit still reads the last stage only.

## Lessons
- `pipefail` on every command makes correct commands fail: `head` closes the pipe and the producer dies on `SIGPIPE`. Touches plugin/lib/test-exit-status.mjs; overlap until 2026-12-23: the kit offered `pipefail` only when every later stage is `tail`, and a log file with the status printed otherwise; ADR 0115 removed the refusal and both offers; cost: none.
- The source owns its shell tool and can relabel a result; a plugin cannot change what the host's Bash tool returns. Touches plugin/gates/git-gate.mjs; gap: the kit refused the masked form before it ran instead, at one refused call each time, until ADR 0115 removed the refusal on 2026-12-23; cost: none now.
