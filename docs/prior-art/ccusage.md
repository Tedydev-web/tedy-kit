---
name: ryoppippi/ccusage
pinned: https://github.com/ryoppippi/ccusage/tree/07b7be85dc6c752f3f4cb7317410e7ac6ae4b01b
license: MIT
studied: 2026-12-05
channel: github
domains: cost, ai-models, platform
use-when: you aggregate local coding-agent JSONL transcripts by model, cache-hit rate, and time window without running a background telemetry daemon
---

# ryoppippi/ccusage

Studied on 2026-12-05 at `07b7be85` while adding per-model token, cache-hit, and error telemetry to `plugin/lib/kit-digest.mjs` and `plugin/lib/studio.mjs`. `ccusage` reads local session JSONL files directly on demand, pre-filtering files by modification window (`mtime` / `--since`) before line-by-line JSON parsing.

## Evidence
- https://github.com/ryoppippi/ccusage/blob/07b7be85dc6c752f3f4cb7317410e7ac6ae4b01b/docs/blog/rust-refactor.md#L22-L26 "| Linux x64 (32 vCPU)  | **0.39×** |    0.49× |   **0.37×** |"

## Lessons
- Aggregate per-model token spend, prompt-cache hit ratio, and tool/planner error counts directly from `mtime`-filtered Claude Code and Antigravity JSONL transcripts on demand: touches `plugin/lib/kit-digest.mjs:78` and `plugin/lib/studio.mjs:31`; gap closed in ADR 0072; zero background daemon cost.
