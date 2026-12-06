---
name: chhoumann/t3-pstack
pinned: https://github.com/chhoumann/t3-pstack/tree/9a3a7965f06fb7339b6d6dfad66ef7aa6c033d0a
license: MIT
studied: 2026-12-06
channel: github
domains: platform, guardrails, security
use-when: you guard T3 Code orchestration MCP tools across main and subagent sessions or resolve T3CODE_HOME provider directories
---

# chhoumann/t3-pstack

Studied on 2026-12-06 at `9a3a7965`. Multi-provider T3 Code harness adapter mapping T3's `T3CODE_HOME` (`${T3CODE_HOME:-~/.t3}/userdata`) provider layout and `mcp_t3-code_*` orchestration surfaces (`delegate_task`, `create_threads`, `t3_thread_launch`, `t3_thread_handoff`, `t3_mcp_server_update`).

## Evidence
- https://github.com/chhoumann/t3-pstack/blob/9a3a7965f06fb7339b6d6dfad66ef7aa6c033d0a/tools/install/homes.mjs#L31-L33 "export function t3SettingsPath(env, home) {"

## Issues and changelog
- Resolving `~/.t3` literally misses custom `T3CODE_HOME` installations, leaving provider skill roots and `config.json` paths unaudited and unprotected.

## Lessons
- Honor `T3CODE_HOME` in `profile-guard-gate.mjs` and gate T3 orchestration tools (`delegate_task`, `create_threads`, `t3_thread_launch`, `t3_thread_handoff`, `t3_mcp_server_update`) in `host-write-gate.mjs` with hard subagent `deny` and main-session `ask` on cross-provider, elevated `runtimeMode`, or one-way thread/MCP mutations: touches `plugin/gates/host-write-gate.mjs:1` and `plugin/gates/profile-guard-gate.mjs:1`; gap closed in ADR 0076; low cost.
