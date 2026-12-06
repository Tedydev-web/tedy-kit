---
name: Egonex-AI/Understand-Anything
pinned: https://github.com/Egonex-AI/Understand-Anything/tree/b232f356446295e4eaa05b9b285e08ce5cd5e8a0
license: MIT
studied: 2026-12-06
channel: github
domains: governance, frontend, cost
use-when: you compare LLM-built codebase knowledge graphs and React Flow dashboards against deterministic static-AST self-contained HTML graphs
---

# Egonex-AI/Understand-Anything

Studied on 2026-12-06 at `b232f356`. Multi-agent LLM codebase knowledge-graph builder and Vite/React Flow dashboard (`packages/dashboard/`) paired with a `PostToolUse` auto-update hook.

## Evidence
- https://github.com/Egonex-AI/Understand-Anything/blob/b232f356446295e4eaa05b9b285e08ce5cd5e8a0/README.md#L1 "<h1 align="center">Understand Anything</h1>"

## Issues and changelog
- Building whole-repo graphs through multi-phase LLM prompts incurs heavy token spend, nondeterministic edge drift across runs, and requires a Vite/Node background server instead of opening directly over `file://`.

## Lessons
- Not taken: multi-agent LLM graph synthesis and Vite/React Flow daemon dashboards; `plugin/lib/kit-graph.mjs` + `plugin/lib/kit-graph-html.mjs` generate deterministic, zero-token, `file://`-portable architecture graphs with iterative CSR Tarjan cycle checks (`ADR 0070`, `ADR 0076`).
