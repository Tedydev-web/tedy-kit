---
name: sd0xdev/sd0x-harness
pinned: https://github.com/sd0xdev/sd0x-harness/tree/27879b5c67729e6f5d2cda4aa976d5c6125b9141
license: MIT
studied: 2026-12-17
channel: github
domains: agent-skills, guardrails, platform
use-when: you compare multi-host hook enforcement vs skills-only distribution across Claude Code and Codex CLI
---

# sd0xdev/sd0x-harness

Studied on 2026-12-17 at `27879b5c` (MIT). `sd0x-harness` pairs a compact launch rule core with on-demand procedures and hook-enforced reminders that survive context compaction on Claude Code, while limiting Codex CLI to skills-only distribution.

## Evidence
- https://github.com/sd0xdev/sd0x-harness/blob/27879b5c67729e6f5d2cda4aa976d5c6125b9141/README.md#L11 "Since v5 only a small rule core loads at launch, and the detailed procedures load when their situation arises. Hooks are digest-bound reminders that survive compaction, and Codex reviews independently."
- https://github.com/sd0xdev/sd0x-harness/blob/27879b5c67729e6f5d2cda4aa976d5c6125b9141/README.md#L13 "Full control plane on Claude Code. Skills-only distribution for Codex CLI and other compatible agents."

## Lessons
- Do not settle for skills-only Codex distribution now that Codex `0.178.0` ships stable `hooks.json` (`SessionStart`, `PreToolUse`, `PostToolUse`, `PreCompact`) and `.codex-plugin/plugin.json`: `tedy-kit` compiles both skills AND fail-closed `PreToolUse` gates + `PostToolUse` grant minting for Codex (`plugin/lib/codex-build.mjs`, ADR 0100). Taken back on 2026-12-26: no hook of the kit ever ran in Codex, so the kit gives it the skills only, as this project does (ADR 0128).
- Preserve compact always-on launch rules while keeping detailed craft and procedures on-demand (consistent with ADR 0086 three-layer spine).

## Revisit trigger
Revisit Codex `Stop` loop hooks only if live Codex sessions exhibit prose-question or post-compact drift after `SessionStart` + `PreCompact` hooks are active.
