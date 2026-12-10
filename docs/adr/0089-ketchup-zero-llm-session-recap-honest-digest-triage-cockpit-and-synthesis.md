# 0089: `Ketchup` executive catch-up, zero-LLM `session recap`/`recent`, honest `Cost Data Quality` & `--compare` digest, triage Cockpit, and multi-source synthesis

Status: accepted 2026-12-08 (user decision: approved four-release vertically-integrated three-layer architecture plan `v0.59.0`–`v0.62.0` keeping 9 inline skills, 47 top-level CLIs, `0` npm runtime dependencies, `0` static ESM cycles, and `1 task = 1 branch = 1 PR`; Release 4 `v0.62.0` closes the final continuity, telemetry honesty, triage cockpit, and synthesis gaps across Infra, BE, and FE while registering standing kill criteria for ADRs `0085–0089`). Extends [ADR 0039](0039-a-weekly-report-only-kit-digest-with-a-kill-criterion-fixed-in-advance.md), [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md), [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md), [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md), [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md), [ADR 0084](0084-dual-host-lifecycle-hooks-premodelswitch-precompact-user-markdown-and-telemetry-parity.md), and [ADR 0086](0086-three-layer-architecture-spine-writing-craft-and-proportional-density.md). Extended by [ADR 0090](0090-security-p0-closures-dual-host-caching-compaction-and-compat.md) (model-aware `0.05x`/`0.025x` cache-read math, `effectiveInputMultiplier`, native `cache_miss_reason`, Antigravity `step_index` ordering & `thinkingLevel` split, and `rereadWaste`/`postCompactRereads` digest diagnostics).

## Context

After shipping Releases 1–3 (`v0.59.0`–`v0.61.0`) of the three-layer architecture roadmap, four daily operator friction points remained across Infra, BE, and FE:

1. **Silent hidden items and blurred urgency in `pending.mjs` & `studio cockpit`.** `waitingText` suppressed future-dated follow-ups without telling the operator how many items were hidden, mixed external/technical blockers (`blocked by`) with human-approval waits (`gated by`), grouped clean merged worktrees alongside dirty/detached hazards, and dumped raw `<pre>` text into `kit-cockpit.html` without incident surfacing or collapsible triage curtains.
2. **No zero-LLM session catch-up or browse recall.** `tedy session` exposed only keyword `search`, `around`, and `stats`: resuming after a break forced either reading raw transcripts (spending LLM tokens) or guessing search terms, with no `--sort newest|oldest`, no `--exclude <id>`, no `(~Nt)` token-cost preview before hydrating turns, and full `/home/...` paths cluttering output.
3. **Opaque cost gaps and raw integer dumps in `kit-digest.mjs` & `studio cockpit`.** Subscription and Antigravity logs omit `costUsd`, leaving an integer `unpricedCalls` column without an explicit `MEASURED` / `ESTIMATED` / `UNAVAILABLE` disclosure (inviting readers to misread missing billing rows as `$0`), raw multi-million token integers instead of `1.5M`/`2m15s`, and no week-over-week `--compare` delta.
4. **Missing executive catch-up, multi-source tension ledger, and dispatch provenance in FE references.** `/tedy:pending` lacked a bounded `<= 100`-word risk-first catch-up (`ketchup`) and closed-tag Recall Capsule; `/tedy:advisor` lacked `Source × Theme` cross-synthesis, pairwise Orthogonal Tension Ledger, and Zero-Quota Honesty templates; `reviewer-reply.md` lacked a 1-line-per-step Dispatch Ledger and No-Restatement Synthesis rule; `opening-the-pr.md` lacked optional local-branch 5-tier commit `tidy` with `HEAD^{tree}` equivalence verification; `GLOSSARY.md` / `docs/specs/research-governance.md` lacked `.out-of-scope/` and `Status Delete-Zone` hygiene; and `kit-telemetry.mjs` lacked standing kill criteria for ADRs `0085–0089`.

## Decision

