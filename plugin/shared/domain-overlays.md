# Domain & Team-Topology Engineering Overlays

Read when a project map sets `domain_profile` (`fintech-ledger`, `cex-dex`, `security-critical`) or `topology` (`solo`, `feature-owner`, `multi-team`), and run `node <plugin>/scripts/domain-check.mjs --base <base> --head <head>` alongside scripted checks.

## 1. `fintech-ledger` (Wallets, Payments, Double-Entry Ledgers — `TigerStyle` Overlay)

- **Exact integer / fixed-point units only:** Represent money, token units, and balances in exact integer base units (`BigInt`, `u128`, `NUMERIC(38,0)`) or domain `Decimal` types — never `parseFloat`, `Number`, `toFixed`, or IEEE-754 float multiplication.
- **Pre-mutation overflow & zero-sum conservation:** Verify `pending + posted + delta` cannot overflow before mutating any leg, and assert `sum(debits) === sum(credits)` atomically inside the same database transaction.
- **Mandatory expiry on two-phase holds:** Every `pending` / `reserved` hold carries a finite expiry (`timeout > 0`); unbounded holds lock user funds permanently (`tigerbeetle#68`).
- **Idempotency & paired assertions:** Persist caller/provider idempotency keys atomically with state mutations, and keep safety assertions active in production (`ReleaseSafe` / fail-loud transaction abort).

## 2. `cex-dex` (Orderbooks, Matching Engines, Multi-Leg Settlement — `Nautilus` Overlay)

- **All `fintech-ledger` rules apply**, plus explicit venue tick-size and lot-size rounding rules on prices, quantities, PnL, margin, liquidation, and fees.
- **All-or-neither multi-leg barriers:** Validate and register **all** legs of multi-leg orders, OCO/bracket cancellations, and option settlements before emitting fills or external events; never swallow a leg failure with empty `catch {}` or `.ok()` (`nautilus_trader#4618`).
- **Sequencer & orderbook determinism:** Assert `best_bid <= best_ask` (`best_bid > best_ask` is `OrdersCrossed` corruption), and forbid raw `Math.random()`, unseeded OS RNG, or unordered map iteration on matching/replay paths.
- **Synchronized race verification:** Test balance checks, withdrawals, and nonce/coupon redemption with concurrent barrier bursts and 3-role authorization checks (`Tenant A`, `Tenant B`, `Unauthenticated`).

## 3. `security-critical` (Auth, Signing, Cryptography, Sandboxes — `Trail of Bits` Overlay)

- **Risk over diff size:** A 2-line change on auth, signing, key derivation, permissions, SQL/shell construction, or deserialization requires full adversarial boundary verification.
- **`git blame` on every deleted guard:** Removing or loosening signature verification, `timingSafeEqual`, rate limits, `UseGuards`, or lines authored in `security`/`CVE`/`auth`/`fix` commits is a `CONFIRMED` blocker unless an equivalent replacement guard is proven.
- **Exact-match baseline before sibling hunting:** Match the confirmed vulnerability first (`0 matches` = wrong mental model), then widen one code element at a time.

## 4. `topology` Adaptation (`solo` | `feature-owner` | `multi-team` — `Hyperswitch` Overlay)

- **`solo`:** Prioritize lean boundaries, automated deterministic gates, YAGNI, and self-contained HTML decision/evidence artifacts.
- **`feature-owner`:** Run pre-code truth-ladder reconciliation (`PRD <-> Figma <-> API <-> Work Item`), Sibling Sweep on bug fixes, and single-owner calibration (`review-calibration.md`).
- **`multi-team`:** Read `.github/CODEOWNERS` and repository commit/linter conventions before editing; flag multi-owner intersection paths (`domain-check.mjs` `codeowners-multi-owner`); enforce **expand-and-contract migrations** (forbid live `DROP COLUMN`, `DROP TABLE`, `RENAME COLUMN`, or `ALTER TYPE`); forbid raw clock/UUID/RNG outside replay seams even in tests.
