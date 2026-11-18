---
name: Over9rowth/O9-RD-MAO-Governance
pinned: https://github.com/Over9rowth/O9-RD-MAO-Governance/tree/bd8839a7692227dd9fc21ab837fa436fa9515715
license: MIT
studied: 2026-11-18
channel: github
domains: governance, qa
use-when: labelling each governance rule by how it is actually enforced (tool, form check, human, infra) or adding a spec-AC check, hash-locked baseline or fake-assert scan to a gate
verdict: IMPLEMENTED
stars: 104 (created 2026-11-02)
---

# Over9rowth/O9-RD-MAO-Governance

One 1,755-line `gate_runner.py` plus a control matrix and two test files (~56 KB of tests). Screen row confirmed: `freeze` refuses a spec with no `AC-xxx` table rows, hashes the spec plus `contracts/` into a baseline, `check` scans for stubs and vacuous asserts, `close-bug` refuses a closure for an unregistered defect, approvals are HMAC-signed into a hash-chained ledger anchored in `~/.o9-trust/`. The matrix itself admits the weak point: the signing secret is an env var the same-UID agent can read (G3-04 `infra-boundary`), so "signed" closure binds integrity, not a human.

## Evidence
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L616 "the spec must be non-empty and carry structured `AC-xxx` rows."
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L626 "contains no structured `AC-xxx` table rows."
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L1025 "if verify_spec_structure(spec_file) != 0:"
  - note: `cmd_freeze` (L1015-L1039) checks the spec, verifies the external anchor and ledger chain, and refuses a re-freeze without `--force` (L1037).
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L1606 "(TODO|FIXME|XXX|HACK)"
  - note: L1609-L1617 add vacuous-assert patterns: `assert True`, `assert 1`, `assertTrue(1 == 1)`, `assert x == x`.
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L1425 "detects functions whose entire body is `pass` or `...`."
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/gate_runner.py#L193 "secret = explicit_key or os.environ.get("O9_APPROVAL_SECRET")"
  - note: the signing key comes from an env var or flag, minimum 16 characters (L191-L200).
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/docs/CONTROL-MATRIX.md#L3 "Never claim a rule is "tool-enforced" if it relies on human review, external container infrastructure, or structural form validation."
  - note: L5-L8 define four classes: `tool-enforced`, `tool-validated`, `manual-verified`, `infra-boundary`.
- https://github.com/Over9rowth/O9-RD-MAO-Governance/blob/bd8839a7692227dd9fc21ab837fa436fa9515715/docs/CONTROL-MATRIX.md#L25 "Preventing a same-UID agent from reading `O9_APPROVAL_SECRET` requires CI secret custody, a separate OS user, or an external container."

## Issues and changelog
- none read (repo has no issues or PRs); the matrix keeps its own fix log, e.g. CONTROL-MATRIX.md L69: a `raise NotImplementedError` regex blocked `@abstractmethod` classes and was removed from the vacuous-assert scan.

## Lessons
- Label every rule with its real enforcement class and back each tool class with a test; the matrix names same-UID key custody as not enforceable locally: touches docs/adr/0011-kit-development-standard-canon.md:9 (9 of 15 "machine checks" weaker than claimed) and the ledger archived 2026-11-13 (ADR 0011 status line); gap since the archive; cost medium.
- Vacuous-assert scan (`assert x == x`, `assertTrue(True)`, pass-only bodies) as a cheap check behind "fail on an assertion": touches plugin/skills/dev/SKILL.md:34 (red test must fail on an assertion, expected values are literals) and :39 (break the change, see the test fail); overlap (kit proves red by mutation, which is stronger), regex scan is a low-cost extra; cost low.
- Refuse to freeze a spec with no structured AC rows: touches plugin/lib/task-lint.mjs:8-11 (work item lint requires an AC section per type) and plugin/skills/dev/SKILL.md:32 (reconcile uses the item's Checklist and AC); overlap; cost low.
- A signature the agent can compute is integrity, not human approval; human approval must come from a channel the agent cannot drive: touches docs/adr/0022-one-approval-per-publish-at-the-command-prompt.md (approval at the command prompt); overlap, confirms the kit's choice; cost low.
