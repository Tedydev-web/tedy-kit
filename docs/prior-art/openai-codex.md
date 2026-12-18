---
name: openai/codex
pinned: https://github.com/openai/codex/tree/828fa3c2d43427c29213560df861468ae7a10081
license: Apache-2.0
studied: 2026-12-18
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
- Honor Codex `0.179.0` strict hook wire envelopes (`SessionStart(compact)` queued after compaction, `#[serde(deny_unknown_fields)]` on `PostToolUse` and matcher-less `Stop` `{ decision: "block", reason }`, canonical shell `tool_name: "Bash"`, `Process exited with code N` headers, `ContextualUserFragment` filtering, and synchronous `request_user_input` vs ack-only `request_user_input_async`): touches `plugin/lib/codex-transcripts.mjs:1`, `plugin/lib/codex-hook.mjs:1`, `plugin/lib/codex-build.mjs:1`, `plugin/lib/session-hooks.mjs:1`, `plugin/lib/session-search.mjs:1`; gap closed in ADR 0107; low cost.

## Follow-up on 2026-12-18 (`rust-v0.179.0`, `def35dcf`)
- Verified `openai/codex` `rust-v0.179.0` (`def35dcf`, Apache-2.0) hook wire contracts and session rollout format for full Codex lifecycle and transcript parity:
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/core/src/session/mod.rs#L5706 "state.queue_pending_session_start_source(codex_hooks::SessionStartSource::Compact);"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/hooks/src/schema.rs#L145-L155 "pub(crate) struct PostToolUseCommandOutputWire {"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/hooks/src/schema.rs#L486-L492 "pub(crate) struct StopCommandOutputWire {"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/core/src/tools/hook_names.rs#L53-L56 "/// Returns the hook identity historically used for shell-like tools."
