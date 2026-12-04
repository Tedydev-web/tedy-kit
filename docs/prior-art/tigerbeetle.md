---
name: tigerbeetle/tigerbeetle
pinned: https://github.com/tigerbeetle/tigerbeetle/tree/739a42df12756d2f188b43a9b3b87f57bbe86b69
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: backend, blockchain, testing, security
use-when: you architect financial ledgers, wallets, CEX settlement, or high-integrity state machines requiring explicit upper bounds, integer overflow guards, paired positive/negative assertions, and deterministic simulation testing
---

# tigerbeetle/tigerbeetle

Studied on 2026-12-05 at `739a42df` while designing `plugin/skills/advisor/references/domain-and-topology-overlays.md` for financial, wallet, and exchange systems. TigerBeetle enforces `TIGER_STYLE` mechanical invariants across its double-entry accounting engine: explicit static upper bounds on every loop, queue, and batch; fixed-point `u128` pending-plus-posted balance overflow checks; paired positive and negative assertions Kept active in production (`ReleaseSafe`); and seed-reproducible deterministic simulation testing (`VOPR`) over injected storage, network, and clock faults.

## Evidence
- https://github.com/tigerbeetle/tigerbeetle/blob/739a42df12756d2f188b43a9b3b87f57bbe86b69/docs/TIGER_STYLE.md#L96-L100 "all loops and all queues must have a fixed upper bound"
- https://github.com/tigerbeetle/tigerbeetle/blob/739a42df12756d2f188b43a9b3b87f57bbe86b69/docs/TIGER_STYLE.md#L105-L115 "The only correct way to handle corrupt code is to crash."

## Issues and changelog
- https://github.com/tigerbeetle/tigerbeetle/issues/68 "timeout"
  - Broke: unbounded or optional zero-timeout two-phase pending transfers risked locking reserved liquidity indefinitely when a coordinator crashed mid-flight. Closed upstream; distilled into the `/tedy:advisor` Fintech/Ledger & CEX Domain Overlay (`domain-and-topology-overlays.md`) requiring explicit expiry/timeout bounds on every two-phase reservation, exact integer/Decimal arithmetic (zero IEEE-754 float money), and injected clock/RNG seams.

## Lessons
- Require explicit capacity/timeout upper bounds, integer/fixed-point conservation invariants, paired positive+negative assertions, and deterministic clock/RNG seams whenever `/tedy:advisor` designs financial ledgers, wallets, or CEX matching/settlement services: touches `plugin/skills/advisor/references/domain-and-topology-overlays.md:5`; gap closed in ADR 0069; zero idle cost.
