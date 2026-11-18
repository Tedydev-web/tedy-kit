---
name: morganlinton/BeautifulRust
pinned: https://github.com/morganlinton/BeautifulRust/tree/b9718436d77ee7bcf17cdcb6aa27628feb95d97a
license: MIT
studied: 2026-11-18
channel: github
domains: agent-skills, evals
use-when: you distil several style sources into one skill, or ship a lint config that must provably enforce the skill's checkable rules
verdict: PARTIAL
stars: 2045 (created 2026-10-23)
---

# morganlinton/BeautifulRust

Not archived. Implemented: five source digests in `references/`, a blind with/without benchmark across two agents, and a CI job that proves every shipped lint fires. Partial: the "stated side where sources disagree" is one header sentence; no per-conflict note naming which guide wins was found (rg for disagree/conflict/guide names in SKILL.md and references). CI proves the lints fire on the repo's own check crate; it does not enforce them on user code (users copy the files).

## Evidence
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/skills/rust-best-practices/SKILL.md#L15-L16 "Where they disagree, this file says which to follow and why."
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/skills/rust-best-practices/SKILL.md#L27-L29 "Application code is not library code."
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/scripts/check-lints.sh#L2-L5 "every // expect: lint in the check"
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/scripts/check-lints.sh#L55-L56 "lints table drifted: lints/lints.toml is not byte-identical in the check crate Cargo.toml"
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/.github/workflows/check.yml#L25-L26 "Prove every lint in lints/lints.toml fires"
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/benchmarks/cross-agent-2026-10/harness/blind.py#L12-L18 "random.Random(case_dir.name).shuffle(cfgs)"
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/benchmarks/cross-agent-2026-10/README.md#L21 "**72/85 (85%)** | **80/85 (94%)** | **53/85 (62%)** | **76/85 (89%)**"
- https://github.com/morganlinton/BeautifulRust/blob/b9718436d77ee7bcf17cdcb6aa27628feb95d97a/benchmarks/cross-agent-2026-10/README.md#L34-L39 "The Bevy reference was partly to blame"

## Issues and changelog
- none read (the benchmark README's "One regression" section, read above, is the failure-and-fix record: a reference example matched the task and pushed Claude to 7/10 with the skill against 10/10 without; the reference was reworded)

## Lessons
- Prove each shipped lint rule fires on a marked fixture line, that nothing unmarked fires, and that the shipped config is byte-identical to the tested copy: touches plugin/lib/draft-lint.mjs:23 (COMMENT_RULES; rg found no test that loops over every rule) and the KB entry Q00/ouroboros (index line 153, "a check that never fires on a real run is a bug"); gap; cost low.
- Grade with/without arms blind: copy each run without the skill folders, shuffle arm order per case, keep the key in a separate file: touches docs/adr/0011-kit-development-standard-canon.md:29 (pressure runner archived; plugin/evals now holds only results/, probes/, pressure/results) and KB note llm-judge-needs-swapped-order-binary-holdout (index line 356); gap; cost medium.
- A worked example in a reference can cause the regression it should prevent when it resembles the task, so measure the skill with and without before trusting an example: touches plugin/shared/style/pr-comment.md (examples not audited in this study) and KB note match-instruction-form-to-failure-type (index line 258); gap; cost low.
