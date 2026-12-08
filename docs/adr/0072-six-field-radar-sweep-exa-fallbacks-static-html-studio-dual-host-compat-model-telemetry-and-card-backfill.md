# 0072: Six-field radar sweep v3 with Exa fallbacks and YouTube subtitles, zero-daemon HTML studio (`cockpit` & `canvas`), dual-host `tedy compat`, per-model digest telemetry, and rejected-repo card backfill

Status: accepted 2026-12-05 (user decisions: approve Wave 2 `v0.47.0` of the Standalone Maturity Roadmap incorporating Master Directive gaps—upgrading `prior-art-sweep.mjs` across all 6 `radar-sources.json` fields with automatic Exa/Lobste.rs/YouTube subtitle support, backfilling `file:line` cards for rejected and reference repositories, adding `tedy compat` + per-model `spendByModel` telemetry + refreshed dual-host surfaces, and shipping zero-daemon `tedy studio cockpit|canvas`). Extends [ADR 0039](0039-a-weekly-report-only-kit-digest-with-a-kill-criterion-fixed-in-advance.md), [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md), and [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md). Extended by [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md) (`salientSearchTopic` multi-word `AND` fix and ACP subagent `costUsd` dedup) and [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (`studio.mjs canvas --prev`, `$0` loopback `--wire-probe`, `unpricedCalls` tracking, and arXiv/OpenAlex HTML-challenge/retraction filtering), and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (`tedy studio cockpit` Top Incident Banner, 4-KPI Executive Strip, collapsible `<details>` triage curtains, `Cost Data Quality`, and Light/Dark WCAG 2.2 AA).

## Context

Cross-examining `tedy-kit v0.46.0` against the maintainer's Master Directive (`directive.md`, `Q01`, `Q02`, `Q05`, `Q06`, `Q13`, `Q23`, `Q24`) surfaced four concrete gaps that Wave 2 (`v0.47.0`) resolves in code:

1. **Inert radar fields and unrecovered social blind spots in `prior-art-sweep.mjs`.** `plugin/shared/radar-sources.json` declared six domain fields (`repos`, `feeds`, `voices`, `subreddits`, `hnQueries`, `arxiv`), yet `prior-art-sweep.mjs` read only `feeds` via raw newline splitting (missing multi-line Atom `<entry>` / RSS `<item>` blocks), ignored high-comment closed issues on seed `repos`, left `X` (`need_login`) and `Reddit` (`timeout`) without automatic Exa `site:` fallbacks, lacked Lobste.rs JSON feeds and YouTube subtitle extraction, and printed zero candidates to stdout without `--out`.
2. **Dissected repositories—especially rejected daemons—unindexed in `docs/prior-art/`.** Recent `file:line` dissections (`topoteretes/cognee`, `getzep/graphiti`, `mem0ai/mem0`, `backnotprop/plannotator`, `ryoppippi/ccusage`, `nautechsystems/nautilus_trader`, `juspay/hyperswitch`, `langchain-ai/open_deep_research`) lived only in session reports instead of permanent public cards searchable via `tedy kb`.
3. **Stale platform inventory and model-blind weekly digest.** `docs/prior-art/claude-code-surfaces.md` remained frozen at Claude Code `2.1.314` (`2026-10-30`) with no Antigravity capability matrix; `compat-check.mjs` required manual `--repo` flags and wrote stubs even on read-only checks; `kit-digest.mjs` aggregated tokens only by project (`spendBy`), hiding per-model cache-hit rates, cost shifts, and error counts across `Opus 5.5`, `Sonnet 5.5`, `Haiku 5.5`, `Fable 5.2`, and `Gemini`.
4. **No zero-daemon visual cockpit or block-level plan annotator.** External companion daemons (`ak config :8766`, `claude-mem :37777`, `ecc-plan-canvas :4517`) suffered port collisions, systemd cgroup kills, and broken `await` loops once an agent turn ended.

## Decision

1. **Six-field `prior-art-sweep.mjs` v3, Exa fallbacks, Lobste.rs, and YouTube subtitles (`plugin/lib/prior-art-sweep.mjs`).**
   - Executes all six `radar-sources.json` fields (`repos` high-comment closed issues via `gh search issues`, `feeds` via `parseFeedItems` supporting RSS `<item>`, Atom `<entry>`, and Markdown `[title](url)` links, `voices`, `subreddits`, `hnQueries`, and `arxiv` category filters) plus Lobste.rs JSON tag feeds (`lobsters`).
   - Preserves honest primary channel statuses (`x:need_login`, `reddit:timeout`) while automatically invoking Exa web fallbacks (`x_fallback` over `site:x.com` + domain `voices`; `reddit_fallback` over `site:reddit.com` + domain `subreddits`), adds `subtitle <youtube-url>` (`cleanVttTranscript` + `extractYoutubeSubtitle`), and prints Top-10 `[S1..S10]` candidates to stdout alongside `--json`.
2. **Backfill eight pinned-SHA `file:line` cards into `docs/prior-art/` (`topoteretes-cognee`, `getzep-graphiti`, `mem0ai-mem0`, `backnotprop-plannotator`, `ccusage`, `nautilus-trader`, `juspay-hyperswitch`, `open-deep-research`).**
   - Records both rejected daemon failure mechanisms (`#7040`, `#7013`, `#2243`, `#7879`) and adopted micro-patterns in Git-tracked cards indexed automatically by `tedy kb`.
3. **Unified `tedy compat`, dual-host surface refresh, and per-model digest telemetry (`plugin/lib/compat-check.mjs`, `plugin/lib/kit-digest.mjs`, `plugin/lib/tedy-cli.mjs`, `docs/prior-art/claude-code-surfaces.md`).**
   - Exposes `tedy compat [--check] [--all] [--no-network] [--json]` (auto-allowed in `plugin/lib/script-contracts.mjs` and `plugin/gates/profile-guard-gate.mjs` when `--check` is set), appends the `Claude Code 2.1.336` + `Antigravity 1.5.23` + `Fable 5.2` matrix to `docs/prior-art/claude-code-surfaces.md` without shifting lines `1..234`, and adds `spendByModel` (`calls`, `input`, `cacheRead`, `cacheHitPct`, `output`, `errors`) to `plugin/lib/kit-digest.mjs`.
4. **Zero-daemon static HTML Studio (`plugin/lib/studio.mjs`, `plugin/lib/studio-render.mjs`, `plugin/scripts/studio.mjs`, `plugin/skills/advisor/SKILL.md`).**
   - `tedy studio cockpit` renders a single zero-CDN HTML page combining ADR lineage, skill character budgets, 7-day gate friction, per-model token/cache/error telemetry, and actionable pending items.
   - `tedy studio canvas <file.md>` renders any Markdown plan/spec into numbered interactive blocks (`APPROVE | CHANGE | QUESTION | CUT` persisted in `localStorage` by content hash) with 1-click **Copy Markdown Feedback** and `.md` download, guarded in `plugin/gates/profile-guard-gate.mjs`.
   - **Kill criterion:** If `tedy studio` (`cockpit` or `canvas`) is invoked zero times across 45 days of architecture and planning sessions, archive `plugin/lib/studio.mjs` and `plugin/lib/studio-render.mjs` in favor of `kit-ctl.mjs map-html`.

## Consequences

- Domain sweeps harvest real postmortem issues, RSS/Atom articles, Lobste.rs threads, and X/Reddit pointers even without browser session cookies, while `tedy kb` indexes 764+ verified items including rejected architectures.
- Maintainers inspect per-model cache economics/errors (`tedy digest`, `tedy studio cockpit`) and annotate multi-block plans (`tedy studio canvas`) from `file://` with zero background processes or open ports.

## Prior art

- topoteretes/cognee (Apache-2.0, studied 2026-12-05, via github)
  - card: topoteretes-cognee
  - https://github.com/topoteretes/cognee/blob/351fc3274bd7697307e5caec3cd487fdcac62329/cognee/infrastructure/databases/graph/kuzu/subprocess/proxy.py#L33-L40 "class KuzuSubprocessSession(SubprocessSession):"
  - https://github.com/topoteretes/cognee/issues/7040 "42.9% of non-cognify runs silent"
  - Lesson: embedded graph+vector memory daemons suffer subprocess lock contention, leaked dataset locks, and silent background hangs; record rejected architectures with `file:line` and issue evidence so sessions never re-adopt them.
  - Not taken: background graph/vector daemon; rejected-repo card indexed in `docs/prior-art/topoteretes-cognee.md`.
- getzep/graphiti (Apache-2.0, studied 2026-12-05, via github)
  - card: getzep-graphiti
  - https://github.com/getzep/graphiti/blob/736cc2a1bf96a375242c94d2642b5ecb1b1fe1e2/server/graph_service/routers/ingest.py#L18-L25 "except asyncio.CancelledError:"
  - https://github.com/getzep/graphiti/issues/2243 "`AsyncWorker.worker` in `server/graph_service/routers/ingest.py:18-25` only catches `asyncio.CancelledError`"
  - Lesson: async queue consumers that swallow or crash behind HTTP 202 hide ingestion failures silently; deterministic synchronous CLI computation fails loudly and costs zero LLM tokens.
  - Not taken: async temporal graph worker; rejected-repo card indexed in `docs/prior-art/getzep-graphiti.md`.
- backnotprop/plannotator (NOASSERTION, studied 2026-12-05, via github)
  - card: backnotprop-plannotator
  - https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."
  - https://github.com/backnotprop/plannotator/issues/1134 "Two small gaps make a running Plannotator session hard to reach."
  - Lesson: pure `(markdown) -> HTML` static review files work everywhere (`file://`, SSH, containers, closed turns) without fragile loopback HTTP servers.
  - Taken: clean-room `renderDecisionCanvasHtml` and `tedy studio canvas` in `plugin/lib/studio-render.mjs` and `plugin/lib/studio.mjs` (zero code copied).
- ryoppippi/ccusage (MIT, studied 2026-12-05, via github)
  - card: ccusage
  - https://github.com/ryoppippi/ccusage/blob/07b7be85dc6c752f3f4cb7317410e7ac6ae4b01b/docs/blog/rust-refactor.md#L22-L26 "| Linux x64 (32 vCPU)  | **0.39×** |    0.49× |   **0.37×** |"
  - Lesson: `mtime`-filtered on-demand JSONL aggregation delivers fast per-model token and cache telemetry without a background collector daemon.
  - Taken: `spendByModel` in `plugin/lib/kit-digest.mjs` and Model Evolution tab in `tedy studio cockpit`.
- Reddit r/ClaudeAI agent observability discussion (public post, studied 2026-12-05, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1vj71wj/how_do_you_keep_an_eye_on_longrunning_agents_and/ "How do you keep an eye on long-running agents and scheduled runs?"
  - Lesson: engineers monitoring coding and scheduled runs want concise failure, spend, and pending-work visibility from local logs rather than heavyweight observability stacks.
  - Taken: `tedy studio cockpit` combining gate friction, per-model spend/errors, ADR lineage, and due-filtered pending items in one static HTML page.
sweep-receipt: sha256:33cfd8814cca3428b89c218635aa625f0af8cf727730e196411b7d6ac2231047 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 113 hits)

position: standard-governance conforms
