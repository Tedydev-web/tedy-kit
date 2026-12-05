---
name: Aider-AI/aider
pinned: https://github.com/Aider-AI/aider/tree/5dc9490bb35f9729ef2c95d00a19ccd30c26339c
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, testing, cost
use-when: you pack cross-file symbol signatures (upstream feeders and downstream callers) around a diff within a strict token budget
---

# Aider-AI/aider

Studied on 2026-12-05 at `5dc9490b` (`aider/repomap.py`) to solve reviewer blind spots on upstream feeder functions and downstream callers (`Q41`). Aider weights `referencer -> definer` edges by identifier specificity and `sqrt(num_refs)` damping and binary-searches rendered signature prefixes to land within 15% of `max_map_tokens`; however, its closed issues show global whole-repo PageRank drowns out distance-1 direct imports on large monorepos (`#2405`) and crashes on isolated doc files (`#1536`).

## Evidence
- https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/repomap.py#L510-L514 "num_refs = math.sqrt(num_refs)"
- https://github.com/Aider-AI/aider/blob/5dc9490bb35f9729ef2c95d00a19ccd30c26339c/aider/repomap.py#L676-L690 "pct_err = abs(num_tokens - max_map_tokens) / max_map_tokens"

## Issues and changelog
- https://github.com/Aider-AI/aider/issues/2405 "nothing within a graph distance of even 1 (e.g. direct imports) is present"
  - Broke: global PageRank over an 800k-LoC monorepo filled the 5,000-token map with ubiquitous repo-wide utility hubs while omitting every direct import and caller of the file under edit.

## Lessons
- Build a bounded **local 2-hop ego-graph** (distance-1 upstream feeders/imports + distance-1 downstream callers) around changed symbols rather than global monorepo PageRank, and slice rendered signatures to fit a fixed token budget: touches `plugin/lib/domain-context.mjs:83`; indexed in ADR 0074; low cost.
