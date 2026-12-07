# Playbook 3 — Domain Specialization & Team-Topology Overlays

Generic "Senior Web2" patterns cause catastrophic defects in financial, cryptographic, exchange, security, and multi-team environments. Always load the single-owner engineering invariant baseline at `<plugin>/shared/domain-overlays.md` first (covering the 10 fintech/ledger/Web3 invariants, 7 PostgreSQL `READ COMMITTED` race traps, WebSocket/GraphQL/SSR isolation, OWASP Agentic Top 10 `ASI01–ASI10`, `Class A -> B -> C` escalation, and `domain-check.mjs scan`), then apply the advisory and greenfield design extensions below.

## 1. Fintech, Wallets & Double-Entry Ledgers (`TigerStyle` Overlay)

Distilled from `tigerbeetle/tigerbeetle` (`TIGER_STYLE.md`, `state_machine.zig`, `vopr.zig`):

- **Explicit upper bounds on everything:** Every loop, batch, retry, queue, and pagination query carries a hard compile-time or schema-validated upper bound (`MAX_BATCH`, `page_size <= N`). Unbounded `SELECT` or in-memory queue growth is a blocker.
- **Conservation & non-overflow arithmetic before commit:** Represent money, token units, and balances in exact integer base units (`BigInt` / `u128` / `NUMERIC(38,0)`) — never IEEE-754 `number`/`float`. Assert that `pending + posted + delta` cannot overflow *before* mutating any leg, and enforce double-entry zero-sum conservation (`sum(debits) === sum(credits)`) inside the same atomic transaction.
- **Mandatory expiry on two-phase holds:** Never allow a `pending` / `reserved` hold with `timeout = 0` (infinite) unless explicitly modeled as an admin-revocable escrow; stranded holds lock user funds permanently (`tigerbeetle#68`).
- **Paired positive + negative assertions:** Assert invariants at two independent boundaries (e.g., before writing to storage/wire and on read-back/state transition), checking both expected valid space and forbidden negative space. Keep safety assertions enabled in production (`ReleaseSafe` / runtime invariant checks; crash/abort corrupt transactions rather than limping forward with silent state corruption).
- **Idempotency & deterministic replay:** Every external mutation, withdrawal, signing request, or webhook handler requires a unique caller/provider idempotency key persisted atomically with the state change.

## 2. CEX / DEX, Orderbooks & Multi-Leg Trading (`Nautilus` + `ViperClaw` Overlay)

Distilled from `nautechsystems/nautilus_trader` (`AGENTS.md`, `dst.md`, `orderbook/analysis.rs`, `#4618`) and race-testing harnesses:

- **Exact price/quantity/fee types:** Use dedicated fixed-precision domain types or `Decimal` with explicit venue tick-size and lot-size rounding rules; forbid implicit float conversions in PnL, margin, liquidation, and fee paths.
- **All-or-neither multi-leg barriers:** Multi-leg orders,oco/bracket cancellations, and settlement batches validate and register **all** legs before emitting fills or external side effects — never swallow a leg failure with `.ok()` / `catch {}` (`nautilus_trader#4618`).
- **Orderbook & sequencer determinism:** Enforce `best_bid <= best_ask` integrity checks (`best_bid == best_ask` is locked market; `best_bid > best_ask` is `OrdersCrossed` corruption). On deterministic matching/simulation paths, forbid raw OS RNG (`getrandom`/`Math.random`), unordered hash-map iteration (`IndexMap` or sorted keys), and unbiased async `select!` polling.
- **Last-byte concurrency & TOCTOU race verification:** Test balance checks, withdrawals, coupon/nonce redemption, and margin calls with synchronized barrier bursts (N concurrent requests releasing their final byte simultaneously) plus 3-role authorization diffs (`Tenant A`, `Tenant B`, `Unauthenticated`).

## 3. Security-Critical Systems & Audits (`Trail of Bits` Overlay)

Distilled from `trailofbits/skills` (`differential-review`, `variant-analysis`, `#225`, `#227`):

- **Classify by RISK, never diff size:** A 2-line change touching auth, signing, key derivation, deserialization, SQL/shell construction, permissions, or upgrade proxies gets full adversarial modeling.
- **`git blame` on every deleted check:** Deleting or loosening validation, rate limits, signature checks, or lines authored in commits mentioning `security`, `CVE`, `fix`, or `auth` is `HIGH` risk until a replacement boundary is proven.
- **Deterministic Collector vs Labeled Judgment:** Security/supply-chain/config audits run deterministic stdlib scripts (`set -o pipefail` mandatory!) to emit structured JSON facts first; model commentary is explicitly separated as judgment.
- **Exact-match baseline before variant hunting:** When sweeping for sibling bugs (`Variant Analysis`), write a pattern that matches *only* the confirmed bug first (`0 matches` = misunderstood bug), then generalize one AST/code element at a time and stop as soon as false-positive noise exceeds 50%.
- **Differential execution grading:** Prove security tests and fuzz/property harnesses by verifying they **fail** on the vulnerable target and **pass** on the patched target, grading the written artifact rather than transcript claims.

## 4. Team Topology & Multi-Team Governance (`Hyperswitch` Overlay)

Adapt workflow, review depth, and blast-radius controls to how humans organize around the repo:

| Topology | Primary Bottleneck | Required Engineering & Harness Adaptation |
|---|---|---|
| **Solo Architect / Creator** | Human review attention & long-term context drift | Lean `AGENTS.md` (<80 lines), living domain specs (`docs/specs/`), automated deterministic gates (`PreToolUse` + CI), aggressive YAGNI, self-contained HTML canvases for fast visual architecture sign-off. |
| **Feature Owner in 1 Team** | Spec/design/backend contract drift (`PRD <-> Figma <-> API`) | Mandatory pre-code truth-ladder reconciliation (`/tedy:reconcile`), Sibling Sweep on bug fixes, work-item-linked draft PRs, single-owner calibration ledger (`review-calibration.md`). |
| **Multi-Team / Shared Platform** | Cross-team breaking changes, schema lockups, local norms | Read `.github/CODEOWNERS`, `AI_POLICY.md`, linter rules, and commit conventions **before** proposing edits (never force personal commit formatting where a repo forbids it). Flag **dual-owner intersection paths** (`migrations/`, auth, shared proto/DTOs, core router). Enforce **expand-and-contract migrations** (ban `DROP COLUMN`, `RENAME`, unguarded `SET NOT NULL`, or `ALTER TYPE` in live migrations) and compiler/linter bans on raw `now()`/`uuidv4()` even inside tests so unsafe idioms never spread by copy-paste. |
