---
name: itsthecsguy/ratchet
pinned: https://github.com/itsthecsguy/ratchet/tree/36c930593500e9945fc928a480223bae927331d5
license: MIT
studied: 2026-12-16
channel: github
domains: guardrails, agent-skills, platform, testing
use-when: checking instructions against rules or recovering incomplete Antigravity step outputs
---

# itsthecsguy/ratchet

Studied on 2026-12-05 at `023d97f6` (distinct from `lloydjf/ratchet` in `ratchet.md`). `itsthecsguy/ratchet` compiles fenced `rule`/`scenario` fixtures from `SKILL.md` into cross-harness hooks, backtests new rules against the last 200 git commits and local transcripts before promoting `shadow -> warn -> enforce`, and documents how Antigravity `PostToolUse` recovers missing stdout and exit codes from `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt`.

## Evidence
- https://github.com/itsthecsguy/ratchet/blob/023d97f6ee582384d661a4688d899b6b25626c93/crates/ratchet-hook/src/antigravity.rs#L9-L11 "<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt"
- https://github.com/itsthecsguy/ratchet/blob/023d97f6ee582384d661a4688d899b6b25626c93/ARCHITECTURE.md#L36-L38 "BREAKER_THRESHOLD"

- https://github.com/itsthecsguy/ratchet/blob/36c930593500e9945fc928a480223bae927331d5/crates/ratchet-cli/src/lint/skillcheck.rs#L269 "hits.sort()"
- https://github.com/itsthecsguy/ratchet/blob/36c930593500e9945fc928a480223bae927331d5/crates/ratchet-cli/src/lint/skillcheck.rs#L276 "Diagnostic::new(Code::W110"
- https://github.com/itsthecsguy/ratchet/blob/36c930593500e9945fc928a480223bae927331d5/crates/ratchet-cli/src/lint/skillcheck.rs#L370 "Diagnostic::new(Code::W112"
- https://github.com/itsthecsguy/ratchet/blob/36c930593500e9945fc928a480223bae927331d5/CHANGELOG.md#L48 "W112` and `W113` are new warnings"

## Issues and changelog
- https://github.com/itsthecsguy/ratchet/issues/3 "3.1 ms"
  - Broke: initial Antigravity workspace discovery checked `.agents/` plural only (missing `.agent/` singular) and flagged `cd ../sibling-repo` with false `W103` path warnings until patched in `v0.1.2`.


New warnings can break strict CI on upgrade. Preserve actionable locations and test both allowed and refused examples. The lloydjf/ratchet project concerns replay.

## Lessons
- Bind a warning to a rule and its first concrete example. plugin/lib/skill-gate-lint.mjs checks a bounded subset of commands. Keep explicit refusals as negative controls.
- Track permission declarations separately. W112 coverage requires parsing allowed-tools and evaluating its patterns. The current example scan cannot certify those permissions.
- Recover missing Antigravity `PostToolUse` `run_command` output and exit status from `<artifactDirectoryPath>/.system_generated/steps/<stepIdx>/output.txt` before running post-push checks: touches `plugin/lib/antigravity-hook.mjs:340`; indexed in ADR 0074; zero idle overhead.