Deliver Release 4 (`v0.62.0`) as a vertically integrated three-layer slice while holding every hard invariant (`9` inline skills, `47` top-level CLIs, `0` npm runtime deps, `0` static ESM SCC cycles, `studio.mjs` `fanOut = 12 < 14`):

1. **Layer 1 · Infra (`cli-registry.mjs`, `kit-governance-checks.mjs`, `kit-telemetry.mjs`):**
   - Keep `kit.manifest.json` flat at `47` top-level CLIs by registering `recap` and `recent` as pure-read subcommands of `tedy session` in `plugin/lib/cli-registry.mjs` and `EXTRA_CLI_VERBS["session-search.mjs"]` in `plugin/lib/kit-governance-checks.mjs`.
   - Register standing kill criteria for ADRs `0085`, `0086`, `0087`, `0088`, and `0089` in `plugin/lib/kit-telemetry.mjs` (`28` standing + `7` dated = `35` rules total).
2. **Layer 2 · BE (`plugin/lib/pending.mjs`, `plugin/lib/session-search.mjs`, `plugin/lib/kit-digest.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/lib/studio.mjs`):**
   - Extract shared `shortenHomePath` into `plugin/lib/shell-segments.mjs`, upgrade `plugin/lib/pending.mjs` with `classifyPendingActionability` (strictly separating `blockedBy` vs `gatedBy`), shared `worktreeHazardTags`, `collectPendingSummary`, and single-pass `formatPendingSummary` (splitting `drafts`, `agingDrafts >= 3d`, `scheduled`, `hiddenScheduledCount`, `unpushed`, `hazardousWorktrees`, `safeToPruneWorktrees`, `draftPrs`, `unchecked`, and `footer: "Hidden: N scheduled (--all)"`), exposed cleanly through `plugin/lib/tedy-cli.mjs` (`tedy status --json` single-pass with `project: resolved.map?.name`, plus `session recap|recent` help) without breaking backward-compatible plain draft formatting or `--offline` guards.
   - Upgrade `plugin/lib/session-search.mjs` with zero-LLM `recapSession(sessionId)` (turn count, `(~Nt)` tokens, top-5 tools `name×count`, newest-first `~/...` touched files, redacted `lastAsk`/`lastReply`), `listRecentSessions`, `--sort relevance|newest|oldest`, transitive lineage-aware `--exclude <id>`, `turnsBefore`/`turnsAfter` on `around`, `~/...` display paths, and BM25-preserving date grouping on `search`.
   - Upgrade `plugin/lib/kit-digest.mjs` with `formatCompactCount` (`1.5M`), `formatCompactDuration` (`2m15s`), `classifyCostMetrics` (`MEASURED` | `ESTIMATED` | `UNAVAILABLE` with explicit `qualityNote`, never treating unpriced rows as `$0`), `prOutcomes(..., until)` + `compareDigestWindows` + `--compare` (real prior-7d PR/commit/token baseline, zero fake `0` deltas), `Hero:` line, `## Worth Your Attention` (max 3), and `## Cost Data Quality`.
   - Wire `collectPendingSummary` and `classifyCostMetrics` into `generateCockpit` (`plugin/lib/studio.mjs`) through existing module imports (`0` new module edges, preserving `studio.mjs` `fanOut = 12`).
