---
name: ast-grep/ast-grep
pinned: https://github.com/ast-grep/ast-grep/tree/6af5cdc473fa838039a23a4b43819eaa9a610074
license: MIT
studied: 2026-12-05
channel: github
domains: security, backend, testing
use-when: you write structural AST lint/hazard rules (`inside`, `has`, `not`, `stopBy`) to eliminate regex false positives without adding native Node N-API dependencies
---

# ast-grep/ast-grep

Studied on 2026-12-05 at `6af5cdc4` to upgrade `domain-check.mjs` beyond single-line diff regexes. `ast-grep` evaluates YAML rules in strict `atomic -> composite -> relational` order with O(1) `BitSet` node-kind pruning and Copy-on-Write `MetaVarEnv` isolation inside `not` probes, while defaulting relational `stopBy` to `Neighbor` (immediate parent/child only!) unless `stopBy: end` or a bounding AST rule (`function_declaration`) is specified.

## Evidence
- https://github.com/ast-grep/ast-grep/blob/6af5cdc473fa838039a23a4b43819eaa9a610074/crates/config/src/rule/mod.rs#L396-L400 "relational_rule should always come at last"
- https://github.com/ast-grep/ast-grep/blob/6af5cdc473fa838039a23a4b43819eaa9a610074/crates/config/src/rule/stop_by.rs#L18-L23 "Neighbor,"

## Issues and changelog
- https://github.com/ast-grep/ast-grep/issues/2429 "undefined symbol: le16toh"
  - Broke: `@ast-grep/napi` native Node prebuilds failed to load on Linux arm64 containers due to libc symbol mismatches, whereas invoking a standalone `ast-grep` CLI binary (never `sg`, which collides with `/usr/bin/sg`) keeps Node packages 100% portable.

## Lessons
- Ship declarative AST rules in git-tracked YAML (`plugin/shared/ast-rules/`) with explicit `stopBy` boundaries and invoke `ast-grep` as an optional standalone CLI binary (never `@ast-grep/napi` or `sg`), backed by lexical/scope-aware JS/TS checks when absent: touches `plugin/lib/domain-check.mjs:64` and `plugin/shared/ast-rules/domain-hazards.yml:1`; indexed in ADR 0074; zero npm dependencies.
