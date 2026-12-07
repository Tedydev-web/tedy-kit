# Living specification: Dual-host prompt caching, context engineering, and memory hygiene

This page states the architectural invariants governing prompt/KV caching, context ingestion caps, compaction recovery, and memory hygiene across Claude Code (`Claude 5.5` / `Fable 5.2`) and Google Antigravity (`Gemini 4 Neon` / `Carbon` / `Hydrogen`). Historical rationale and empirical telemetry live in [ADR 0077](../adr/0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md) and [ADR 0079](../adr/0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md).

## Core invariant: append-only ingestion-gate caching

1. **Never mutate a warm prompt prefix.** History pruning, observation masking, mid-session tool-set mutations, or dynamic `system_instruction` rewrites invert savings into net cost increases (`+38%` to `+116%` under 10x prefix caching, worse under Gemini 4's 20x / `95%` discount). Every hook in `tedy-kit` appends notices only at session start (`SessionStart`) or after a real compaction boundary (`SessionStart:compact` on Claude, `PreInvocation` on Antigravity), never mutating earlier turns.
2. **Filter noise before ingestion, not retroactively.** `plugin/gates/context-firewall-gate.mjs` blocks unbounded reads over `512 KB` for non-code data/index files (`.md`, `.json`, `.jsonl`, `.log`, `.txt`), `2 MB` for source files, `25 MiB` for visual media, and any non-zero non-visual binary/archive. `plugin/agents/reviewer.md` and `plugin/agents/test-runner.md` instruct subagents to search files over `300` lines with `rg -n` before slicing.
3. **Thin compaction carryover plus zero-dep full-record FTS5.** Compaction summaries drop exact prior decisions unless paired with an indexed full record. `buildCompactionCarryover` (`plugin/lib/session-hooks.mjs`) injects at most `1,500` chars of settled `AskUserQuestion`/`ask_question` Q->A pairs (stripping `Created At:`/`Completed At:` headers), PR `#`, active `plans/drafts/*` paths, mechanical commit/file/error anchors, and the `tedy session search` (`plugin/lib/session-search.mjs`) command pointer.

## Host caching asymmetry contract

| Axis | Claude Code (`Claude 5.5`) | Antigravity (`Gemini 4`) | Kit enforcement |
|---|---|---|---|
| Serialization order | System + tools -> `CLAUDE.md`/`MEMORY.md` -> messages | `thinking_level` + server tools -> `tools` -> `system_instruction` -> `contents` + trailing `2,050`-token recompute window | Never switch model mid-session; on Antigravity never switch `thinking_level` mid-session either (`Layer 1` full cache bust). |
| Cache mechanism & TTL | Explicit breakpoints; `1h` main vs `5m` short subagents (`G/W` break-even `0.625` at `95%` discount) | Implicit-only (`4,096`-token floor, `95%` discount, RAM `24h` + SSD `12h`, no TTL knob) | Measure `ephemeral5m`/`ephemeral1h` `G/W` by main vs `subagentByType` in `plugin/lib/kit-digest.mjs` (`cacheForensics`). Never run keep-alive ping daemons. |
| Compaction trigger | `SessionStart` `compact` (and `startup\|resume\|clear` in `plugin/hooks/hooks.json`) | Compact `transcript.jsonl` `CHECKPOINT` row detected in `128 KB` tail by `plugin/lib/antigravity-hook.mjs` `handlePreInvocation` (with `<CONTEXT_SUMMARY>` fallback) | One-shot SHA-256 deduplication in `<state>/agy-compactions/<convId>.json`; 4 MB tail read runs only on unseen compaction. |

## Forensics and memory hygiene

- **`cacheForensics`, `compareCacheCost`, `transcriptForensics`, and `spendByModel` (`plugin/lib/kit-digest.mjs`):** Excludes `<synthetic>` zero-token error stubs from model counts, switches, and post-compaction markers, separates Claude `isSidechain` streams from main session streams, tracks `ephemeral5m`/`ephemeral1h` writes and `1h` `G/W` ratios (`0.625` break-even) for `main` vs `subagents`/`subagentByType`, classifies cache drops into `compactions`, `warmDrops` (`<5m` Claude `cw >= 50K` or >=50% drop, and `<5m` Antigravity >=50% `agyWarmCollapse`/`agyRetroHits`), `coldDrops` (`>=5m` Antigravity idle eviction or expired Claude TTL), `modelSwitchDrops`, `thinkingSwitchDrops`, and `proxyFamilyShifts` (Anthropic vs Bedrock vs Vertex vs OpenAI/Agy ID prefix transitions), computes counterfactual cached-vs-uncached spend (`compareCacheCost`, pricing `5m` writes at `1.25x`, `1h` writes at `2.0x`, reads at `0.1x`, `uncachedToOutputRatio`, `coldExtraTokens`, `coldExtraSpendUnits`), summarizes 7 diagnostic dimensions in `transcriptForensics` (surfaced in `kit-digest.mjs`), and counts context ceiling crossings (`>200K`, `>250K`, `>400K`).
- **`memoryHygieneWarnings` (`plugin/lib/profile.mjs` `doctor`):** Emits read-only warnings (non-failing) whenever any `~/.claude/projects/*/memory/MEMORY.md` exceeds `180` lines or `22 KB` (approaching Claude Code's silent `200`-line / `25 KB` truncation cliff) or references retired plugins (`claude-mem`, `context-mode`), and warns when `~/.agents/shared-core.md` drifts from `plugin/shared/agent-core.md`.

## Explicit anti-goals

- No mid-session history pruning or context-compressor proxy.
- No global `subagentPromptCacheTtl: "1h"` override for short one-shot subagents.
- No Antigravity keep-alive ping daemon or workaround for Gemini 4's `2,050`-token trailing window.
- No vector database, embedding RAG daemon, or external agent framework.
