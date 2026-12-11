---
name: amiable-dev/berth
pinned: https://github.com/amiable-dev/berth/tree/811c04ae36f6771ff79e489f744fd6f26c3e7120
license: MIT
studied: 2026-12-11
channel: github
domains: infra, guardrails, testing
use-when: coordinating local dev-server ports across concurrent AI agent sessions and git worktrees with TTL leases, stale lock recovery, and SessionStart hooks
---

# amiable-dev/berth

Berth is a zero-daemon local port lease coordinator built for concurrent AI coding agents and worktrees. It maintains an advisory ledger protected by a TOCTOU-free `O_EXCL` lockfile with PID-start-time reuse checks, classifies expired-but-alive leases as `overstay`, and injects a strictly budgeted `SessionStart` summary of active ports.

## Evidence
- https://github.com/amiable-dev/berth/blob/811c04ae36f6771ff79e489f744fd6f26c3e7120/src/ledger.ts#L103-L106 "A lock is stale only when its holder is provably gone: pid dead, or pid reused"
- https://github.com/amiable-dev/berth/blob/811c04ae36f6771ff79e489f744fd6f26c3e7120/src/ledger.ts#L121-L125 "Break a stale lock without a TOCTOU: rename it to a unique name first."
- https://github.com/amiable-dev/berth/blob/811c04ae36f6771ff79e489f744fd6f26c3e7120/src/commands/hooks.ts#L27-L29 "export const HOOK_BUDGET_MS = 180;"
- https://github.com/amiable-dev/berth/blob/811c04ae36f6771ff79e489f744fd6f26c3e7120/docs/adr/ADR-010-overstay-state.md#L47-L50 "a dynamic lease past its"

## Lessons
- Combine `O_EXCL` lock acquisition with atomic `renameSync` stale-lock tombstoning and PID-start-time comparison so concurrent agent sessions never race on lease files or misclassify recycled PIDs: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.
- Distinguish live leases past TTL (`overstay`) from healthy active leases and keep `SessionStart` runtime awareness strictly read-only, zero-spawn, and silent when idle: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.
