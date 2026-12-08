# 0071: Unified `tedy` control-plane CLI, `node:sqlite` FTS5 knowledge search, 3-way SHA256 target-state bootstrap, deterministic session handoff, and skill diet

Status: accepted 2026-12-05 (user decisions: approve the 3-wave standalone-maturity roadmap and execute Wave 1 `v0.46.0` covering unified `bin/tedy.mjs` CLI, zero-dependency `node:sqlite` FTS5 KB/agenda search, `kit-ctl` 10-second `approvalTotals` fix + dynamic `await import` graph indexing, due-filtered `pending` + deterministic `handoff`, and `SKILL.md` headroom diet). Extends [ADR 0023](0023-roles-run-inline-and-the-job-layer-is-removed.md), [ADR 0065](0065-antigravity-plugin-bundle-and-hook-dispatcher-bring-full-gate-and-skill-parity.md), [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md), and [ADR 0070](0070-four-layer-adr-lineage-surface-overlap-and-string-contract-impact-graph.md). Extended by [ADR 0072](0072-six-field-radar-sweep-exa-fallbacks-static-html-studio-dual-host-compat-model-telemetry-and-card-backfill.md) (`tedy compat`, `tedy studio cockpit|canvas`, and 6-field `tedy sweep` v3), [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md) (`tedy domain-check` and `tedy ui-check` subcommands), and [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md) (`tedy audit`, `cli-registry.mjs`, and `clean-host` dead Windows hook stripping), and [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md) (incremental `node:sqlite` FTS5 `tedy session search|stats`, `tedy kb get`, camelCase subwords, and compaction decision carryover), and [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md) (wiring `tedy.mjs session search` and `handoff.mjs list|check|create` directly into daily role skills), and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (due-filtered `pending.mjs` hidden-item footer, `blocked by` vs `gated by` split, `safeToPrune` worktree separation, and `tedy session recap|recent` keeping 47 top-level CLIs).

## Context

A standalone-maturity audit of `tedy-kit v0.45.0` alongside empirical dissections of `ak 3.4.0-beta.8`, `ecc-plan-canvas`, and 16 external repositories surfaced five concrete gaps preventing `tedy-kit` from operating as a self-contained product without machine-specific setup or external companion skills:

1. **Broken zero-to-live bootstrap and fragmented CLI surface.** `~/.agents/shared-core.md` (`12,543` bytes) lived outside the repository (silently omitted on fresh machines/forks); `release.mjs` attempted `git fetch` in `~/Documents/workspace/tedy-kit-release` after pushing tags without bootstrapping a missing worktree; 58 separate `.mjs` scripts lacked a unified `tedy` entrypoint, `--help` (`37/41` exited `2`), `--json`, `clean-host`, or `uninstall`.
2. **Unindexed 713 KB knowledge index and 112 KB single-line-row `agenda.md`.** Reading `docs/prior-art/private/index.md` (`713 KB`) or `agenda.md` (`112 KB` across 46 lines up to `12 KB` each) wasted tens of kilobytes of context while lacking ranked bilingual search; meanwhile external vector/graph observer daemons (`Mem0`, `Cognee#7040`, `Graphiti#2243`, `claude-mem#6686`) exhibited silent hangs, split-brain writes, and systemd cgroup kills.
3. **10-second `approvalTotals: null` regression and dynamic-import blind spot.** `kit-ctl.mjs` read nonexistent `load.totals` from `approvalLoad()` (which returns `{ since, days, byHook }`), spending ~10s scanning 199 transcript directories on every `inspect` and `trace-slice` to return `null`, double-counting `ask` + `held-one-way` pairs, and skipping `gate-log.1.jsonl`; `kit-graph.mjs` missed dynamic `await import(...)` and script-array targets.
4. **Unfiltered future follow-ups in `plans/drafts/` and no validated session handoff.** `pending.mjs` mixed 14 future-dated (`2026-12` to `2027-01`) follow-up stubs into immediate waiting lists, missed dirty/detached secondary worktrees, and lacked a mechanically validated continuation contract (`Switch-SWE` `arXiv:2611.02017` measured `-11.5pp` task-switching loss).
5. **Tight `SKILL.md` ceilings.** `pm/SKILL.md` sat at `8,989 / 9,000` characters (`11` chars left), `review-pr/SKILL.md` at `8,870`, and `dev/SKILL.md` at `8,831`.

