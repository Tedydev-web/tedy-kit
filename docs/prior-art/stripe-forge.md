---
name: stripe/forge
pinned: https://github.com/stripe/forge/tree/3b824ccd42a34640520da7c2a5f500a900e2809e
license: Apache-2.0
studied: 2026-11-26
channel: github
domains: evals, blockchain, backend
use-when: looking for a public task set where coding agents still fail, to measure a kit in a payments domain, or weighing an LLM judge against hidden tests
---

# stripe/forge

Stripe's eval harness for coding agents on Stripe integration work. It runs Claude Code, Codex or OpenCode in Docker; a role-playing model holds private requirements and reveals them over up to ten turns; a judge model marks each criterion of the case. Arms can differ by a setup step such as installing a plugin. 11 stars on 2026-11-26, "in early development".

Counted at the pinned commit in `release/datasets/stripe-integration-public-evals/cases`: 69 cases, all `multi_turn`, all with `setup: []`; 617 MUST, 96 SHOULD and 1 OPTIONAL criteria; 0 cases with a deterministic `checks:` block.

## Evidence
- https://github.com/stripe/forge/blob/3b824ccd42a34640520da7c2a5f500a900e2809e/README.md#L22 "Forge complements test-based evaluation; it does not replace it. It does not"
  - note: the sentence goes on at L23, "execute the agent's code after the session, so a judgment can be wrong in ways a passing test would not be."
- https://github.com/stripe/forge/blob/3b824ccd42a34640520da7c2a5f500a900e2809e/docs/reference.md#L22 "| Treatment | Setup applied after case setup, such as installing a plugin. A baseline has no additional setup. |"
- https://github.com/stripe/forge/blob/3b824ccd42a34640520da7c2a5f500a900e2809e/docs/reference.md#L81 "Ava and the judge each default to `provider: openai`"
  - note: L85 to L91 allow `provider: anthropic` for both, and L127 to L131 an Anthropic-compatible service through a base URL and token.

## Lessons
- The set grades integration decisions (which API, money semantics, warnings about unsafe designs), not code that runs. Every score is a model's verdict on a transcript, so it cannot serve as a hidden-test outcome eval; ADR 0032 keeps LLM judges out of gates.
- It is the one public set found so far that names where agents fail in a payments domain, and it compares a baseline with a plugin arm on matched cases. As a report with a judge from another vendor and a second judge on the saved runs, it could show whether a kit changes domain decisions at all. Not taken yet; the maintainer decides (agenda Q13).
- The pass rates quoted for this set elsewhere are not in the repository at this commit.
