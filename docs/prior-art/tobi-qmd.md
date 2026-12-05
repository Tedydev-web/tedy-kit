---
name: tobi/qmd
pinned: https://github.com/tobi/qmd/tree/8be0c42395c02ff73bce6d6c2e67d7905b0a771c
license: MIT
studied: 2026-12-05
channel: github
domains: research, agent-skills, cost
use-when: you index Markdown knowledge bases or decision records locally with SQLite FTS5 and BM25 instead of a background vector daemon, or support unaccented Vietnamese full-text queries
---

# tobi/qmd

Studied on 2026-12-05 at `8be0c423` while designing `plugin/lib/kb-search.mjs` (`tedy kb search|agenda|stats|rebuild`). `qmd` keeps Markdown files on disk as the sole source of truth and maintains a disposable local SQLite FTS5 index queried via `bm25()` with field weights, falling back cleanly when optional extensions are absent.

## Evidence
- https://github.com/tobi/qmd/blob/8be0c42395c02ff73bce6d6c2e67d7905b0a771c/src/store.ts#L1090-L1093 "CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5("

## Issues and changelog
- https://github.com/tobi/qmd/issues/1145 "strips a single diacritic"
  - Broke: indexing with default `tokenize='porter unicode61'` (`remove_diacritics 1`) strips single accents yet leaves Vietnamese stacked diacritics (`ế`, `ệ`, `ờ`, `ữ`) and `đ` unfolded, returning zero matches on unaccented queries. Solved in `plugin/lib/kb-search.mjs` by configuring `tokenize="porter unicode61 remove_diacritics 2"` on Node 24's built-in `node:sqlite` and folding `đ/Đ -> d/D` in indexed columns while keeping raw text in `UNINDEXED` columns.

## Lessons
- Keep Markdown files in Git as the authority and derive a local SQLite FTS5 `bm25()` index (`remove_diacritics 2` + `đ -> d` folding, `:memory:` fallback on read-only state): touches `plugin/lib/kb-search.mjs:1`; gap closed in ADR 0071; zero external dependencies and zero background daemons.
