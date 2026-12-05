---
name: itsthecsguy/ratchet
pinned: https://github.com/itsthecsguy/ratchet/tree/023d97f6ee582384d661a4688d899b6b25626c93
license: MIT
studied: 2026-12-05
channel: github
domains: guardrails, platform, testing
use-when: you recover truncated Antigravity `PostToolUse` outputs from `.system_generated/steps/<stepIdx>/output.txt` or backtest candidate hook rules against session transcripts
---

# itsthecsguy/ratchet

Studied on 2026-12-05 at `023d97f6` (distinct from `lloydjf/ratchet` in `ratchet.md`). `itsthecsguy/ratchet` compiles fenced `rule`/`scenario` fixtures from `SKILL.md` into cross-harness hooks, backtests new rules against the last 200 git commits and local transcripts before promoting `shadow -> warn -> enforce`, and documents how Antigravity `PostToolUse` recovers missing stdout and exit codes from `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt`.

## Evidence
- https://github.com/itsthecsguy/ratchet/blob/023d97f6ee582384d661a4688d899b6b25626c93/crates/ratchet-hook/src/antigravity.rs#L9-L11 "<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt"
- https://github.com/itsthecsguy/ratchet/blob/023d97f6ee582384d661a4688d899b6b25626c93/ARCHITECTURE.md#L36-L38 "BREAKER_THRESHOLD"

## Issues and changelog
- https://github.com/itsthecsguy/ratchet/issues/3 "3.1 ms"
  - Broke: initial Antigravity workspace discovery checked `.agents/` plural only (missing `.agent/` singular) and flagged `cd ../sibling-repo` with false `W103` path warnings until patched in `v0.1.2`.

## Lessons
- Recover missing Antigravity `PostToolUse` `run_command` output and exit status from `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt` before running post-push checks: touches `plugin/lib/antigravity-hook.mjs:340`; indexed in ADR 0074; zero idle overhead.
