---
name: 94soon/agent-guard
pinned: https://github.com/94soon/agent-guard/tree/2cdc69c8e26eee9780714abd07dfad5e18376474
license: MIT
studied: 2026-12-26
channel: github
domains: security, guardrails
use-when: you scan what a commit will take before the commands that stage it have run
verdict: REFERENCE
stars: 52 (created 2026-05-03)
---

# 94soon/agent-guard

A guard in shell script for Claude Code and Codex: it masks secrets in what a tool prints and scans a commit for them before it is made. Read on 2026-12-26: the part of its git gate that follows `git add` and `git commit` through one command.

## Evidence
- https://github.com/94soon/agent-guard/blob/2cdc69c8e26eee9780714abd07dfad5e18376474/plugins/agent-guard/bin/lib/git-gate.sh#L2889-L2890 "so a later commit scans all of them."

## Issues and changelog
- https://github.com/94soon/agent-guard/pull/344 "follow an unquoted tilde cd target to HOME in the git gate"
  - Broke: a `cd ~/…` in front of a git call left the gate in the wrong folder, so it read another repository. Fixed: the tilde is expanded as the shell does it.

## Lessons
- A hook runs before the first word of a command, so what `git add` stages in the same command is not in the index yet; the gate has to read the working tree. Touches plugin/lib/pushed-claude-settings.mjs (`commitRefusal`); gap closed; cost: the new files are read once, up to 64 MB.
- Theirs scans every changed file once anything was staged in the command. The kit asks git which new files the named paths take, so a stray file elsewhere stays out when the path is written out.
