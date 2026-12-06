---
name: tirth8205/code-review-graph
pinned: https://github.com/tirth8205/code-review-graph/tree/bbdda4b9e4b4818a9f04d7ef96ac0e50da13f208
license: MIT
studied: 2026-12-06
channel: github
domains: backend, cost, research, testing
use-when: you resolve TypeScript paths and workspace package exports for diff blast-radius checks, split camelCase subwords for SQLite FTS5, or evaluate code-graph token claims
---

# tirth8205/code-review-graph

Studied on 2026-12-06 at `bbdda4b9`. Tree-sitter + SQLite MCP code-graph server whose committed evaluation CSVs prove whole-graph PR context (`get_review_context`) inflates tokens across 13/13 commits (up to `654x` `git diff`), while its lightweight `tsconfig.json` `paths`/`extends` resolver, workspace `package.json` `exports` (`dist/` -> `src/`) mapper, `base`-side deleted-symbol extraction, and camelCase FTS5 subword splitter solve real static-analysis blind spots cleanly.

## Evidence
- https://github.com/tirth8205/code-review-graph/blob/bbdda4b9e4b4818a9f04d7ef96ac0e50da13f208/evaluate/results/fastapi_token_efficiency_2026-05-25.csv#L2 "Fix typo for client_secret in OAuth2 form docstrings,1,6045,299,195653,0.0,0.0"

## Issues and changelog
- Closed issue `#314` reported degraded comprehension when agents trusted graph summaries instead of reading source, and issue `#1047` exposed float risk-score ties evicting untested symbols; `ProcessPoolExecutor` also deadlocked MCP stdio pipes on Windows (`#46`, `#136`).

## Lessons
- Resolve `tsconfig.json`/`jsconfig.json` `paths` + `extends`, workspace `package.json` `exports` (`dist/` -> `src/`), and `base`-blob deleted exports in `domain-context.mjs` without a persistent graph daemon: touches `plugin/lib/domain-context.mjs:45`; gap closed in ADR 0076; zero dependencies.
- Append deduplicated camelCase/PascalCase subwords into FTS5 index columns so `unicode61` matches `context` or `pack` inside `buildDiffContextPack`: touches `plugin/lib/kb-search.mjs:220` and `plugin/lib/session-search.mjs:1`; gap closed in ADR 0076; low cost.
- Not taken: persistent Python/Tree-sitter MCP daemon and `Edit|Write` hook (~1.4s startup per edit and `654x` diff token inflation in `fastapi_token_efficiency_2026-05-25.csv`).
