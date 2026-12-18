---
name: paperclipai/paperclip
pinned: https://github.com/paperclipai/paperclip/tree/73bae625b5c65116f24880cd2dc34026d1f9e7a7
license: MIT
studied: 2026-12-18
channel: github
domains: platform, governance, security
use-when: you reconcile interrupted agent executions or guard cross-thread and cross-provider task delegation boundaries
---

# paperclipai/paperclip

Studied on 2026-12-06 at `73bae625`. Multi-agent control plane server separating resource waits and turn-budget continuations from interrupted executions whose side-effect outcomes (`actionOutcomes`) were not yet settled (`legacyExecutionNeedsReconciliation`).

## Evidence
- https://github.com/paperclipai/paperclip/blob/73bae625b5c65116f24880cd2dc34026d1f9e7a7/server/src/services/legacy-execution-recovery.ts#L62 "export function legacyExecutionNeedsReconciliation("

## Issues and changelog
- Treating every interrupted or delegated run as safe to replay risks duplicating unsettled external writes unless side-effect boundaries and child-agent isolation modes are gated explicitly.

## Lessons
- Gate cross-thread and cross-provider delegation tools (`delegate_task`, `create_threads`, `t3_thread_launch`, `t3_thread_handoff`) in `host-write-gate.mjs` while keeping role skills inline (`ADR 0023`) instead of running a persistent control-plane server: touches `plugin/gates/host-write-gate.mjs:1`; gap closed in ADR 0076; zero daemon overhead.

## Follow-up on 2026-12-18 (`v2026.1214.0`, `e0649ffc`)

- https://github.com/paperclipai/paperclip/issues/5534 "sets `errorCode: claude_auth_required` on runs whose **agent output** legitimately contains"
  - Caught a regex classifier mislabeling successful runs as auth failures whenever agent prose contained `"Unauthorized"`. Applied the same principle in `plugin/lib/verified-eval.mjs` (`isAgyTransient404` now inspects parsed per-envelope JSON error rows instead of substring-matching assistant prose, ADR 0106).
