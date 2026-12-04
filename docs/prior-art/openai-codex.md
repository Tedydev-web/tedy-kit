---
name: openai/codex
pinned: https://github.com/openai/codex/tree/828fa3c2d43427c29213560df861468ae7a10081
license: Apache-2.0
studied: 2026-12-04
channel: github
domains: guardrails, security, platform
use-when: you authorize a one-way action directly from user-provenance turn prompts while rejecting model- or tool-originated text
---

# openai/codex

Studied on 2026-12-04 at `828fa3c2`. OpenAI's open-source coding CLI and app-server in Rust. Its Guardian authorization checks distinguish `origin == "user"` from `origin == "automatic"` so only explicit user-originated objectives carry authorization, never model-generated or tool-returned text.

## Evidence
- https://github.com/openai/codex/blob/828fa3c2d43427c29213560df861468ae7a10081/codex-rs/app-server/tests/suite/v2/guardian_goal_tests.rs#L8 "/// A goal set after spawning a worker must reach its reviewer only with user provenance."
- https://github.com/openai/codex/blob/828fa3c2d43427c29213560df861468ae7a10081/codex-rs/app-server/tests/suite/v2/guardian_goal_tests.rs#L10 "automatic goal is not authorization"

## Issues and changelog
- https://github.com/openai/codex/pull/65651 "Hide plugin and connector install tools in `codex exec`"
  - Broke: non-interactive `codex exec` exposed interactive plugin and connector install tools that could not be confirmed safely. Closed upstream by removing those tools in `codex exec`.

## Lessons
- Grant single-use turn authorization when the human's own prompt (`origin == "user"`) explicitly commands a named target action (`merge #N`, `ready #N`, `release vX.Y.Z`), while ignoring assistant and tool-result text: touches `plugin/lib/action-grant.mjs:1`; gap closed in ADR 0067; low cost.
