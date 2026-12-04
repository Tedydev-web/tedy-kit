---
name: aaif-goose/goose
pinned: https://github.com/aaif-goose/goose/tree/52b3d71647a196cfc6148759ae94505f42720f76
license: Apache-2.0
studied: 2026-12-04
channel: github
domains: guardrails, security, infra
use-when: you design hash-bound tool permission grants with optional TTL leases for non-production targets and read-only tool auto-approval
---

# aaif-goose/goose

Studied on 2026-12-04 at `52b3d716`. Block's open-source coding agent under AAIF. Its permission engine separates read-only annotated calls (auto-allowed per agent) from stateful actions backed by `ToolPermissionStore`, where each grant records a context hash and an optional expiry timestamp.

## Evidence
- https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_store.rs#L15 "context_hash: String, // Hash of the tool's arguments/context to differentiate similar calls"
- https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_store.rs#L19 "expiry: Option<i64>, // Optional expiry timestamp"
- https://github.com/aaif-goose/goose/blob/52b3d71647a196cfc6148759ae94505f42720f76/crates/goose/src/permission/permission_inspector.rs#L58 "if anns.read_only_hint == Some(true) {"

## Issues and changelog
- https://github.com/aaif-goose/goose/pull/14007 "failed on every `main` run since yesterday"
  - Broke: `cargo deny` flagged transitive crypto advisories in CI. Closed upstream by bumping `curve25519-dalek` and `pin-project-lite`.

## Lessons
- Bind each approval record to a cryptographic hash of the action's arguments and referenced inputs, with an optional time-bounded lease on non-production environments and automatic read-only pass-through: touches `plugin/lib/action-grant.mjs:1` and `plugin/gates/infra-gate.mjs:1`; gap closed in ADR 0067; low cost.
