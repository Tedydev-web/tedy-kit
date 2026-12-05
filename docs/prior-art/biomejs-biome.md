---
name: biomejs/biome
pinned: https://github.com/biomejs/biome/tree/0ccda5661afb3199e7066a77fa08dab9b3fbb6ad
license: MIT
studied: 2026-12-05
channel: github
domains: guardrails, governance, testing
use-when: you design lint/gate suppression records or calibration dismissals that require specific rule IDs, non-placeholder reasons, and unused-suppression anti-rot checks
---

# biomejs/biome

Studied on 2026-12-05 at `0ccda566` (dual `MIT OR Apache-2.0`) to examine how modern Rust linters prevent suppression rot when AI agents touch code. Biome's suppression parser enforces `<category>: <non-empty reason>` at lex time, explicitly rejects `<explanation>` placeholder text copied by lazy agents, and tracks `did_suppress_signal: bool` per suppression span so stale suppressions emit `suppressions/unused` once the underlying violation is fixed.

## Evidence
- https://github.com/biomejs/biome/blob/0ccda5661afb3199e7066a77fa08dab9b3fbb6ad/crates/biome_suppression/src/lib.rs#L483-L487 "message: SuppressionDiagnosticKind::MissingReason,"
- https://github.com/biomejs/biome/blob/0ccda5661afb3199e7066a77fa08dab9b3fbb6ad/crates/biome_analyze/src/lib.rs#L642-L648 "A suppression shouldn't have an <explanation> placeholder."
- https://github.com/biomejs/biome/blob/0ccda5661afb3199e7066a77fa08dab9b3fbb6ad/crates/biome_analyze/src/lib.rs#L306-L310 "Suppression comment has no effect."

## Issues and changelog
- https://github.com/biomejs/biome/issues/6621 "Two suppression comments are completely unrelated to the two lint violations"
  - Broke: merging adjacent suppression ranges allowed one rule's ignore directive to mask an unrelated violation on a nearby line.

## Lessons
- Require rule-specific IDs, reject placeholder explanation strings, and flag unused suppressions/exemptions whenever the underlying leak or violation count drops: touches `plugin/lib/kit-audit.mjs:1`; indexed in ADR 0074; zero runtime overhead.