3. **Layer 3 · FE (`studio-render.mjs`, `ketchup.md`, `pending/SKILL.md`, `research-and-distill.md`, `reviewer-reply.md`, `opening-the-pr.md`, `GLOSSARY.md`, living specs):**
   - Upgrade `renderCockpitHtml` (`plugin/lib/studio-render.mjs`) with Top Incident Banner (`INCIDENT` / `ATTENTION` / `NOMINAL`), 4-KPI Executive Strip (compact units + honest `Cost Data Status`), Worth Your Attention (top 3), collapsible `<details>` triage curtains (`Needs You Now`, `Aging >3d`, `Scheduled`, `Safe-to-Prune Worktrees`), `Cost Data Quality` disclosure box, Light/Dark theme toggle, and full WCAG 2.2 AA compliance verified live in headless Chrome across Dark/Light modes and `1280×800` / `390×844` viewports.
   - Add on-demand `plugin/skills/pending/references/ketchup.md` (`<= 100`-word risk-first executive catch-up + closed six-tag Recall Capsule combining `pending.mjs list`, `handoff.mjs check`, and zero-LLM `tedy session recap`) wired from `plugin/skills/pending/SKILL.md`.
   - Add `Source × Theme` matrix, Pairwise Orthogonal Tension Ledger, and Zero-Quota Honesty + Coverage Receipt to `plugin/skills/advisor/references/research-and-distill.md`; add Dispatch Ledger (1 line/step) and No-Restatement Synthesis to `plugin/shared/reviewer-reply.md`; add optional local-branch 5-tier commit `tidy` with `HEAD^{tree}` byte-equivalence proof to `plugin/skills/dev/references/opening-the-pr.md` (preserving `1 task = 1 branch = 1 PR`); and document `.out-of-scope/`, `Status Delete-Zone`, and new terms in `GLOSSARY.md` and `docs/specs/*.md`.

## Considered and rejected

- **Adding standalone top-level CLIs (`tedy recap`, `tedy ketchup`, `tedy compare`):** Rejected because expanding past `47` top-level CLIs fractures discovery and violates the flat control-plane invariant; `recap`/`recent` belong under `tedy session` and `--compare` belongs under `kit-digest.mjs`.
- **LLM-powered session summarization or background watcher daemon for `ketchup` and `studio cockpit`:** Rejected because observer/summary LLMs burn quota, risk prompt-cache invalidation, and add daemon failure modes (port collisions, orphan workers) for facts already deterministically available in `session-search.sqlite`, JSONL transcripts, and `git`.
- **Estimating synthetic USD costs from hardcoded token price tables when `costUsd` is absent:** Rejected because subscription plans and host-proxied models shift pricing silently; honest `UNAVAILABLE` / `ESTIMATED` labeling prevents false precision and fake `$0` readings.
- **Stacked-PR splitting or auto-rebasing pushed branches in `dev` `tidy`:** Rejected because `1 task = 1 branch = 1 PR` and user-owned force-push boundaries (Rule 5) are non-negotiable; `tidy` stays strictly optional, local-unpushed-only, and tree-hash verified (`HEAD^{tree}`).

## Prior art

- thedotmack/claude-mem (Apache-2.0, studied 2026-12-06, via github)
  - card: thedotmack-claude-mem
  - https://github.com/thedotmack/claude-mem/blob/e22c58353b950b15e6e16d98719801224840f046/plugin/skills/mem-search/SKILL.md#L37 "NEVER fetch full details without filtering first"
  - Lesson: Progressive recall works best when search results show token-cost hints (`~Nt`) and compact previews before hydrating full turns, preventing context pollution on resume.
  - Taken: `(~Nt)` multilingual token-cost hints, `~/...` display paths, and BM25-preserving date groups in `plugin/lib/session-search.mjs`.
- tigerless-labs/cost-xray (MIT, studied 2026-10-28, via github)
  - card: cost-xray
  - https://github.com/tigerless-labs/cost-xray/blob/906ce15d931b8e145b5ed59c63f65eebe1d9f0a6/docs/architecture.md#L121-L122 "compare our per-event/tool/bucket numbers against the wire"
  - Lesson: Cost and usage telemetry must state explicitly which numbers are exact wire measurements versus partial or unavailable splits rather than printing uncalibrated figures or silent `$0` totals.
  - Taken: Three-state `classifyCostMetrics` (`MEASURED` | `ESTIMATED` | `UNAVAILABLE`) and `## Cost Data Quality` disclosure in `plugin/lib/kit-digest.mjs` and `plugin/lib/studio-render.mjs`.
