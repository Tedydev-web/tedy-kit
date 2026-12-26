---
name: hindsightai/hindsight
pinned: https://github.com/hindsightai/hindsight/tree/b671bd3c308831004f6ccb4170ce7a60bdb56094
license: MIT
studied: 2026-12-18
channel: github
domains: platform, cost, evals, guardrails, testing
use-when: designing cross-host transcript cleaners, path normalization, auth-redirect guards, memory abstention, or anti-false-green evaluation harnesses
---

# hindsightai/hindsight

Studied on `2026-12-18` at `b671bd3c` (`v1.3.2`, `coding-agents v0.9.1`, MIT, Vectorize AI). A full-stack agent memory engine (`retain` / `recall` / `reflect`) backed by Python `>=3.11`, PostgreSQL (`pgvector` / `pg0-embedded`), 4-way retrieval (dense ANN + BM25 + graph link expansion + temporal), local `sentence-transformers`/ONNX cross-encoders, background LLM extraction/consolidation/mental-model refresh, and 23 coding-agent integrations (including Claude Code, Codex, `antigravity-cli`, OpenClaw, and Hermes). Even `hindsight-embed` spawns the Python `hindsight-api` daemon + embedded Postgres + ~2 GB local embeddings + background LLM calls. Wholesale adoption is rejected for `tedy-kit` (violates zero-dep / zero-vector-DB / zero-background-LLM-daemon anti-goals in `docs/specs/caching-and-context.md`; its own closed issues document `~3M` LLM tokens burned in 30 min `#1573`, `17.7 GB` RSS ONNX OOM crash-loops `#3355`, silent `auto-retain` death after plugin registry reloads `#4828`, and its own `hindsight-system-evals/README.md` shows lexical+dense RRF without a hosted decision-model reranker scores only `10/19` and local MiniLM `6/19`). Six zero-dependency patterns from `coding-agents/`, `hindsight-api-slim/`, and `hindsight-system-evals/` transfer directly clean-room to `tedy-kit`.

## Evidence
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-integrations/coding-agents/src/core/transcript-util.ts#L20-L25 "T3 Code wraps the user's turn"
  - Strips `<t3_code_instructions>`, `<runtime_info>`, `<assistant_citations>`, `<system-reminder>`, `<task-notification>`, and `[T3 Code:]`/`[Orca:]` `<<<...>>>` wrappers (`L34`, `L44-L48`) with fallback `q.trim() || prompt.trim()`.
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-integrations/coding-agents/src/core/bank.ts#L150-L154 "precomposed (NFC), Codex passes it as stored on disk, often decomposed (NFD)."
  - Applies `nfc()` (`L156-L158`, `L226-L233`) only to bank IDs and path comparisons while leaving raw filesystem paths untouched for byte-exact Linux calls (`#7268`).
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-integrations/coding-agents/src/core/hindsight.ts#L639-L642 "An auth proxy"
  - Cross-host redirect check `offHostRedirect` (lines 534-536) rejects `302 -> 200 HTML` SSO login redirects so callers never mistake an HTML login page for a successful JSON response (`#7286`).
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-integrations/coding-agents/src/core/session-start.ts#L465-L466 "Codex renders every systemMessage as a"
  - `showHookNotices` hides routine banners on Codex Desktop while keeping real failure banners visible (`#7530`).
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-integrations/openclaw/src/index.ts#L122-L125 "re-evaluates this module for each plugin registry it loads and only ever calls"
  - Stateful in-process plugin hooks silently stopped retaining after host registry reloads (`#4828`), illustrating why `tedy-kit`'s stateless process-per-event hooks avoid this failure class.
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-api-slim/hindsight_api/engine/reflect/agent.py#L173-L178 "Abstention is judged only at the end"
  - Early decision-model pruning dropped sde-bench rule coverage from `23/23` to `19/23`; abstention now runs after full retrieval via explicit `answer_found: false` + empty answer (`L179-L182`).
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-api-slim/hindsight_api/engine/cross_encoder.py#L1370-L1374 "FlashRank scores every passage of a request in one ONNX forward pass"
  - Unbounded cross-encoder batching plus `cpu_mem_arena=True` (`L1318`) caused 17.7 GB RSS OOM crash-loops on 40K-node banks (`#3355`).
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-system-evals/README.md#L105-L107 "The trap is asserted first."
  - Anti-false-green eval design: trap-first grading (`trap=0`), independent judge emitting `reasoning` before `meets_criteria`, near-miss 1-attribute distractors, and positive+negative silence pairs.
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-system-evals/README.md#L210-L212 "local cross-encoder (`ms-marco-MiniLM-L-6-v2`) | 6/19"
  - Demonstrates that even full Postgres + vector + BM25 RRF (`10/19`) needs a hosted decision-model reranker (`19/19`) to beat naive retrieval traps.
