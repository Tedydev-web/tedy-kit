---
name: nautechsystems/nautilus_trader
pinned: https://github.com/nautechsystems/nautilus_trader/tree/b3cfb5b7fca74937732dd393b5ae716ea74d5188
license: LGPL-3.0
studied: 2026-12-05
channel: github
domains: backend, security, testing
use-when: you design or review CEX/DEX orderbooks, multi-leg settlement flows, fixed-precision financial arithmetic, or deterministic simulation harnesses
---

# nautechsystems/nautilus_trader

Studied on 2026-12-05 at `b3cfb5b7` (engineering principles studied; zero LGPL code copied) while authoring the CEX/DEX & Trading overlay in `plugin/skills/advisor/references/domain-and-topology-overlays.md`. `nautilus_trader` mandates exact domain `Decimal` types for prices/quantities/fees, deterministic clock/RNG/map iteration on matching paths, and all-or-neither validation across multi-leg settlement batches.

## Evidence
- https://github.com/nautechsystems/nautilus_trader/blob/b3cfb5b7fca74937732dd393b5ae716ea74d5188/AGENTS.md#L28-L29 "- Preserve exact arithmetic for prices, quantities, money, fees, and other discrete values. Use the"

## Issues and changelog
- https://github.com/nautechsystems/nautilus_trader/pull/4618 "All-or-neither registration and a single dispatch barrier"
  - Broke: swallowing a leg validation error with `.ok()` during multi-leg option settlement emitted partial fills on one leg while dropping the paired leg; fixed by enforcing an all-or-neither pre-registration barrier.

## Lessons
- Enforce exact fixed-precision `Decimal` / integer base-unit types, deterministic orderbook invariants (`best_bid <= best_ask`), and all-or-neither multi-leg barriers in CEX/DEX code: touches `plugin/skills/advisor/references/domain-and-topology-overlays.md:15`; gap closed in ADR 0069 and indexed in ADR 0072; zero runtime overhead.