## Decision

1. **Unified `tedy` CLI, canonical `agent-core.md` fallback, 3-way SHA256 sync, and host hygiene (`bin/tedy.mjs`, `plugin/lib/tedy-cli.mjs`, `plugin/scripts/tedy.mjs`, `plugin/lib/host-sync.mjs`, `plugin/shared/agent-core.md`, `plugin/lib/antigravity-build.mjs`, `plugin/lib/release.mjs`).**
   - `package.json` exposes `bin/tedy.mjs` (`tedy`) routing `init`, `sync [--check]`, `doctor [--security]`, `clean-host [--apply]`, `uninstall`, `kb`, `status`, `handoff`, `check`, `inspect`, `adr`, `impact`, `trace-slice`, `graph-write`, `map-html`, `sweep`, `outbox`, `undo`, `map`, `digest`, and `release` with `--help` (exit `0`) and `--json`.
   - `plugin/shared/agent-core.md` ships inside `tedy-kit` as the portable fallback when `~/.agents/shared-core.md` is absent; `plugin/lib/host-sync.mjs` records deployed SHA256 hashes in `<state>/target-hashes.json` (`tedy sync --check`), audits duplicate skill symlinks and retired MCP servers (`tedy doctor --security`), quarantines clutter losslessly (`tedy clean-host --apply`), and removes host targets without deleting `<profile>` (`tedy uninstall`).
   - `plugin/lib/release.mjs` guards `claude plugin validate` with `hasCommand("claude")` and auto-creates a missing detached `live` worktree at `tag` during first release.
   - `plugin/lib/script-contracts.mjs`, `plugin/gates/profile-guard-gate.mjs`, and `plugin/lib/gate-dispatch.mjs` auto-allow read-only `tedy`, `kb-search.mjs`, `handoff.mjs`, `profile.mjs`, and `prior-art-index.mjs` verbs while holding mutating `tedy init|sync|clean-host --apply|uninstall|release|map set|map-html` behind `[AP-<8hex>]`.
2. **Zero-dependency `node:sqlite` FTS5 knowledge & agenda engine (`plugin/lib/kb-search.mjs` and `plugin/scripts/kb-search.mjs`).**
   - Indexes public prior-art cards, optional `private/notes/*.md`, all ADRs, `docs/specs/*.md`, and parsed `Q01..Q45` rows of `private/agenda.md` into a derived `<state>/kb-fts.sqlite` database (`:memory:` fallback) using Node 24's built-in `DatabaseSync` FTS5 (`porter unicode61 remove_diacritics 2` + `đ/Đ -> d/D` folding), returning ranked `bm25()` hits with `[STALE]` markers in `<170ms` cold / `<15ms` warm.
3. **`traceSlice` latency/totals fix and `kit-graph` dynamic edge indexing (`plugin/lib/kit-ctl.mjs`, `plugin/lib/kit-graph.mjs`).**
   - `traceSlice` aggregates `{ hookAsks, questions, asked, prompts }` from `load.days`, reads `gate-log.1.jsonl` + `gate-log.jsonl`, and deduplicates paired `ask` + `gate-dispatch:held-one-way` rows; `inspectKit` skips transcript scanning (`includeApprovalTotals: false`), cutting `tedy inspect` from ~10s to ~210ms.
   - `scanModuleAndContractEdges` indexes `bin/*.mjs`, dynamic `import("...")` calls, and `plugin/lib/` script-name dispatch targets.
4. **Due-filtered `pending` queue, dirty/detached worktree checks, and validated session handoff (`plugin/lib/pending.mjs`, `plugin/lib/handoff.mjs`, `plugin/scripts/handoff.mjs`).**
   - `waitingText` separates future-dated follow-ups (`due > today`) from immediate waiting items (shown with `--all` / `includeScheduled: true`) and reports secondary dirty or detached worktrees.
   - `plugin/lib/handoff.mjs` creates and lints `plans/drafts/handoff-*.md` enforcing 5 non-empty sections (`Settled Decisions`, `Tried and Failed`, `Live Git and PR State`, `First Safe Step`, `Artifact Pointers`) and rejecting unredacted `secretShaped()` lines.
