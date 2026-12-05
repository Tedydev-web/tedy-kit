---
name: dubzzz/fast-check
pinned: https://github.com/dubzzz/fast-check/tree/177c3cdd563576653aab8bef8ef0e06c9b8afe74
license: MIT
studied: 2026-12-05
channel: github
domains: testing, security, guardrails
use-when: you fuzz shell/diff/comment parsers with seed-reproducible PRNG shrinking or verify stateful gate/grant invariants against a reference model
---

# dubzzz/fast-check

Studied on 2026-12-05 at `177c3cdd` to answer agenda `Q19` (how to audit `tedy-kit` parsers and gates beyond fixed hand-written examples). `fast-check` pairs seeded deterministic PRNG generation with lazy contextual counterexample shrinking (`RunnerIterator.handleResult`) and `Command<Model, Real>` model-based state-machine testing, shrinking 50-step failure traces down to minimal 2-3 step reproducers while preserving the final fault-triggering action.

## Evidence
- https://github.com/dubzzz/fast-check/blob/177c3cdd563576653aab8bef8ef0e06c9b8afe74/packages/fast-check/src/check/runner/RunnerIterator.ts#L53-L60 "this.nextValues = this.shrink(this.currentValue!);"
- https://github.com/dubzzz/fast-check/blob/177c3cdd563576653aab8bef8ef0e06c9b8afe74/packages/fast-check/src/arbitrary/_internals/CommandsArbitrary.ts#L119-L121 "The shrinker of commands have to keep the last item"

## Issues and changelog
- https://github.com/dubzzz/fast-check/issues/1503 "only produce counter examples that are not shrinked properly."
  - Broke: building recursive AST generators with `.chain()` halted upstream shrinking (`stoppedForOriginal = true`); grammar generators must compose independent structural parts so every axis shrinks cleanly.

## Lessons
- Audit shell, diff, and comment parsers with seed-reproducible grammar fuzzers, batched `bash` subshell differential oracles, and shrink-only leak ratchets: touches `plugin/lib/kit-audit.mjs:1`; indexed in ADR 0074; zero shipped runtime dependencies.