- NousResearch/hermes-agent (MIT, studied 2026-12-06, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/9efc37608a512aa743c38d2f95b1a5467576b052/evals/compaction/README.md#L3 "Measures what context compaction actually costs in *recall*, not just tokens."
  - Lesson: Fast, cache-safe session continuity depends on deterministic recall ergonomics (zero-LLM recaps, temporal sorting, and exclusion filters) rather than dumping raw transcripts back into context.
  - Taken: Zero-LLM `recapSession` (`tedy session recap`), `listRecentSessions` (`tedy session recent`), `--sort newest|oldest`, and lineage-aware `--exclude` in `plugin/lib/session-search.mjs`.
- paperclipai/paperclip (MIT, studied 2026-12-06, via github)
  - card: paperclipai-paperclip
  - https://github.com/paperclipai/paperclip/blob/73bae625b5c65116f24880cd2dc34026d1f9e7a7/server/src/services/legacy-execution-recovery.ts#L62 "export function legacyExecutionNeedsReconciliation("
  - Lesson: Operator dashboards must distinguish immediate human-actionable states, incidents, and unverified holds from quiet background housekeeping so urgent work is visible in seconds.
  - Taken: Top Incident Banner, 4-KPI Executive Strip, collapsible `<details>` triage curtains (`Needs You Now`, `Aging >3d`, `Scheduled`, `Safe-to-Prune`), and `blocked by` vs `gated by` separation in `plugin/lib/pending.mjs` and `plugin/lib/studio-render.mjs`.
- r/ClaudeCode operator report on multi-session residue (community discussion, studied 2026-12-08, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1wiw34w/a_year_of_claude_code_alongside_hermes_and_codex/ "A year of Claude Code alongside Hermes and Codex: the problem isn't the coding, it's the 12 tasks every session leaves behind"
  - Lesson: Real multi-session coding-agent users report that post-session residue (half-finished branches, hidden follow-ups, forgotten drafts) is a larger daily bottleneck than code generation itself.
  - Taken: `Hidden: N scheduled (--all)` reconciliation footer, `safeToPrune` worktree separation, and `<= 100`-word risk-first `ketchup.md` + closed-tag Recall Capsule.
- r/ClaudeCode operator report on long-running agent cockpit UX (community discussion, studied 2026-12-08, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1uf6i7u/claude_cockpit_like_an_airplane_cockpit_but_for/ "Claude Cockpit: like an airplane cockpit, but for long-running Claude Code agent sessions"
  - Lesson: Operators monitoring long-running agent sessions need an at-a-glance status strip and incident banner rather than scrolling raw terminal logs or flat text dumps.
  - Taken: Zero-daemon static `tedy studio cockpit` executive strip, incident banner, and collapsible triage curtains without adopting a resident cockpit server.
sweep-receipt: sha256:12a5597eb9fe103374a0deda1e9110d51d516e1de1d7b576eac659b462c60910 (github, repo_issues, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv:error, openalex, lobsters, feeds, 76 hits)

position: none (extends existing single-owner continuity, digest, and static cockpit architecture without changing core trust boundaries or introducing background services)

## Consequences and kill criterion

- **Positive:** Resuming any project or session takes seconds at `$0` LLM cost (`ketchup` + `tedy session recap`); hidden scheduled drafts and clean merged worktrees are reconciled transparently; billing telemetry never misleads with fake `$0` rows; `tedy studio cockpit` passes live headless Chrome WCAG 2.2 AA in both Dark and Light modes; and all 35 ADR kill criteria (through `ADR 0089`) are tracked mechanically by `kit-telemetry.mjs`.
- **Negative / Risk:** Adds ~300 lines to `studio-render.mjs` and ~160 lines to `session-search.mjs`, increasing HTML/CLI surface area that must stay aligned with `pending.mjs` and `kit-digest.mjs` DTOs (mitigated by zero-drop DTO parity and live Chrome WCAG tests in `plugin/tests/v062-ketchup-session-recap-honest-digest-and-cockpit.test.mjs`).
- **Kill criterion (registered in `plugin/lib/kit-telemetry.mjs`):** Fold `session recap`/`recent`, `kit-digest --compare`, or cockpit triage curtains back into base commands if unused across 60 days while retaining hidden-item footers (`Hidden: N scheduled (--all)`), `safeToPrune` separation, and honest `MEASURED`/`ESTIMATED`/`UNAVAILABLE` cost labeling.
