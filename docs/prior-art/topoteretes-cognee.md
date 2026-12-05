---
name: topoteretes/cognee
pinned: https://github.com/topoteretes/cognee/tree/351fc3274bd7697307e5caec3cd487fdcac62329
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, research, cost
use-when: you evaluate whether to adopt an embedded graph+vector memory daemon for coding agents instead of Git-tracked Markdown and SQLite FTS5
---

# topoteretes/cognee

Studied on 2026-12-05 at `351fc327` while evaluating knowledge-graph memory daemons against `plugin/lib/kb-search.mjs`. Because embedded graph engines (`Kuzu`/`Ladybug`) take process-exclusive file locks that crash multi-threaded workers, `cognee` wraps database calls inside spawned subprocesses (`KuzuSubprocessSession`) and coordinates multi-store (`Kuzu` + `LanceDB` + `SQLite`) writes with LLM entity extraction on ingest.

## Evidence
- https://github.com/topoteretes/cognee/blob/351fc3274bd7697307e5caec3cd487fdcac62329/cognee/infrastructure/databases/graph/kuzu/subprocess/proxy.py#L33-L40 "class KuzuSubprocessSession(SubprocessSession):"

## Issues and changelog
- https://github.com/topoteretes/cognee/issues/7040 "42.9% of non-cognify runs silent"
  - Broke: telemetry on the default `kuzu + lancedb + sqlite` stack showed `42.9%` of background runs never finishing while reporting `0` errors.
- https://github.com/topoteretes/cognee/issues/7013 "run_in_background=true"
  - Broke: ingesting a `~100`-byte document against an existing dataset held the dataset lock for over `75` minutes during sequential conflict checks and leaked the lock on client disconnect.

## Lessons
- Not taken: Embedded graph+vector memory daemon with LLM entity extraction on write: subprocess lock proxies, `42.9%` silent background hangs (`#7040`), and leaked dataset locks (`#7013`) fail stability requirements; `plugin/lib/kb-search.mjs` uses derived `node:sqlite` FTS5 over Git-tracked Markdown instead.
