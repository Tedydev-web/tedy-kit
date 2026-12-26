# 0085: Surface daily user-facing UX capabilities across role skills (`domain-check`, visual PR Risk Map, `--tma` WCAG 2.2 AA auditing, session search/handoff continuity, and `>50 KB` PRD sharding)

Status: accepted 2026-12-08 (user decision: wire three already-built capabilities directly onto the surface of daily `SKILL.md` skills, subagents, and shared capability pages—universal `domain-check` + visual `studio.mjs risk-map` with inline `html_preview`/`html_render`, automatic `ui-layout-check.mjs --tma --json` WCAG 2.2 AA auditing in QA runs, and `tedy.mjs session search` + `handoff.mjs` continuity plus `prd-section.mjs shard`—with zero new underground libraries, gates, or CLIs and every `SKILL.md` strictly under `9,000` characters). Extends [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md), [ADR 0073](0073-domain-and-topology-diff-scanner-headless-cdp-ui-layout-verifier-lazy-craft-pages-and-clean-room-eval-isolation.md), [ADR 0079](0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md), and [ADR 0083](0083-track6-pr-safety-prd-sharding-wcag-hitl-wizard-and-eval-hardening.md). Extended by [ADR 0086](0086-three-layer-architecture-spine-writing-craft-and-proportional-density.md) (three-layer `Infra <-> BE <-> FE` contract spine, `writing-craft.md`, proportional density, and `UNVERIFIED:` compaction/handoff preservation) and [ADR 0087](0087-pre-coding-discovery-decision-briefs-track3-surfacing-and-setup-help.md) (surfacing all 7 passive Track 3 craft assets, `Prior ruling applied:` output, `dev` pre-build intent + `## Review Focus`, and read-only `/tedy:setup help`). Amended by [ADR 0126](0126-the-tester-measures-the-screen-it-has-open-and-a-result-no-picture-can-show-is-cited-as-text.md).

## Context

An audit of `tedy-kit v0.57.1` revealed that high-value user-facing capabilities built across `v0.46.0`–`v0.56.0` existed cleanly in `plugin/lib/` and `plugin/scripts/` yet were barely surfaced in daily role workflows (`plugin/skills/{dev,review-pr,tester,reconcile}/SKILL.md` and `plugin/agents/{reviewer,test-runner}.md`):

1. **Static diff security scanning and visual PR Risk Maps were hidden behind non-default flags or absent from skills.** `plugin/shared/scripted-checks.md`, `plugin/skills/review-pr/references/stack-checks.md`, and `plugin/agents/reviewer.md` gated `domain-check.mjs scan` behind non-`web2` `domain_profile` or `multi-team` maps, skipping the 12 default-`web2` static stack rules (web2/API/TMA/workflow/config-weakening, with the 13th `optional-fact-default-guard` rule reserved for high-risk profiles) on standard repositories. Meanwhile `studio.mjs risk-map` had zero references across `plugin/skills/`, leaving reviewers and authors with wall-of-text reports instead of a 15-second visual diff-risk and blast-radius overview.
2. **Automated WCAG 2.2 AA and `--tma` mobile/Telegram Mini App layout checks were not wired into QA execution.** `plugin/agents/test-runner.md` and `plugin/skills/tester/SKILL.md` had zero invocations of `ui-layout-check.mjs` or `--tma`, so `44x44px` touch targets, `<8px` target crowding, `oklch` contrast regressions, unlabeled controls, duplicate IDs, and real `Tab` focus/keyboard traps were missed during live app runs unless invoked manually.
3. **Cross-session continuity and large-PRD lossless sharding were absent from daily skill entrypoints.** `tedy.mjs session search`, `handoff.mjs create|check|list`, `mergeStateStatus`/`isCrossRepository` PR readiness flags, and `prd-section.mjs shard` (`>50 KB` local specs) had zero references in `dev`, `review-pr`, `tester`, `reconcile`, or `reviewer.md`.

## Decision

Wire all three capability clusters directly into the existing daily skills, subagents, and shared single-owner capability pages while adding **zero** new underground modules, gates, or CLIs (`47` top-level CLIs, `0` npm runtime dependencies, `0` SCC cycles, and every `SKILL.md <= 9,000` characters):

