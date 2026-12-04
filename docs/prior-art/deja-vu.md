---
name: vshulcz/deja-vu
pinned: https://github.com/vshulcz/deja-vu/tree/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0
license: MIT
studied: 2026-12-04
channel: github
domains: platform, guardrails, agent-skills
use-when: you parse Antigravity transcripts, resolve subagent identity from brain/.system_generated/subagents, or normalize CLI and Desktop IDE tool payloads
---

# vshulcz/deja-vu

Studied on 2026-12-04 at `cdc1c9a9`. A Go cross-harness session indexer and hook engine covering Claude Code, Antigravity CLI, Antigravity Desktop IDE and Codex. Its Antigravity parser (`internal/sources/antigravity.go`) and hook payload normalizer (`internal/hookengine/normalize.go`) document three undocumented runtime behaviors verified live on `agy 1.5.23`: O(1) subagent descriptor files under `.system_generated/subagents/<id>.json`, double-JSON-encoded argument strings in compact `transcript.jsonl`, and Desktop IDE legacy tool names and `file://` URIs.

## Evidence
- https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L157 "matches, err := filepath.Glob(filepath.Join(root,"
- https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L1473-L1480 "antigravityArg reads one call argument. On disk each value is JSON"
- https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/sources/antigravity.go#L606-L611 "field, ok := raw.(string)"
- https://github.com/vshulcz/deja-vu/blob/cdc1c9a921d0dc697e24a9c35f20bc5ad6c811d0/internal/hookengine/normalize.go#L252-L258 "TargetFile         string"

## Issues and changelog
- Commit `25a5f52f` (`fix(sources): hydrate truncated Antigravity fields from transcript_full.jsonl`): compact `transcript.jsonl` truncates large tool outputs and double-encodes `tool_calls[].args` strings, requiring `transcript_full.jsonl` hydration when present and JSON string unwrapping when reading compact `transcript.jsonl` directly.

## Lessons
- Read `<brain>/<parentId>/.system_generated/subagents/<subId>.json` (`subagentDescriptor.typeName`) first for O(1) subagent role resolution before consulting `<state>/agy-subagents/` or bounded parent transcript tails: touches `plugin/lib/antigravity-hook.mjs:100`; gap closed in ADR 0066; low cost.
- Unwrap double-JSON-encoded string arguments when falling back to compact `transcript.jsonl` and recognize IDE tool-result step types (`RUN_COMMAND`, `VIEW_FILE`, `CODE_ACTION`, `LIST_DIRECTORY`, `COMMAND_STATUS`): touches `plugin/lib/hook-io.mjs:154`; gap closed in ADR 0066; low cost.
- Normalize Desktop IDE tool names (`view_file`, `read_many_files`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`) and `file://` URIs inside `antigravity-hook.mjs` while keeping `hooks.json` `PreToolUse` `matcher: ""`: touches `plugin/lib/antigravity-hook.mjs:176`; gap closed in ADR 0066; low cost.
