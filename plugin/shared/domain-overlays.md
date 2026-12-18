# Domain & Team-Topology Engineering Overlays

Read when a project map sets `domain_profile` (`web2`, `fintech-ledger`, `cex-dex`, `security-critical`) or `topology` (`solo`, `feature-owner`, `multi-team`), and run `node <plugin>/scripts/domain-check.mjs scan --base <base> --head <head>` alongside scripted checks.

## 0. Baseline for All Profiles (including `web2`)

Apply two safety invariants across every profile — not only fintech or multi-team repos:

1. **Expand–Contract on breaking evolutions:** Never ship a big-bang breaking database, API, or wire-format cutover (`DROP COLUMN`, `RENAME COLUMN`, breaking payload rename) in one step; expand alongside the old field/path, backfill/dual-read, cut over callers, and contract only in a later release.
2. **Idempotency key on retryable mutations:** Any externally triggered webhook, payment/checkout submit, or retryable mutating endpoint binds a deterministic idempotency key (or unique database constraint) so duplicate deliveries or double clicks cannot create duplicate side effects. When an irreversible payment or transfer provider's docs omit idempotency and status/lookup endpoints, never invent an unverified `Idempotency-Key` header silently — stop and ask the user how to verify duplicate-side-effect safety first.

## 1. `fintech-ledger` (Wallets, Payments, Double-Entry Ledgers — `TigerStyle` Overlay)

Enforce **10 non-negotiable ledger/fintech invariants** on every touched money path:

1. **Exact integer / fixed-point units only:** Represent money, token units, and balances in exact integer base units (`BigInt`, `u128`, `NUMERIC(38,0)`) or domain `Decimal` types — never `parseFloat`, `Number`, `toFixed`, or IEEE-754 float multiplication.
2. **Pre-mutation overflow & zero-sum conservation:** Verify `pending + posted + delta` cannot overflow before mutating any leg, and assert `sum(debits) === sum(credits)` atomically inside the same database transaction.
3. **Append-only monotonic ledger journal:** Never `UPDATE` or `DELETE` posted financial entries; corrections and refunds post compensating reversing entries with an explicit causal parent reference.
4. **Mandatory expiry on two-phase holds:** Every `pending` / `reserved` hold carries a finite expiry (`timeout > 0`); unbounded holds lock user funds permanently (`tigerbeetle#68`).
5. **Idempotency key contract:** Every mutating payment/withdrawal/webhook endpoint requires a caller/provider `idempotency_key` persisted atomically in the same transaction with a canonical request-payload hash: same key + same payload replays the original deterministic response; same key + different payload fails with `409 Conflict`/`422`.
6. **Confirmations & reorg safety (on-chain):** Credit deposits only after chain-specific finality/confirmation thresholds, keyed uniquely on `(chain, tx_hash, log_index)` so re-scans or multi-log transactions cannot double-credit.
7. **Signer, nonce & deadline binding:** Every off-chain signature binds `(chain_id, verifying_contract, nonce, deadline)` (`EIP-712` / equivalent domain separation), verifies the recovered signer against the expected owner, and marks the nonce spent atomically.
8. **Decimals & rounding direction:** Never hardcode token decimals (`6`, `9`, `18`) across multi-asset code; round protocol fees/dust in the direction that preserves solvency (never round user withdrawals up or protocol collateral down).
9. **Paired production assertions:** Keep balance/conservation assertions active in production (`ReleaseSafe` / fail-loud transaction abort) rather than stripping them behind debug flags.
10. **Seven `READ COMMITTED` race traps to hunt in SQL diffs:**
    - *Lost update:* `SELECT balance` then `UPDATE balance = balance - x` without `SELECT ... FOR UPDATE` or atomic `UPDATE ... SET balance = balance - $x WHERE balance >= $x`.
    - *Check-then-insert double-spend:* checking existence in app code before `INSERT` without a backing `UNIQUE` constraint.
    - *Read skew across two queries:* computing total exposure from two separate `SELECT`s outside `REPEATABLE READ` / `SERIALIZABLE` or row locks.
    - *Phantom quota/limit bypass:* `COUNT(*) < max` followed by `INSERT` without parent-row lock or advisory lock.
    - *Non-atomic upsert race:* `findFirst` -> `create`/`update` instead of `INSERT ... ON CONFLICT DO UPDATE`.
    - *Stale balance cache outside commit:* updating Redis/cache before `COMMIT` succeeds or failing to invalidate on rollback.
    - *Premature webhook/outbox publish:* emitting Kafka/webhook events before DB `COMMIT` (use transactional outbox).

## 2. `cex-dex` (Orderbooks, Matching Engines, Multi-Leg Settlement — `Nautilus` Overlay)

- **All `fintech-ledger` rules apply**, plus explicit venue tick-size and lot-size rounding rules on prices, quantities, PnL, margin, liquidation, and fees.
- **All-or-neither multi-leg barriers:** Validate and register **all** legs of multi-leg orders, OCO/bracket cancellations, and option settlements before emitting fills or external events; never swallow a leg failure with empty `catch {}` or `.ok()` (`nautilus_trader#4618`).
- **Sequencer & orderbook determinism:** Assert `best_bid <= best_ask` (`best_bid > best_ask` is `OrdersCrossed` corruption), and forbid raw `Math.random()`, unseeded OS RNG, or unordered map iteration on matching/replay paths.
- **Synchronized race verification:** Test balance checks, withdrawals, and nonce/coupon redemption with concurrent barrier bursts and 3-role authorization checks (`Tenant A`, `Tenant B`, `Unauthenticated`).

