---
name: rvdbreemen/adr-kit
pinned: https://github.com/rvdbreemen/adr-kit/tree/9d5eab729f56669d6cf12a17604e71eba5c62b68
license: MIT
studied: 2026-12-05
channel: github
domains: governance, agent-skills, evals
use-when: you build a deterministic ADR lineage and surface-overlap graph, separate governing ADRs from superseded or partially-amended ones at query time, or validate ADR retrieval with deterministic include/exclude probes
---

# rvdbreemen/adr-kit

Studied on 2026-12-05 at `9d5eab72` while designing `plugin/lib/kit-graph.mjs`, `docs/kit-graph.json`, and `plugin/tests/kit-graph.test.mjs` for `tedy-kit`. `adr-kit` projects Markdown ADRs into a committed JSON graph (`build_graph_document`), classifies ADR authority into `governing`, `advisory`, and `historical` (`Superseded`, `Deprecated`, `Amended`), checks reciprocal `supersedes`/`superseded-by` links across the ADR corpus, and validates selective retrieval accuracy against committed `expect.include` / `expect.exclude` probe fixtures (`adr_retrieval_health.py`).

## Evidence
- https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_query.py#L48-L50 "Raised when strict index retrieval cannot use the generated graph."
- https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_catalog.py#L481-L488 "A Superseded record stops governing, and authority is joined from"
- https://github.com/rvdbreemen/adr-kit/blob/9d5eab729f56669d6cf12a17604e71eba5c62b68/bin/adr_retrieval_health.py#L90-L106 "include and exclude overlap"

## Issues and changelog
- https://github.com/rvdbreemen/adr-kit/issues/120 "replaces the **entire** Status line, and any transition recorded only there is lost"
  - Broke: lifecycle repair commands overwrote the entire `Status:` line when adding reciprocal `Superseded by` links, erasing earlier acceptance dates and partial transition context (`#118`, `#119`, `#120`). Solved in `tedy-kit` by appending reciprocal `Amended by` / `Extended by` / `Superseded in part by` links onto each older ADR's `Status:` line while preserving every historical date and clause note, enforced mechanically by `checkAdrSymmetry` in `plugin/lib/kit-graph.mjs`.

## Lessons
- Separate `governing`, `partially-amended`, and `superseded`/`archived` ADRs in a committed graph (`docs/kit-graph.json`) and enforce reciprocal two-way `Status:` links whenever a newer ADR modifies an older one: touches `plugin/lib/kit-graph.mjs:173` and `plugin/lib/kit-ctl.mjs:175`; gap closed in ADR 0070; zero runtime session cost.
- Lock ADR and surface-overlap retrieval quality with deterministic `include`/`exclude` historical-trap probes in `npm test`: touches `plugin/tests/kit-graph.test.mjs:1`; gap closed in ADR 0070; low cost.