1. **Universal `domain-check` + Visual PR Risk Map (`plugin/shared/scripted-checks.md`, `plugin/shared/decision-points.md`, `plugin/skills/review-pr/references/stack-checks.md`, `plugin/agents/reviewer.md`, `plugin/skills/review-pr/SKILL.md`, `plugin/skills/dev/SKILL.md`):**
   - Run `node <plugin>/scripts/domain-check.mjs scan --base <base> --head <head>` unconditionally across `/tedy:dev` verify (`scripted-checks.md`), `/tedy:review-pr` pre-pass (`stack-checks.md`), and `tedy:reviewer` (`bugs` and `standards` lenses), loading `<plugin>/shared/domain-overlays.md` whenever `domain_profile` is beyond `web2` or `topology: "multi-team"`.
   - Extend `/tedy:review-pr` step 2 `gh pr view --json` with `mergeStateStatus,isCrossRepository` to surface `BLOCKED`/`DIRTY`/`BEHIND` or cross-repo fork state in findings and replies.
   - Define the single-owner `Continuity and visual risk maps` protocol in `plugin/shared/decision-points.md` (already read in step 1 of every role skill) and wire concise triggers into `/tedy:dev` step 8 and `/tedy:review-pr` step 7 so changes crossing the lens threshold or returning `domain-check.mjs scan` hits run `node <plugin>/scripts/studio.mjs risk-map --repo <worktree|reviewed-repo>` (before removing the worktree in `/tedy:dev`, writing `--out <paths[0]>/plans/reports/` outside the worktree so `git status` stays clean, and to `<paths[0]>/plans/reports` for `readonly` repos in `/tedy:review-pr`), rendering inline when the host offers `html_preview` + `html_render` and linking the path otherwise while preserving `<= 8,100`-character headroom on tight `SKILL.md` files.
2. **Automatic WCAG 2.2 AA & `--tma` UI Layout Auditing (`plugin/shared/app-run.md`, `plugin/shared/ui-craft.md`, `plugin/agents/test-runner.md`, `plugin/skills/tester/SKILL.md`):**
   - Wire `node <plugin>/scripts/ui-layout-check.mjs <local-url> --width 1280 --height 800 --json` (plus `--width 390 --height 844 --tma --json` on mobile or Telegram Mini App screens) into `plugin/agents/test-runner.md` step 3, `plugin/shared/app-run.md`, `plugin/shared/ui-craft.md`, and `plugin/skills/tester/SKILL.md` steps 6 & 8 for routes reachable without sign-in/auth redirect (unauthenticated routes, local dev/mock views, or standalone HTML), recording every WCAG 2.2 AA / `oklch` contrast / `44x44px` tap-target / overflow / keyboard-trap violation as a `fail` item with screenshot evidence surfaced ahead of passes while explicitly skipping auth-gated or live `initData`-gated routes so the empty Chrome profile never hits or screenshots a sign-in redirect.
3. **Cross-Session Continuity & Lossless `>50 KB` PRD Sharding (`plugin/shared/decision-points.md`, `plugin/skills/{dev,review-pr,tester,reconcile}/SKILL.md`, `plugin/shared/source-access.md`, `plugin/agents/reviewer.md`):**
   - Wire `node <plugin>/scripts/tedy.mjs session search "<keywords>"`, `node <plugin>/scripts/handoff.mjs list` (`handoff.mjs check <file>` before use), and `node <plugin>/scripts/handoff.mjs create --slug <slug> --next "<step>"` once in `plugin/shared/decision-points.md` (ADR 0061 single-owner pattern) with concise resume/pause triggers in `/tedy:dev`, `/tedy:review-pr`, `/tedy:tester`, and `/tedy:reconcile`.
   - Wire `node <plugin>/scripts/prd-section.mjs shard <file>` into `plugin/shared/source-access.md` (delegated from `/tedy:reconcile`) and `plugin/agents/reviewer.md` (`prd-section.mjs find|index|shard`, already permitted by `CLI_CAPABILITIES["prd-section.mjs"].reviewerVerbs`) for `>50 KB` local spec files.
4. **Regression and Gate-Permission Parity (`plugin/tests/v058-surface-daily-ux-wiring.test.mjs`, `docs/specs/roles.md`):**
   - Mechanically verify every wired CLI command is permitted by its corresponding host gate (`reviewer-gate.mjs`, `tester-gate.mjs`, `review-run-gate.mjs`, `profile-guard-gate.mjs`), every `SKILL.md` stays `<= 9,000` characters, and compiled Antigravity bundles stay 100% cross-host pure.

## Prior art