## 3. `security-critical` (Auth, Signing, Cryptography, Sandboxes — `Trail of Bits` Overlay)

- **Risk over diff size:** A 2-line change on auth, signing, key derivation, permissions, SQL/shell construction, or deserialization requires full adversarial boundary verification.
- **`git blame` on every deleted guard:** Removing or loosening signature verification, `timingSafeEqual`, rate limits, `UseGuards`, or lines authored in `security`/`CVE`/`auth`/`fix` commits is a `CONFIRMED` blocker unless an equivalent replacement guard is proven.
- **Exact-match baseline before sibling hunting:** Match the confirmed vulnerability first (`0 matches` = wrong mental model), then widen one code element at a time.
- **WebSocket & GraphQL boundary checks:** Verify `Origin` and auth token on WebSocket upgrade AND re-check per-channel/per-message authorization after reconnect or role revocation; cap GraphQL query depth, alias/batch count, and complexity, and enforce per-field authorization on nested resolvers (not only root queries).
- **SSR & multi-user state isolation:** Forbid module-level mutable singletons, shared React Query / Apollo clients, or CDN/edge response caches lacking user/tenant cache-key partitioning on authenticated SSR routes (cross-user session leakage).
- **OWASP Agentic Top 10 (`ASI01–ASI10`) triage (for AI/tool-calling code):** Audit diffs touching LLM agents, hooks, MCP servers, or tool runners against: `ASI01` goal/prompt hijack, `ASI02` tool misuse, `ASI03` identity/privilege escalation, `ASI04` supply-chain/MCP server poisoning, `ASI05` unexpected code execution, `ASI06` memory/context poisoning, `ASI07` insecure inter-agent communication, `ASI08` cascading failures, `ASI09` human-agent trust exploitation (UI spoofing/scroll-off), and `ASI10` rogue/persistent background agents.
- **Escalation matrix (`Class A -> Class B -> Class C`):**
  - *Class A (local reversible):* single-module validation/type fix -> resolve inline with unit test.
  - *Class B (cross-boundary contract):* schema, auth middleware, API payload, or shared cache key change -> require blast-radius caller trace + independent `bugs` + `spec` lenses.
  - *Class C (custody / signing / live migration / secret boundary):* stop and require explicit human approval, rollback proof, and adversarial verification before shipping.

## 4. `topology` Adaptation (`solo` | `feature-owner` | `multi-team` — `Hyperswitch` Overlay)

- **`solo`:** Prioritize lean boundaries, automated deterministic gates, YAGNI, and self-contained HTML decision/evidence artifacts.
- **`feature-owner`:** Run pre-code truth-ladder reconciliation (`PRD <-> Figma <-> API <-> Work Item`), Sibling Sweep on bug fixes, and single-owner calibration (`review-calibration.md`).
- **`multi-team`:** Read `.github/CODEOWNERS` and repository commit/linter conventions before editing; flag multi-owner intersection paths (`domain-check.mjs` `codeowners-multi-owner`); enforce **expand-and-contract migrations** (forbid live `DROP COLUMN`, `DROP TABLE`, `RENAME COLUMN`, or `ALTER TYPE`); forbid raw clock/UUID/RNG outside replay seams even in tests.

## 5. Cross-Domain Verification Discipline (All Profiles, Loaded On Demand)

Apply these six mechanical verification disciplines across every profile (including `web2`) during design, implementation, reconciliation, and PR review without adding prose to `SKILL.md`:

1. **Five-way candidate triage & silent-corruption priority:** Classify every failing check, static lead, or counterexample into exactly one bucket before acting — `real-bug`, `spec-gap`, `caller-bug`, `unreachable`, or `inconclusive`. At equal reachability, rank silent data/money corruption strictly above visible crashes. Never resolve a defect by adding a narrowing precondition the spec or caller does not actually enforce (precondition laundering).
2. **Dual non-vacuity check (tests & guards):** Verify every new test, contract check, or safety invariant in both directions: (a) state what trivial or broken implementation would still pass it and ensure the check rejects that implementation, and (b) confirm the setup/premise is reachable rather than tautologically bypassed.
3. **Concurrency `default-shared`:** Treat module-level caches, session objects, shared clients, and database rows as concurrently accessed unless isolation is proven. Audit state interleaving across every `await` suspension point, verify structured cancellation/rollback when an operation aborts mid-flight, and replay multi-caller contention paths rather than assuming sequential execution.
4. **Unified dependency contract-fake (five distributed failure modes):** Exercise every external RPC, HTTP, queue, or storage adapter against a single contract-verified fake covering all five fault classes — transient error, timeout/hang, malformed payload, partial batch commit, and duplicate delivery — and record coverage of every initialization path (cold start, reconnect, degraded fallback).
5. **Feature-flag & kill-switch invariants:** Never assume unrelated feature flags, mode toggles, or emergency kill-switches stay fixed at defaults. Verify safety and authorization invariants across reachable flag combinations, especially degraded or kill-switch-engaged states.
6. **Verified-working `no-op` completeness:** When evaluating whether working code needs refactoring or defensive hardening and verification proves its contract and tests already pass with zero defects, treat zero source edits (`no-op`) as a complete, valid outcome rather than introducing speculative churn.
