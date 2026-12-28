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

An MCP server and hook bundle (`v2.2.21`, zero runtime npm dependencies on Node `>=24.15` using `node:sqlite`) that isolates large tool outputs in a per-project SQLite FTS5/trigram index. Licensed under Elastic License 2.0 (source-available; prohibits hosted/managed third-party services), so patterns are studied clean-room and never copied. Earlier studied at `849c8690` (`1.0.169`) for S32/Q10 (`O_EXCL` once-per-session advisories, 500-token cap) and as installed `2.2.3` on `2026-11-25` for Q23 (removal of subagent prompt injection); re-audited on `2026-12-18` at `5882697a` (`v2.2.21`). Wholesale adoption remains rejected for `tedy-kit`: `+5.6-5.7%` token overhead on small tasks (`~2,000` fixed schema/hook tokens), a higher summed cost on short Opus tasks (`+2.2%` and `+15.5%`), no settled token saving on large Sonnet tasks (the median task `19.6%` above no plugin, then `3.8%` below it on a later build of the same day; both runs cost less in sum), a README figure of `99.4%` that comes from scripts run without a model and counts only rows with 10 KB or more of raw output, Antigravity dropped to `UNSUPPORTED_HOSTS` (`0` hooks), Codex lacking `updatedToolOutput` (`hasReplace=false`), and no OS/container isolation in its "sandbox". Figures corrected on `2026-12-28`. Four clean-room mechanical lessons remain valuable.

## Evidence
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/LICENSE#L18-L20 "You may not provide the software to third parties as a hosted or managed"
  - Source-available Elastic License 2.0; study architecture only, never copy code or prose.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L16 "On small tasks it costs a fixed 5.7 % more than no plugin (about 2,000 tokens of tool schemas and hooks"
  - Short Opus tasks cost more in sum: `+2.2%` over 48 pairs (`bench/evidence/gateway/README.md#L51`), `+15.5%` over 20 pairs, where 18 of 20 passed against 20 of 20 without the plugin (`bench/evidence/try-it/README.md#L100-L103`). Task by task the author finds no clear difference on 9 of the 11, one cheaper and one dearer (`#L10` of both files).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L466 "v2 does not save session tokens vs off in this run. It is 5.7% worse on SMALL and 19.6% worse on LARGE."
  - Extra `ctx_*` turns re-read the cached prefix (`L468-L469`). A later build that day used `3.8%` fewer tokens on the median large task (`L493`).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L366 "the model never called `ctx_resume` or `ctx_search` from the pointer line, so no arm returned a byte."
  - No session followed the pointer line (0 of the 20 that had it, `T-CMP`, `L353-L367`), but the arms did not differ, so this run does not show that a pushed block is better. In a later, harder test the final build's pushed recall was right 36 of 36 times, against 72.2% without the plugin (`bench/evidence/comparison/README.md#L29`).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/live/score-tasks.mjs#L35 "Run cat on data/part1.txt, then data/part2.txt, then data/part3.txt (one Bash call each)."
  - `multi-1`, `big-tests` and `big-json` have the agent print whole files first (`L35`, `L52`, `L68`), and only `big-tests` bars `grep`. The prompt is the same with and without the plugin (`bench/live/ab-quick.mjs#L62-L64`).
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
- Keep `context-mode` MCP server/sandbox retired: its own benchmarks show fixed schema overhead, a higher summed cost on short Opus tasks, and a lower cost but no settled token saving on large Sonnet tasks, and it dropped Antigravity support; overlap with `docs/specs/caching-and-context.md:38-43` anti-goals; none.

## Revisit trigger
Reconsider `context-mode` output replacement only if Claude Code removes native large-output persistence (`persistedOutputPath`), or if a run planned in advance on the current Opus, paired over the maintainer's usual tasks, puts the 95% range of cost per passed task below that of no plugin. The second condition replaces one that was already met on one of two ways of counting (follow-up of `2026-12-28`).

## Follow-up on 2026-12-28 (figures corrected, same pin)

- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L493 "v2 tokens are 3.8 % below off and 17.6 % below v1 (median over tasks)."
  - This card rested on `-19.6%` from `ab-final2` (`L466`, the only one in the file's summary, `L11`) and left out `ab-final3`, a later build on the same day and the same four large tasks. The author calls the pair "not settled" (`bench/evidence/comparison/README.md#L50`). On those tasks both runs cost less in sum ($0.607 to $0.391, $0.612 to $0.345; Sonnet 5.5, low effort), thanks to two of the four; small tasks cost about 10% more. The byte limits were tuned on the same four tasks and on a replay (`L218`, `L230-L232`).
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/bench/RESULTS.md#L54 "main agent result over OUTPUT_CAP is replaced by `selectChunksInMemory` chunks plus the more line"
  - `6.8%` (`L61`, `L84`), which this card also rested on, is the saving of a policy that replaced only results over 16,384 B. The pinned build replaces over 4,096 B.
- https://github.com/mksglu/context-mode/blob/5882697a190aac9288ae14de8179df31ddbb0ae5/src/core/contracts/constants.ts#L30 "4096 saves 41.99%, 6144 saves 30.89%, 8192 saves 23.34%."
  - The author's replay at the shipped limit, over 602 transcript files. It counts bytes of tool output, not tokens or cost, and leaves out what is asked for again.
- The old revisit condition (raw `tool_result` payloads above `35%` of uncached input tokens in `kit-digest`) named a share `kit-digest` never computed. Counted for this review on the maintainer's machine, it was 42.1% at the 2.49 bytes per token measured there (met) and 26.2% at 4 (not met). An estimate from transcripts, not a controlled run: while `2.2.3` was on (2026-11-25 to 2026-12-03) it saved 2.3% to 3.9% of client spend after repeats and before the cost of its own prompts (likely 0.3 to 0.8 points). In client main threads, 71% of the file views it cut were asked for again within three calls (4% of uncut ones), and 42% of the other output it cut (17%). The maintainer kept it out.
