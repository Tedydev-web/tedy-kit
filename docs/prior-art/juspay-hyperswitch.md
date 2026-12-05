---
name: juspay/hyperswitch
pinned: https://github.com/juspay/hyperswitch/tree/ebe38bb12ec58ab2375b883f9b70baa0a409609d
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: backend, governance, security
use-when: you govern multi-team payment or platform repositories with deterministic replay seams, dual-owner CODEOWNERS paths, and zero-downtime schema migrations
---

# juspay/hyperswitch

Studied on 2026-12-05 at `ebe38bb1` while designing the Multi-Team Governance & Payment overlay in `plugin/skills/advisor/references/domain-and-topology-overlays.md`. `hyperswitch` bans raw clock, UUID, and entropy calls at the linter level—including inside tests and telemetry—so agents never copy non-replayable idioms onto payment request paths, and gates DDL migrations and dual-team `CODEOWNERS` intersections mechanically.

## Evidence
- https://github.com/juspay/hyperswitch/blob/ebe38bb12ec58ab2375b883f9b70baa0a409609d/.clippy.toml#L10-L12 "# a raw read in either place is the one the next person copies onto a request path."

## Lessons
- Ban raw clock/UUID/RNG calls outside explicit replay seams (including in tests), check `.github/CODEOWNERS` dual-owner intersections, and enforce expand-and-contract DDL migrations on multi-team repos: touches `plugin/skills/advisor/references/domain-and-topology-overlays.md:34`; gap closed in ADR 0069 and indexed in ADR 0072; low cost.
