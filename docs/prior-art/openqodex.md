---
name: openqodex/openqodex
pinned: https://github.com/openqodex/openqodex/tree/5f034233b487db829b3c1d1feef5890430c894d5
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: guardrails, evals, security
use-when: you verify reviewer source quotes deterministically (`±2` line window), compare planted-bug vs real-PR recall, or prevent fail-open `incomplete` review receipts
---

# openqodex/openqodex

Studied on 2026-12-05 at `5f034233` to cross-check multi-stage local PR review pipelines against `tedy-kit` (`Q41`). `openqodex` measures the stark gap between planted-bug benchmarks (`98.0%` recall) and real-world `AACR-Bench` PRs (`5.2%` semantic recall, `77.2%` noise), enforces a deterministic single-pass `[line - 2, line + 2]` source-quote verifier (`brief-staged.ts`) before passing findings onward, and illustrates why `incomplete` review receipts must never abstain/fail-open (`#282`).

## Evidence
- https://github.com/openqodex/openqodex/blob/5f034233b487db829b3c1d1feef5890430c894d5/packages/core/src/brief-staged.ts#L647-L650 "q.e.line_number - 2"
- https://github.com/openqodex/openqodex/blob/5f034233b487db829b3c1d1feef5890430c894d5/packages/core/src/push-gate.ts#L90-L95 "the last review of this change was incomplete"

## Issues and changelog
- https://github.com/openqodex/openqodex/issues/282 "abstain"
  - Broke: returning `decision: "abstain"` when a reviewer subprocess failed with `receipt.kind === "incomplete"` allowed unreviewed pushes past `block_on_severity` gates.

## Lessons
- Verify reviewer source quotes mechanically within a `±2` line window (`verifyFindingQuotes`), never treat planted-bug scores as real-PR proof, and keep errored/`BLOCKED` reviewer lenses fail-visible (`ADR 0057`): touches `plugin/lib/domain-context.mjs:176`; indexed in ADR 0074; zero runtime dependencies.