- https://github.com/hindsightai/hindsight/blob/b671bd3c308831004f6ccb4170ce7a60bdb56094/hindsight-system-tests/hindsight_system_tests/stub_server.py#L16-L18 "Which means the tests exercise the production provider code for real"
  - Strict HTTP stub server returns HTTP 400 immediately on unmatched requests so tests catch unexpected outbound calls instead of returning canned defaults.

## Issues and changelog
- https://github.com/hindsightai/hindsight/issues/1573 "Catastrophic LLM token burn (~3M tokens / 30 min) on a single-user setup"
  - Broke: Background retain + auto-consolidation + unthrottled mental-model refresh (`min_refresh_interval_seconds=0`, unbounded completion tokens) burned 3.31M tokens in 30 minutes. Fixed: added append folding, triage/delta gates, and `has_sources` guards, though full cost relief still requires a separate decision model.
- https://github.com/hindsightai/hindsight/issues/3355 "Mental model refresh OOM-kills the container at scale: a SINGLE refresh = 17.7GB RSS on a 40K-node / 815K-link bank"
  - Broke: Single-pass ONNX reranking and monotonic CPU arena memory OOM-killed containers in a crash-loop. Fixed: `batch_size=32`, length-sorted batching, `cpu_mem_arena=False`, and `ONNX_MAX_CONCURRENT=1`.
- https://github.com/hindsightai/hindsight/issues/4828 "Auto-retain stops. The summary never reports retains again"
  - Broke: Host registry reload created a module copy whose `service.start()` never ran, silently short-circuiting retain. Fixed: pre-service lifecycle fallback and guarded global client publication.
- https://github.com/hindsightai/hindsight/pull/7676 "Hosts like T3 Code and Orca put their own text ahead of what the user typed:"
  - Broke: T3 Code / Orca injected multi-KB wrapper headers ahead of the user prompt, polluting search and retained text. Fixed: `stripInjectedMemory` + `HOST_LINE_RE` + `promptQuery` fallback.
- https://github.com/hindsightai/hindsight/pull/7678 "In one long real session, 27,975 of 29,681 lines were actions (~77% of the bytes)."
  - Broke: Long Codex sessions were `~77%` tool-action lines, swamping indexing/extraction. Fixed: `retainActions: false` filter leaving prose turns and `filesState` intact.
- https://github.com/hindsightai/hindsight/pull/7673 "Claude Code passes the cwd precomposed (NFC); Codex passes it as stored on disk, often decomposed (NFD)."
  - Broke: Claude Code NFC vs Codex NFD cwd split accented directories into two separate banks. Fixed: `nfc()` normalization for IDs and path comparisons without altering raw FS paths.

## Lessons
- Strip host prompt wrappers (`<t3_code_instructions>`, `<CONTEXT_SUMMARY>`, `<system-reminder>`, `<runtime_info>`, `<task-notification>`, `[T3 Code:]`/`[Orca:]`) and skip `isMeta`/`isCompactSummary`/forked-parent turns when indexing session history: touches `plugin/lib/session-search.mjs:175-198`; gap (live audit on `v0.78.1` measured `6,451/33,954` = `19.0%` turns and `261/2,511` = `10.4%` snippets polluted); low cost (Cycle 2 / ADR 0105).
- Reject cross-origin `302 -> 200 HTML` SSO login redirects in JSON API requests instead of returning silent `null`: touches `plugin/lib/api-request.mjs:91-126`; gap (`stripSensitiveHeaders` runs on cross-origin redirect, but non-JSON HTTP 200 still returns `null`); low cost (Cycle 2 / ADR 0105).
- NFC-normalize path comparisons and project keys without mutating raw OS paths: touches `plugin/lib/project-map.mjs:27,61,144` and `plugin/lib/session-search.mjs:394,420`; gap; low cost (Cycle 2 / ADR 0105).
- Avoid routine `systemMessage` hook output on Codex Desktop (`PreCompact`): gap (Codex Desktop renders `systemMessage` as a prominent warning box); low cost (Cycle 2 / ADR 0105); without object since ADR 0128 took the kit's hooks out of Codex.
- Adopt anti-false-green eval discipline (trap-first grading, `reasoning` before `meets_criteria`, near-miss distractors, positive+negative silence pairs, fail-on-unmatched HTTP stubs): touches `plugin/lib/verified-eval.mjs` and `plugin/evals/verified/`; partial overlap with ADR 0103; low cost (Cycle 2 / ADR 0105).
- Keep opaque block-ID Markdown delta-ops (`structured_doc.py`) and end-of-loop abstention (`answer_found=false`) documented as prior art only (YAGNI until `tedy-kit` owns an LLM-rewritten document workflow), and keep Postgres/vector/LLM-extractor daemons rejected: touches `docs/specs/caching-and-context.md:40-43`; overlap; none.

## Revisit trigger
Reconsider a dedicated Hindsight-class memory server only if `tedy-kit` needs shared multi-machine/multi-team semantic memory exceeding `50,000` knowledge units where local SQLite FTS5 + structured ADRs/specs measurably fail recall.
