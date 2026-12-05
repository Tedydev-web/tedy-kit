---
name: getzep/graphiti
pinned: https://github.com/getzep/graphiti/tree/736cc2a1bf96a375242c94d2642b5ecb1b1fe1e2
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, research, cost
use-when: you evaluate temporal knowledge-graph background workers or async ingestion queues for agent memory
---

# getzep/graphiti

Studied on 2026-12-05 at `736cc2a1` while comparing temporal knowledge-graph services against `plugin/lib/kit-graph.mjs` and `plugin/lib/kb-search.mjs`. `graphiti` runs an async queue worker that invokes multi-step LLM node/edge extraction and deduplication per episode.

## Evidence
- https://github.com/getzep/graphiti/blob/736cc2a1bf96a375242c94d2642b5ecb1b1fe1e2/server/graph_service/routers/ingest.py#L18-L25 "except asyncio.CancelledError:"

## Issues and changelog
- https://github.com/getzep/graphiti/issues/2243 "`AsyncWorker.worker` in `server/graph_service/routers/ingest.py:18-25` only catches `asyncio.CancelledError`"
  - Broke: `AsyncWorker.worker` caught only `asyncio.CancelledError`, so a single transient LLM rate-limit or timeout killed the background consumer permanently while `POST /messages` kept enqueueing items and returning HTTP `202`.
- https://github.com/getzep/graphiti/issues/1401 "build_communities"
  - Broke: LLM community summarization scaled with total graph nodes, making periodic graph rebuilds cost-prohibitive on large repositories.

## Lessons
- Not taken: Background async LLM graph-ingestion daemon: silent worker death behind HTTP `202` (`#2243`) and `O(nodes)` LLM rebuild cost (`#1401`) violate fail-loud and cost invariants; `plugin/lib/kit-graph.mjs` computes deterministic edges synchronously from Git/ESM/ADR sources in `<1s`.
