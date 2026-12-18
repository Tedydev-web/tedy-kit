---
name: mksglu/context-mode
pinned: https://github.com/mksglu/context-mode/tree/5882697a190aac9288ae14de8179df31ddbb0ae5
license: Elastic-2.0
studied: 2026-12-18
channel: github
domains: cost, platform, guardrails
use-when: evaluating tool-output sandboxes, compaction state budgets, multi-host doctor/remove, or explicit-selector search errors
---

# mksglu/context-mode

An MCP server and hook bundle (`v2.2.21`, zero runtime npm dependencies on Node `>=24.15` using `node:sqlite`) that isolates large tool outputs in a per-project SQLite FTS5/trigram index. Licensed under Elastic License 2.0 (source-available; prohibits hosted/managed third-party services), so patterns are studied clean-room and never copied. Earlier studied at `849c8690` (`2026-11-25`, `2.2.3`) for S32/Q10/Q23 (`O_EXCL` once-per-session advisories, 500-token cap, removal of subagent prompt injection); re-audited on `2026-12-18` at `5882697a` (`v2.2.21`). Wholesale adoption remains rejected for `tedy-kit`: its own `bench/RESULTS.md` documents only `6.8%` byte savings across 2,986 real Claude Code transcripts (the README's `99.4%` figure comes from synthetic micro-benchmarks and a `>4 KB`-only denominator, while live tasks prohibit pipes/grep on the baseline arm), `+5.6-5.7%` token overhead on small tasks (`~2,000` fixed schema/hook tokens), `-19.6%` worse total session tokens on large tasks (`ab-final2`) from extra prefix-rereading turns, Antigravity dropped to `UNSUPPORTED_HOSTS` (`0` hooks), Codex lacking `updatedToolOutput` (`hasReplace=false`), and no OS/container isolation in its "sandbox". Four clean-room mechanical lessons remain valuable.

## Evidence
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/LICENSE#L18-L20 "You may not provide the software to third parties as a hosted or managed"
  - Source-available Elastic License 2.0; study architecture only, never copy code or prose.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L16 "On small tasks it costs a fixed 5.7 % more than no plugin (about 2,000 tokens of tool schemas and hooks"
  - Fixed MCP tool-schema overhead turns short-session savings negative (`+2.2%` pooled USD on short Opus tasks).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L466 "v2 does not save session tokens vs off in this run. It is 5.7% worse on SMALL and 19.6% worse on LARGE."
  - Extra `ctx_*` turns re-read the cached prefix (`L468-L469`); offline replay over 2,986 real Claude Code transcripts (`L25`) saved only `6.8%` whole-corpus bytes.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L366 "the model never called `ctx_resume` or `ctx_search` from the pointer line, so no arm returned a byte."
  - Passive compaction pointer failed `0/50` live sessions (`T-CMP`, `L353-L367`), empirically validating proactive post-compaction carryover over pointer-only hints.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/live/score-tasks.mjs#L35 "Run cat on data/part1.txt, then data/part2.txt, then data/part3.txt (one Bash call each)."
  - Live `score-tasks.mjs` (`multi-1`, `big-tests`, `big-json`) artificially forbids pipes, `grep`, redirects, and `jq` on the `off` baseline arm.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/src/core/journal/read.ts#L36-L37 "SELECT seq, session_id, kind, NULL AS tool, NULL AS key, path, ok, '' AS body, turn"
  - Covering-index metadata scan + selective PK fetch avoids reading multi-KB bodies on `SessionStart:compact` (`#1457`), paired with deferred background `CREATE INDEX` migrations.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/src/core/tools/search.ts#L71 "an explicit source with no stored row in the scope names where it is, or the"
  - Unknown explicit source selectors return `isError: true` with available stored sources (`L82`) instead of silent zero-hit success (`#1390`).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/src/core/ops/unsupported-host.ts#L33-L34 "Antigravity's plugin entry can run the global npm server.mjs,"
  - Antigravity is listed in `UNSUPPORTED_HOSTS` (dropped in v2); doctor detects spawn-dir path segments to avoid misreporting Gemini CLI failures (`#1556`).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/src/setup/engine.ts#L1644-L1646 "setup owns only its own keys"
  - Surgical `--remove` checks SHA-256 against written config and undoes only keys/array items setup owns (`undoKeys`, `L1649-L1663`) without clobbering user or sibling-tool settings.

## Issues and changelog
- https://github.com/mksglu/context-mode/issues/1457 "First the index columns for all of the session's rows."
  - Broke: Full table scan over multi-KB event bodies stalled compaction recovery for 68 s cold on a 2.2 GB store. Fixed: covering-index scan + selective PK fetches (`src/core/journal/read.ts:32-76`, 68 s -> 1.5 s) and deferred `worker_threads` index builds.
- https://github.com/mksglu/context-mode/issues/1390 "ctx_search returns isError: false when an explicit source"
  - Broke: Typo or missing explicit `source` silently succeeded with zero hits. Fixed: scope-first resolution (`src/core/store/fts.ts:794-802`) and explicit `isError: true` listing stored sources (`src/core/tools/search.ts:66-83`).
- https://github.com/mksglu/context-mode/issues/1556 "D3 host config FAIL on gemini: wrong: MCP entry, hook entries"
  - Broke: Global npm `server.mjs` spawned from `~/.gemini/config/plugins/context-mode` was misclassified as broken Gemini CLI config. Fixed: path-segment detection of Antigravity spawn dir in `unsupportedHostOf` (`src/core/ops/unsupported-host.ts:33-40`).
- https://github.com/mksglu/context-mode/issues/426 "injects a routing block that instructs the LLM to use"
  - Broke: Routing block instructed the LLM to call `ctx_*` tools that were never registered, adding pure prompt cost with zero utility. Fixed: tool registration parity enforced per host adapter.

## Lessons
- Reject unknown explicit search selectors instead of returning silent `0 matches` with exit `0`: touches `plugin/lib/kb-args.mjs:11-12`, `plugin/lib/kb-search.mjs:414-423`, and `plugin/lib/session-search.mjs:420`; gap (verified live on `v0.78.1`: `--kind cards`, unknown `--domain`, and unknown `--project` all returned exit `0` + 0 matches); low cost (Cycle 2 / ADR 0105).
- Never rely on a passive compaction pointer line alone and avoid redundant transcript rescans on `SessionStart:compact`: touches `plugin/lib/session-hooks.mjs:479,560-563`; partial overlap (`PreCompact` already persists `<state>/compact-anchors/<session>.json` and injects proactive carryover, so `runRoleReminder` can fast-path a fresh anchor instead of re-reading 4 MB); low cost (Cycle 2 / ADR 0105).
- Cap hook injection bytes in the hook and perform surgical key-scoped uninstalls: touches `plugin/lib/session-hooks.mjs:629` (`BLOCK_CAP=3000`), `plugin/lib/host-sync.mjs:453-568`, and `plugin/lib/publish-approval-settings.mjs:74-103`; overlap (already enforced by `tedy-kit` + ADR 0102 two-phase precheck); none.
- Keep `context-mode` MCP server/sandbox retired: its own benchmarks prove fixed schema overhead, `6.8%` real whole-corpus byte savings, `-19.6%` token regression on large cached sessions, and dropped Antigravity support; overlap with `docs/specs/caching-and-context.md:38-43` anti-goals; none.

## Revisit trigger
Reconsider `context-mode` output replacement only if Claude Code removes native large-output persistence (`persistedOutputPath`) or local `kit-digest` telemetry shows raw `tool_result` payloads exceeding `35%` of uncached input tokens.
