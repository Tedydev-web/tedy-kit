---
name: mem0ai/mem0
pinned: https://github.com/mem0ai/mem0/tree/cae3d8cda89437863e047a311688d7f44cceef60
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, research, cost
use-when: you evaluate dual-store vector+SQLite memory extraction layers for cross-session agent memory
---

# mem0ai/mem0

Studied on 2026-12-05 at `cae3d8cd` while evaluating automatic vector memory stores for coding sessions. `mem0` embeds extracted facts into a vector store first (`_create_memory`) and records history in SQLite (`self.db.add_history`) without a two-phase transaction.

## Evidence
- https://github.com/mem0ai/mem0/blob/cae3d8cda89437863e047a311688d7f44cceef60/mem0/memory/main.py#L903-L906 "mem_id = self._create_memory(msg_content, {msg_content: msg_embeddings}, per_msg_meta)"

## Issues and changelog
- https://github.com/mem0ai/mem0/issues/7879 "OperationalError"
  - Broke: when SQLite raised `OperationalError` after `_create_memory` succeeded in Qdrant, client retries minted duplicate vector memories under new UUIDs (dual-store split-brain).
- https://github.com/mem0ai/mem0/issues/4956 "stale/contradictory facts"
  - Broke: ADD-only LLM fact extraction surfaced stale facts on time-sensitive attributes across later sessions.

## Lessons
- Not taken: Dual-store vector+SQLite auto-memory extraction: non-transactional split-brain writes (`#7879`) and stale-fact poisoning (`#4956`) degrade accuracy below plain files + deterministic search (`plugin/lib/kb-search.mjs` + `plugin/lib/prior-art-index.mjs` TTL `[STALE]` markers).
