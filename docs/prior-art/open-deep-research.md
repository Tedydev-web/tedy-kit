---
name: langchain-ai/open_deep_research
pinned: https://github.com/langchain-ai/open_deep_research/tree/1b7d2e80db9faa586165c60e09096dbbfd483a64
license: MIT
studied: 2026-12-05
channel: github
domains: research, agent-skills, cost
use-when: you orchestrate parallel read-only research subagents with isolated context briefs and bounded iteration budgets
---

# langchain-ai/open_deep_research

Studied on 2026-12-05 at `1b7d2e80` while designing parallel scout orchestration in `plugin/skills/advisor/SKILL.md` and `plugin/skills/advisor/references/research-and-distill.md`. `open_deep_research` hands each delegated researcher an isolated brief (`override`) and enforces hard iteration counters, while its issue tracker documents the token waste of standalone `think_tool` calls and URL corruption when LLMs retype long links.

## Evidence
- https://github.com/langchain-ai/open_deep_research/blob/1b7d2e80db9faa586165c60e09096dbbfd483a64/src/open_deep_research/deep_researcher.py#L168-L172 "SystemMessage(content=supervisor_system_prompt),"

## Issues and changelog
- https://github.com/langchain-ai/open_deep_research/issues/170 "think_tool"
  - Broke: invoking a separate `think_tool` round-trip after every search doubled context growth on models that already support native reasoning.
- https://github.com/langchain-ai/open_deep_research/issues/186 "URL"
  - Broke: asking the synthesis model to retype raw URLs across passes corrupted query parameters and hashes; solved in `plugin/lib/prior-art-sweep.mjs` via deterministic `[S1..Sn]` integer IDs (`candidates.json`).

## Lessons
- Isolate parallel read-only scouts on disjoint primary briefs with `[S1..Sn]` integer citation IDs, and reject standalone `think_tool` round-trips: touches `plugin/skills/advisor/SKILL.md:36` and `plugin/skills/advisor/references/research-and-distill.md:26`; gap closed in ADR 0069 and indexed in ADR 0072; saves ~50% subagent context cost.
