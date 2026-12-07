# Flaky and property tests

## Test value bar & mutation check

A test earns its place only when it asserts observable contract behaviour (outputs, persisted state, HTTP status, emitted errors) rather than private implementation steps or mocks returning canned mock values.

- **1-condition mutation check:** Flip one load-bearing condition or boundary (`>` to `>=`, remove an ownership predicate, drop a rounding step) in the touched production code and confirm the test fails; a test that stays green under that mutation tests nothing.
- **Loopback digital twins over brittle stubs:** When testing retries, timeouts, redirects, TLS/headers, or SQL transactions, bind a real ephemeral loopback server (`127.0.0.1:0`) or temporary SQLite/local DB instead of mocking client internals.
- **Differential oracle & clock-tie coverage:** When optimizing or refactoring an algorithm (matching, fee math, diffing, query ranking), compare outputs against a small brute-force reference oracle across seeded inputs; for event-ordering suites, force at least `25%` identical-timestamp (`clock-tie`) pairs so tie-breaking determinism is proven rather than hidden by strictly increasing timestamps.
- **Formal verification selector (`fintech-ledger` / `cex-dex`):** For multi-step custody, escrow, or state-machine protocols where interleavings matter more than single examples, propose bounded stateful simulation (seeded random action sequences checking conservation invariants after every step) or model checking only where the repository already supports it.

## Property and round-trip tests (step 4)

When the diff touches money, decimals, encode/decode or idempotency (amount math, unit or decimal conversion, formatting and parsing of amounts, serializing and parsing a payload, a credit or webhook that must apply once), propose a property or round-trip test next to the example test of the red step: parse after format returns the input, a sum of parts equals the whole, applying the same credit twice equals applying it once.

- Only where `fast-check` or an equivalent (`jsverify`, `testcheck`, Hypothesis in Python) is already in `package.json` or the repository's lockfile. Check before proposing; never add the dependency, and never add it to `package.json`.
- The test follows the red-step rules: a new untracked file, expected properties taken from the spec, seen failing on an assertion.
- Run it with a fixed seed and a bounded number of runs, so the result is reproducible, and quote the seed with any counterexample in the report.
- Without such a library, the example test from the red step stays the proof; a hand-written loop over a few chosen values is fine when the spec lists them.

## Flaky tests (step 6)

A test that fails, then passes on unchanged code is flaky, not green. Report it with both outputs (the failing run and the passing one) in the dev report. Never count a run that needed a rerun as green.

- Look for the root cause first: shared state between tests, the clock, ordering, randomness without a seed, a real network or timer, a race. A cause found is fixed in the code or in the test, in a new commit, and the whole set runs again.
- No sleep, no retry loop, no skip, no raised timeout to make it pass.
- With no root cause found after that investigation, the test may be deleted. Write the reason (what was tried, both outputs, why it is not deterministic) in the commit message and in the dev report. A tracked team test is deleted only when the work item lets dev change team tests; otherwise stop and report it to the user with both runs.
- Weakening, skipping or deleting a deterministic failing test stays forbidden: a test that fails the same way every run is a real failure, so fix the code or stop and report why the test is wrong.
