---
name: block/goose
pinned: https://github.com/block/goose/tree/fa09753f35bfbfc42686c79b2f7e59268ceb9e56
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, guardrails, cost
use-when: you build structured cross-session handoff artifacts, budget continuation context, or store durable memory in plain files without a background vector daemon
---

# block/goose

Studied on 2026-12-05 at `fa09753f` while designing `plugin/lib/handoff.mjs` (`tedy handoff`). `goose` bounds cross-session continuation memos to a strict token ceiling, omits stale verbose tool outputs in favor of concise state summaries and artifact pointers, and stores memory in plain files rather than an observer daemon.

## Evidence
- https://github.com/block/goose/blob/fa09753f35bfbfc42686c79b2f7e59268ceb9e56/crates/goose/src/acp/handoff.rs#L33-L38 "pub(crate) fn memo_token_budget(context_limit: usize, current_prompt_tokens: usize) -> usize {"

## Lessons
- Replace ad-hoc prose session handoffs with a mechanically validated 5-section Markdown artifact (`Settled Decisions`, `Tried and Failed`, `Live Git and PR State`, `First Safe Step`, `Artifact Pointers`) checked for secret redaction: touches `plugin/lib/handoff.mjs:1`; gap closed in ADR 0071; zero runtime daemon cost.
