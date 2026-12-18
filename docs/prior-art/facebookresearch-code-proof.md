---
name: facebookresearch/code-proof
pinned: https://github.com/facebookresearch/code-proof/tree/cfc4616452dbd273e2a14286441f40b89d174c9f
license: Apache-2.0 (with non-ML preamble; proofcert/compcert-port/ LGPL-2.1+)
studied: 2026-12-18
channel: github
domains: testing, guardrails, governance, agent-skills, release
use-when: you design pre-edit test or spec freeze hashes, anti-self-certification provenance, offline AST import invariants, verdict output defanging, or clean-archive release checks
---

# facebookresearch/code-proof

Studied on 2026-12-18 at `cfc46164` (`owner-implemented`, Meta FAIR). An agentic Claude/Agent-Skills plugin for finding bugs and proving code properties with Lean 4 across three epistemic lanes (`breeze`, `flight`, `cert`). Wholesale adoption is rejected for daily JS/TS Web2/fintech work (`cert` is C on Linux x86_64 only; `flight`'s TypeScript slice rejects `*`, `/`, `%`, `**`, bitwise ops, floats, recursion, async, and classes), and `LICENSE:1` prepends a non-ML-training/distill/eval clause ahead of Apache-2.0 (study patterns and implement from scratch into MIT; never copy code or prose). Six zero-dependency mechanical harness patterns generalize cleanly to `tedy-kit`.

## Evidence
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/LICENSE#L1 "Codebase is not intended for use to train, fine-tune, distill, evaluate, or otherwise develop ML models."
  - Non-standard preamble ahead of Apache-2.0; `skills/code-proof/proofcert/compcert-port/` is LGPL-2.1+. Clean-room pattern distillation only.
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/breeze/bin/breeze_check.py#L19 "The verdict is never read from text the agent's file could have shaped."
  - Pre-reads `BreezeAudit.lean` into memory before compiling untrusted code (`#L86-L89`), compiles the frozen region separately, and requires a pre-attempt SHA-256 freeze hash (`#L732-L746`).
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/breeze/bin/breeze_check.py#L780 "Lean's output holds whatever the agent's file printed: no line of it may"
  - Output-prefix defanging prevents child stdout from spoofing the harness's verdict line.
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/scripts/trust.py#L391 "The settled assumptions: reviewed (with the record), enforced or proved."
  - Mechanically excludes `agent-reviewed` from `SETTLED`; auto-demotes `reviewed` lacking `(reviewed_by, reviewed_on, review_evidence)` back to `unreviewed` (`#L103-L106`) and propagates any unsettled premise across transitive closure (`#L480-L494`).
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/semantics/tools/muta_assist_test.py#L128 "The deployed tool makes no language model call and no network call:"
  - Deterministic AST unit test forbids network/LLM imports (`socket`, `urllib`, `http`, `requests`, `openai`, `anthropic`) and pins `subprocess` call sites (`#L131-L166`).
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/scripts/commit-check.sh#L17 "exported with `git archive` (tracked files only: an empty directory, an untracked file or"
  - Verifies tracked-only exports free of `.git`, untracked files, or stale caches.
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/templates/project/check.sh#L8-L10 "Bash reads a script while it runs: a rewrite of this file mid-run (an edit, a re-scaffold,"
  - Snapshots the gate script before running so mid-run edits cannot corrupt execution; separates exit `0` (all passed), `1` (fail/pending), and `2` (`--allow-pending`).
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/references/findings-and-trust.md#L5 "Treat a counterexample found against a translation as a candidate rather than proof of a source defect."
  - Five-class candidate triage (`confirmed source finding`, `semantics/model error`, `tooling failure`, `impossible input / domain gap`, `unresolved candidate`) with untouched-source native replay.
- https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/semantics/Languages/TypeScript/README.md#L72 "`*`, `/`, `%`, `**`, bitwise operators are rejected. `-0` is not distinguished."
  - Confirms `flight`'s TypeScript slice is a narrow bootstrap example, not production JS/TS verification.

## Issues and changelog
- https://github.com/facebookresearch/code-proof/issues/4 "Is it part of the license? Would this mean this not actually Apache license per se?"
  - Broke: Non-ML preamble on `LICENSE:1` made GitHub classify the license as `Other` and raised Apache-2.0 compatibility ambiguity. Fixed: still open as of 2026-12-18; avoid copying code or prose verbatim.

## Lessons
- Freeze untracked red-step test files with a SHA-256 and assertion baseline before the first source edit: touches `plugin/lib/weakened-tests.mjs:86` and `plugin/shared/scripted-checks.md:19`; closes the open gap in `docs/prior-art/private/positions/test-proof.md`; low cost.
- Enforce offline/no-network invariants statically across `plugin/gates/`, `plugin/hooks/`, and `CLI_CAPABILITIES` (`networkWrite=false`) instead of metadata declarations alone: touches `plugin/lib/secret-redact.mjs`, `plugin/lib/hook-io.mjs:4`, and `plugin/lib/kit-governance-checks.mjs:370`; closes real coupling (`hook-io.mjs` currently imports `api-request.mjs` -> `node:dns`); low cost.
- Validate a `.git`-free `git archive HEAD` release export (Claude/AGY/Codex bundles + CLI smoke) inside `release.mjs` alongside its detached smoke worktree: touches `plugin/lib/release.mjs:194` and `plugin/lib/distribution-acceptance.mjs`; catches hidden `.git`/private-overlay dependencies in distributed packages; low cost.
- Keep `agent-reviewed` mechanically distinct from human `reviewed` (requiring reviewer, date, evidence), defang child stdout prefixes matching harness verdicts, and triage findings into confirmed/model-error/tooling-failure/domain-gap/unresolved: future candidates for `plugin/lib/review-precision.mjs` and `plugin/lib/handoff.mjs`; medium cost.

## Revisit trigger
Reconsider `code-proof` directly only for `breeze` concurrent (`sc`) modeling of an isolated CEX/ledger lock or state-machine kernel (`Q13`), or if upstream clarifies `LICENSE` (issue #4) and extends `Languages/TypeScript` beyond safe-integer `+/-` without recursion/async/objects.
