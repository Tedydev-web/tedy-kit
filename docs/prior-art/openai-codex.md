---
name: openai/codex
pinned: https://github.com/openai/codex/tree/828fa3c2d43427c29213560df861468ae7a10081
license: Apache-2.0
studied: 2026-12-26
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
- Honor Codex `0.179.0` strict hook wire envelopes (`SessionStart(compact)` queued after compaction, `#[serde(deny_unknown_fields)]` on `PostToolUse` and matcher-less `Stop` `{ decision: "block", reason }`, canonical shell `tool_name: "Bash"`, `Process exited with code N` headers, `ContextualUserFragment` filtering, and synchronous `request_user_input` vs ack-only `request_user_input_async`): touches `plugin/lib/codex-transcripts.mjs:1`, `plugin/lib/session-search.mjs:1`; built in ADR 0107, and the hooks taken out again in ADR 0128, because no session ever ran them (`v0.91.0` holds the code).

## Follow-up on 2026-12-18 (`rust-v0.179.0`, `def35dcf`)
- Verified `openai/codex` `rust-v0.179.0` (`def35dcf`, Apache-2.0) hook wire contracts and session rollout format for full Codex lifecycle and transcript parity:
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/core/src/session/mod.rs#L5706 "state.queue_pending_session_start_source(codex_hooks::SessionStartSource::Compact);"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/hooks/src/schema.rs#L145-L155 "pub(crate) struct PostToolUseCommandOutputWire {"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/hooks/src/schema.rs#L486-L492 "pub(crate) struct StopCommandOutputWire {"
  - https://github.com/openai/codex/blob/def35dcf1e9d26e96d542cbe87d9db15d088cb6b/codex-rs/core/src/tools/hook_names.rs#L53-L56 "/// Returns the hook identity historically used for shell-like tools."

## Follow-up on 2026-12-26 (`rust-v0.180.0`, `cc8ab2ea`)
- Read again to learn why none of the kit's hooks had run in 17 sessions, and what the model is told about a skill:
  - https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/hooks/src/engine/discovery.rs#L1003 "HookTrustStatus::Managed | HookTrustStatus::Trusted"
  - https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/hooks/src/engine/discovery.rs#L1141 "None => HookTrustStatus::Untrusted,"
  - https://github.com/openai/codex/blob/cc8ab2ea5654c15673ca3095fee461c88429a0c3/codex-rs/features/src/lib.rs#L2563 "id: Feature::OmitSkillDescriptions,"
- https://github.com/openai/codex/issues/67374 "the agent skipped a relevant skill and printed large files until the output was clipped"
  - Broke: since 0.176.0 the first prompt lists a skill by its name and place only, so a skill whose name does not say what it is for is passed over. Not changed: the documentation calls it intended, and `omit_skill_descriptions = false` brings the descriptions back.
- Lesson: a hook counts only after an approval, which an app that starts Codex through its app server never asks for, and a skill needs its trigger in `AGENTS.md`: touches `plugin/lib/codex-build.mjs`; gap closed in ADR 0128 by taking the hooks out and writing a line for each skill; no cost at run time.