- backnotprop/plannotator (MIT OR Apache-2.0, studied 2026-12-06, via github)
  - card: backnotprop-plannotator
  - https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."
  - Lesson: visual HTML review artifacts deliver high-bandwidth human comprehension only when wired directly into the review and delivery flow rather than left as standalone offline scripts.
  - Taken: automatic `studio.mjs risk-map` generation and host-aware inline `html_preview` + `html_render` wiring in `/tedy:review-pr` and `/tedy:dev`.
- block/goose (Apache-2.0, studied 2026-12-05, via github)
  - card: goose
  - https://github.com/block/goose/blob/fa09753f35bfbfc42686c79b2f7e59268ceb9e56/crates/goose/src/acp/handoff.rs#L33-L38 "pub(crate) fn memo_token_budget(context_limit: usize, current_prompt_tokens: usize) -> usize {"
  - Lesson: structured handoff and transcript lookup work only when triggered at the natural start and pause boundaries of daily tasks.
  - Taken: `tedy.mjs session search` + `handoff.mjs list|check|create` wired at step 1 and pause points of `/tedy:dev`, `/tedy:review-pr`, `/tedy:tester`, and `/tedy:reconcile`.
- bmad-code-org/BMAD-METHOD (MIT, studied 2026-12-04, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/AGENTS.md#L31 "Automated tests assert outcomes produced by deterministic code."
  - Lesson: deterministic verification scripts (`domain-check`, `ui-layout-check`, `prd-section shard`) eliminate silent blind spots when made default workflow steps rather than opt-in utilities.
  - Taken: unconditional `domain-check.mjs scan`, automatic `ui-layout-check.mjs --tma --json` in `test-runner.md`, and `prd-section.mjs shard` for `>50 KB` local specs.
- r/Frontend discussion on automated WCAG accessibility CI workflows (community post, studied 2026-12-07, via reddit)
  - https://www.reddit.com/r/Frontend/comments/1o7euvi/we_automated_our_accessibility_workflow_heres/ "We automated our accessibility workflow, here's what we did"
  - Lesson: live rendered DOM and keyboard accessibility checks catch real user-facing regressions when paired directly with QA screenshot evidence.
  - Taken: `ui-layout-check.mjs --tma --json` wired directly into `plugin/agents/test-runner.md` and `plugin/skills/tester/SKILL.md`.
sweep-receipt: sha256:9c2854cf2d1fefb60376af9597bf9bdca93ae5cc87e48f211798f8d9172f7878 (github, repo_issues, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 67 hits)

position: none (surfaces already-shipped deterministic CLIs across daily role skills and subagents with zero new runtime modules or gates; no standing private position page is contradicted)

## Considered and rejected

- **Adding new CLI commands, hooks, or a live dashboard server for UX surfacing:** Rejected; the user explicitly requested surfacing existing built capabilities directly in daily workflows with zero new underground infrastructure and zero idle token/runtime overhead.
- **Writing `studio.mjs risk-map` output inside `/tedy:dev`'s worktree:** Rejected; writing an untracked HTML file inside the worktree would violate Iron Law 5 / Rule 11 (`git status --porcelain` clean before push). Directing `--out` to `<paths[0]>/plans/reports/` keeps the worktree clean while preserving the report beside `dev-*.md`.

## Consequences and kill criterion

- **Zero underground growth:** `package.json` stays at **0** npm runtime dependencies, `kit.manifest.json` stays at **47** top-level CLIs, `MAX_KNOWN_SCC_CYCLES` stays at **0**, hook cold-start latency adds **0 ms**, and every `plugin/skills/*/SKILL.md` remains comfortably under **9,000** characters.
- **Immediate daily UX visibility:** Every `/tedy:dev`, `/tedy:review-pr`, `/tedy:tester`, and `/tedy:reconcile` session now automatically exercises static `domain-check`, visual PR Risk Maps, WCAG 2.2 AA / `--tma` layout verification, cross-session search/handoff continuity, and lossless `>50 KB` PRD sharding without requiring the user to memorize underground CLI flags.
- **Kill / revisit criterion:** If any newly wired skill instruction (`studio.mjs risk-map`, `ui-layout-check.mjs --tma`, `handoff.mjs create`, or `prd-section.mjs shard`) shows zero real invocations or causes repeated workflow friction across 60 days of active sessions, trim its trigger condition or remove the prompt line to reclaim `SKILL.md` headroom.
