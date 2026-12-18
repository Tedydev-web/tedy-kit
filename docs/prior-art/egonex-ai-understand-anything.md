---
name: Egonex-AI/Understand-Anything
pinned: https://github.com/Egonex-AI/Understand-Anything/tree/516b0e604e01bb5c36d19b772bbbc59be7e9217c
license: MIT
studied: 2026-12-18
channel: github
domains: governance, frontend, cost
use-when: you compare LLM-built codebase knowledge graphs and React Flow dashboards against deterministic static-AST self-contained HTML graphs
---

# Egonex-AI/Understand-Anything

Re-verified on 2026-12-18 at `516b0e60` (`v2.10.6`). Multi-agent LLM codebase knowledge-graph builder (`understand-anything-plugin/packages/core/`) paired with a React Flow dashboard and `GraphIndex` snapshot indexer (`graph-index.ts`).

## Evidence
- https://github.com/Egonex-AI/Understand-Anything/blob/516b0e604e01bb5c36d19b772bbbc59be7e9217c/understand-anything-plugin/packages/core/src/graph-index.ts#L4-L5 "/** Indexes one immutable graph snapshot; replace the index when publishing a new graph. */"

## Issues and changelog
- Building whole-repo graphs through multi-phase LLM prompts incurs heavy token spend, nondeterministic edge drift across runs, and requires a Vite/Node background server instead of opening directly over `file://`.

## Lessons
- Immutable snapshot replacement (`GraphIndex`) is the clean pattern when regenerating architecture graphs (`kit-ctl.mjs graph-write` rebuilds `docs/kit-graph.json` deterministically from AST/manifest state): overlap with `plugin/lib/kit-graph.mjs`; no change needed.
- Not taken: multi-agent LLM graph synthesis and Vite/React Flow daemon dashboards; `plugin/lib/kit-graph.mjs` + `plugin/lib/kit-graph-html.mjs` generate deterministic, zero-token, `file://`-portable architecture graphs with iterative CSR Tarjan cycle checks (`ADR 0070`, `ADR 0076`).
