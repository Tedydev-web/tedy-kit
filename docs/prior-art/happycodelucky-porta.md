---
name: happycodelucky/porta
pinned: https://github.com/happycodelucky/porta/tree/08f3ba44d858ac88cb4a52c8d687ce11c58fb807
license: MIT
studied: 2026-12-11
channel: github
domains: infra, testing
use-when: reconciling persisted local port registries with live OS listener and worktree truth and tracking missing worktrees
---

# happycodelucky/porta

Porta manages local project and worktree port assignments with a file-locked JSON registry and tracks worktrees that disappear from disk (`missing_since`) so orphaned port reservations can be pruned safely.

## Evidence
- https://github.com/happycodelucky/porta/blob/08f3ba44d858ac88cb4a52c8d687ce11c58fb807/src/registry/store.rs#L35-L45 "let lock = FileLock::acquire("
- https://github.com/happycodelucky/porta/blob/08f3ba44d858ac88cb4a52c8d687ce11c58fb807/src/service.rs#L93-L107 "pub missing_since: Option<OffsetDateTime>,"

## Lessons
- Reconcile persisted registry entries against live worktree existence on disk (`orphan` state) so removed worktrees never hold port slots forever: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.
