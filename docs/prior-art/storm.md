---
name: stanford-oval/storm
pinned: https://github.com/stanford-oval/storm/tree/fb951af7744dab086e34962e9bc6fe878e145f83
license: MIT
studied: 2026-12-05
channel: github
domains: research, agent-skills, cost
use-when: you design multi-angle discovery queries, track uncited evidence leads, or assign deterministic integer citation IDs to raw URLs so models never retype links
---

# stanford-oval/storm

Studied on 2026-12-05 at `fb951af7` while designing `plugin/lib/prior-art-sweep.mjs` v2 and `plugin/skills/advisor/references/research-and-distill.md`. Stanford OVAL's STORM system seeds research outlines from related analogical topics rather than direct keyword synonyms alone, tracks uncited retrieved snippets for novelty, and maps every retrieved URL to a deterministic integer index (`info_hash_to_uuid_dict`) so synthesis models emit `[n]` references instead of retyping URLs from memory.

## Evidence
- https://github.com/stanford-oval/storm/blob/fb951af7744dab086e34962e9bc6fe878e145f83/knowledge_storm/storm_wiki/modules/persona_generator.py#L79-L83 "related_topics = self.find_related_topic(topic=topic).related_topics"
- https://github.com/stanford-oval/storm/blob/fb951af7744dab086e34962e9bc6fe878e145f83/knowledge_storm/dataclass.py#L701-L708 "info_citation_uuid = self.info_hash_to_uuid_dict.get"

## Issues and changelog
- https://github.com/stanford-oval/storm/issues/362 "Query is missing"
  - Broke: multi-turn persona-to-expert chat loops occasionally emitted empty search queries or burned excessive LLM/search API quota across simulated dialogue turns (`#14`, `#82`, `#141`, `#362`). Closed/mitigated upstream; solved in `tedy-kit` by rejecting simulated persona chat loops in favor of a deterministic 3-query triad (practitioner symptom, academic/systems term, analogical domain) and integer `S1..Sn` candidate tables in `prior-art-sweep.mjs`.

## Lessons
- Assign deterministic `[S1..Sn]` citation IDs to deduplicated candidate URLs in `candidates.json` during collection so synthesis never retypes or hallucinates URLs: touches `plugin/lib/prior-art-sweep.mjs:248`; gap closed in ADR 0069; low cost.
- Expand research topics across practitioner, academic, and analogical outsider vocabularies without running multi-turn persona dialogue loops: touches `plugin/skills/advisor/references/research-and-distill.md:9`; gap closed in ADR 0069; saves 15x-90x dialogue tokens.