5. **Skill diet across tight `SKILL.md` files (`plugin/skills/{pm,review-pr,dev}/SKILL.md` and `references/anti-rationalization.md`).**
   - Moves inline `## Anti-rationalization` tables into on-demand `references/anti-rationalization.md` files, restoring `~1,000` characters of headroom on `pm`, `review-pr`, and `dev`.
   - **Kill criterion:** If `tedy kb`, `tedy handoff`, or `tedy sync --check` sees zero invocations or catches zero drift/retrieval issues across 30 days of active kit and project sessions, fold unused subcommands back into `kit-ctl.mjs`.

## Consequences

- Fresh machines and forks bootstrap cleanly in one command (`node bin/tedy.mjs init`) with full `agent-core.md` rules, SHA256 drift detection, and ~210ms inspection.
- Agents query 740+ cards, notes, ADRs, specs, and agenda rows in bilingual English/Vietnamese under `<2 KB` output instead of reading `713 KB` index files, with zero npm packages and zero background daemons.

## Prior art

- tobi/qmd (MIT, studied 2026-12-05, via github)
  - card: tobi-qmd
  - https://github.com/tobi/qmd/blob/8be0c42395c02ff73bce6d6c2e67d7905b0a771c/src/store.ts#L1090-L1093 "CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5("
  - https://github.com/tobi/qmd/issues/1145 "strips a single diacritic"
  - Lesson: a derived local SQLite FTS5 `bm25()` index over Git-tracked Markdown outperforms background vector daemons, provided `remove_diacritics 2` and `đ -> d` folding are applied for Vietnamese queries.
  - Taken: `plugin/lib/kb-search.mjs` (`tedy kb search|agenda|stats|rebuild`) on built-in `node:sqlite`.
- twpayne/chezmoi (MIT, studied 2026-12-05, via github)
  - card: chezmoi
  - https://github.com/twpayne/chezmoi/blob/f887d2a3a8094101d73089668dcfc241a101d40b/internal/chezmoi/targetstateentry.go#L233-L237 "if actualContentsSHA256 == contentsSHA256 {"
  - Lesson: comparing target-state SHA256 hashes against persisted state detects manual host edits and missing links cleanly without brittle nested symlink farms.
  - Taken: `computeTargetHashes`, `saveTargetHashes`, and `verifyTargetSync` in `plugin/lib/host-sync.mjs`.
- agentskills/agentskills (Apache-2.0, studied 2026-12-05, via github)
  - card: agentskills
  - https://github.com/agentskills/agentskills/blob/83021e2be457a9b6679148719c1f6074f0ad975e/skills-ref/src/skills_ref/validator.py#L10-L22 "MAX_DESCRIPTION_LENGTH = 1024"
  - Lesson: portable skills keep `SKILL.md` compact with ample headroom and move reference tables into on-demand `references/` files.
  - Taken: `references/anti-rationalization.md` split across `pm`, `review-pr`, and `dev`.
- block/goose (Apache-2.0, studied 2026-12-05, via github)
  - card: goose
  - https://github.com/block/goose/blob/fa09753f35bfbfc42686c79b2f7e59268ceb9e56/crates/goose/src/acp/handoff.rs#L33-L38 "pub(crate) fn memo_token_budget(context_limit: usize, current_prompt_tokens: usize) -> usize {"
  - Lesson: structured, bounded continuation artifacts with explicit state pointers outperform raw transcript replay or observer daemons across session resets.
  - Taken: `plugin/lib/handoff.mjs` (`tedy handoff create|check|list`) with 5 mandatory sections and secret scanning.
- Reddit r/ClaudeCode memory survey (public post, studied 2026-12-05, via reddit)
  - https://www.reddit.com/r/ClaudeCode/comments/1x4xvpm/which_memory_toolplugin_you_used_for_cc/ "I have project documentation and ban claude from using memory"
  - Lesson: practitioners reject automatic background memory plugins in favor of explicit, human-gated Markdown documentation with fast search.
  - Taken: zero-daemon Markdown authority paired with derived `node:sqlite` FTS5 indexing in `plugin/lib/kb-search.mjs`.
sweep-receipt: sha256:4979cec68c1305d48acff2e116e5f7972eda5d6d47e82d311ac8ac19475a15dc (github, x:need_login, reddit:timeout, web, youtube, last30days, hn, arxiv, openalex, feeds, 80 hits)

position: learning-loop conforms
