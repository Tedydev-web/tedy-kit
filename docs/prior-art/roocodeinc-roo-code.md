---
name: RooCodeInc/Roo-Code
pinned: https://github.com/RooCodeInc/Roo-Code/tree/b867ec9145750d0ae1ff7f02d35406e9bf2a0b16
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, platform, guardrails
use-when: you evaluate mode-scoped file write regexes, subtask delegation invariants, or post-compaction workflow and file-signature preservation
---

# RooCodeInc/Roo-Code

Studied on 2026-12-05 at `b867ec91` to compare mode-based IDE orchestration (`architect`, `code`, `debug`, `orchestrator`), subtask boomerang handoffs, and non-destructive context condensation against `tedy-kit` inline role skills. Roo restricts `architect` edits to `\.md$` via `FileRestrictionError`, disposes parent tasks in memory during child delegation, and preserves active `<command>` directives across condensation, while its closed issues expose severe state bloat and stateful shell-integration freezes.

## Evidence
- https://github.com/RooCodeInc/Roo-Code/blob/b867ec9145750d0ae1ff7f02d35406e9bf2a0b16/packages/types/src/mode.ts#L177 "Markdown files only"
- https://github.com/RooCodeInc/Roo-Code/blob/b867ec9145750d0ae1ff7f02d35406e9bf2a0b16/src/core/condense/index.ts#L460-L461 "Tag ALL existing messages with condenseParent so they are filtered out"

## Issues and changelog
- https://github.com/RooCodeInc/Roo-Code/issues/5601 "large extension state detected (1.4MB+)"
  - Broke: keeping unpruned `taskHistory` arrays in global extension state and broadcasting snapshots to the webview crashed long sessions.

## Lessons
- Keep user-facing roles inline rather than stacking multi-mode subtask trees, preserve active role identity across compaction, and never rely on stateful shell prompt escape sequences: touches `plugin/lib/antigravity-hook.mjs:420` and `plugin/shared/root-cause-debug.md:5`; indexed in ADR 0074; zero runtime overhead.
