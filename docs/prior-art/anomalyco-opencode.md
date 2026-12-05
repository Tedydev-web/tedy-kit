---
name: anomalyco/opencode
pinned: https://github.com/anomalyco/opencode/tree/67e59247f17f44bf631a58db8896f6b590834169
license: MIT
studied: 2026-12-05
channel: github
domains: guardrails, platform, cost
use-when: you design layered permission lattices, fail-closed shell evaluation guards, or prompt-cache-safe background compaction
---

# anomalyco/opencode

Studied on 2026-12-05 at `67e59247` (`v2.4.5`) to evaluate permission algebra, shell static analysis, LSP diagnostic trade-offs, and cache-warm compaction. OpenCode v2 separates `override` rules from `fallback` saved approvals (never overriding `deny`), fails closed on unanalyzable `eval` commands when a shell deny rule exists, holds precomputed compaction summaries until the token ceiling so warm prompt caches are not invalidated early, and notably deferred always-on LSP edit injection (`// TODO`) after v1 memory/process overhead.

## Evidence
- https://github.com/anomalyco/opencode/blob/67e59247f17f44bf631a58db8896f6b590834169/packages/core/src/permission/policy.ts#L60-L61 "ask-settling layers (e.g. saved approvals), never overrides `deny` or `allow`"
- https://github.com/anomalyco/opencode/blob/67e59247f17f44bf631a58db8896f6b590834169/packages/core/src/shell/permissions.ts#L13 "A shell deny rule is configured and the command cannot be checked against it; rewrite it without eval or other dynamic execution."
- https://github.com/anomalyco/opencode/blob/67e59247f17f44bf631a58db8896f6b590834169/packages/core/src/session/compaction.ts#L348-L349 "The summary is held, not applied: swapping it in now would rewrite the prefix"

## Issues and changelog
- https://github.com/anomalyco/opencode/issues/33356 "all historical snapshots are retained forever"
  - Broke: persisting full message snapshots (`~440 KB` x `3.8` updates/msg) in SQLite bloated `opencode.db` past `13.6 GB` without reclaiming disk space.

## Lessons
- Fail closed on dynamic shell execution when deny rules apply while keeping common read idioms fast-pathed in one declarative registry, and avoid eager mid-cache compaction or per-edit LSP daemons: touches `plugin/lib/cli-registry.mjs:1` and `plugin/lib/shell-unreadable.mjs:62`; indexed in ADR 0074; low cost.
