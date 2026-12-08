# 0088: Guided PR Review Chapters, zero-drop BE-to-FE DTO parity, interactive `:::question` Decision Canvas, Architecture Health Scorecard, and FE/review craft upgrades

Status: accepted 2026-12-08 (user decision: approved 4-release vertically-integrated three-layer architecture plan `v0.59.0`–`v0.62.0` keeping 9 inline skills and `1 task = 1 branch = 1 PR`; Release 3 `v0.61.0` closes the two silent BE-to-FE HTML data drops in `kit-graph.mjs` and `studio-render.mjs`, upgrades `domain-context.mjs` with `readingOrder`, `removedStillReferenced`, `killList`, and explicit `truncation` counters, upgrades `review-precision.mjs` with `parseReviewerRetracted` and `formatRetractedAppendix`, upgrades all three static HTML surfaces to 15-second comprehension with 4-state Git Freshness banners and WCAG 2.2 AA verification, and adds 5-Mode UI Surface Classifier + 6-State UI Matrix, Store Side-Effect Map, internal 4-part review findings + `Retracted:` appendix, and ASCII diff-sketch + `Merge Danger` PR notes). Extends [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md), [ADR 0070](0070-four-layer-adr-lineage-surface-overlap-and-string-contract-impact-graph.md), [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md), [ADR 0079](0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md), and [ADR 0086](0086-three-layer-architecture-spine-writing-craft-and-proportional-density.md).

## Context

Forensic inspection of `tedy-kit`'s Layer 2 (BE) engines and Layer 3 (FE) HTML/craft surfaces exposed two silent BE-to-FE DTO data drops plus four frontend and review-comprehension gaps:

1. **Silent BE-to-FE data drops in both static HTML viewers:**
   - `buildKitGraph()` (`plugin/lib/kit-graph.mjs:462-470`) omitted `cyclicModuleComponents`, `moduleBoundaryErrors`, and `moduleConcentrationMetrics` from `docs/kit-graph.json`, leaving `plugin/lib/kit-graph-html.mjs` with zero architectural health scorecard and zero git freshness indicator.
   - `renderPrRiskMapHtml()` (`plugin/lib/studio-render.mjs:832-840`) filtered `contextPack.neighbors` down to `relation === "caller"` only and discarded every `feeder` neighbor and every `preview` (`compactSignaturePreview`) that `domain-context.mjs` had already computed.
2. **PR diff context lacked 15-second reading order, dead-export tracking, and truncation honesty:** `plugin/lib/domain-context.mjs` returned only code files without an ordered chapter plan covering 100% of changed files, without isolating removed base exports still referenced in `head`, without listing skipped non-logic artifacts (`Kill List`), and without reporting exact cap/truncation counts.
3. **Decision Canvas and reviewer disproof lacked interactive ergonomics and audit trails:** `studio-render.mjs` Decision Canvas had no embedded `:::question` cards, sticky H1–H3 TOC with annotation counts, `Rendered`/`Stacked`/`Clean` mode switching, `Alt+1..9` / `J`/`K` / `Esc` shortcuts, or Light/Dark toggle; and `review-precision.mjs` auto-retracted quote/duplicate failures without parsing or formatting reviewer-authored `Retracted:` disproof cards.
4. **Frontend and review craft references missed four high-leverage checklists:** `ui-craft.md` lacked a 5-Mode UI Surface Classifier and `Permission` state in its state matrix; `stack-checks.md` lacked a Store Side-Effect Map (`DANGEROUS RESETS`) for Sequential Undo and `useEffect` Interference; `draft-format.md` lacked an internal `1..N` 4-part report + `Retracted:` appendix; and `opening-the-pr.md` lacked optional ASCII diff-sketches and a one-line `Merge Danger` callout.

## Decision

Deliver Release 3 (`v0.61.0`) as a coordinated three-layer vertical slice keeping `0` npm runtime dependencies, `47` top-level CLIs, `0` SCC cycles, and `9` inline skills (`dev`, `review-pr`, `pm <= 8,100` chars):

1. **Layer 1 · Infra (`docs/specs/three-layer-architecture.md`, `docs/specs/roles.md`, `docs/specs/extensibility.md`, `docs/kit-graph.json`, `plugin/tests/v061-visual-zero-drop-dto-and-fe-craft.test.mjs`):**
   - Lock mechanical zero-drop BE-to-FE DTO parity in `plugin/tests/v061-visual-zero-drop-dto-and-fe-craft.test.mjs` verifying that every `health` field from `kit-graph.mjs` appears in `kit-graph-html.mjs` and every `neighbors` (`caller` + `feeder` + `preview`), `readingOrder`, `removedStillReferenced`, `killList`, `truncation`, and `uncertainties` field from `domain-context.mjs` appears in `studio-render.mjs` with zero `SAFE`/`LOW RISK`/`MERGEABLE` verdict stamps.
   - Verify all three generated static HTML views (`pr-risk-map.html`, `decision-canvas.html`, `kit-map.html`) mechanically via live headless Chrome `ui-layout-check.mjs` across `1280x800` and `390x844` viewports for WCAG 2.2 AA compliance (contrast, tap targets, overflow, accessible names, heading hierarchy, and Tab focus).
2. **Layer 2 · BE (`plugin/lib/kit-graph.mjs`, `plugin/lib/kit-ctl.mjs`, `plugin/lib/domain-context.mjs`, `plugin/lib/review-precision.mjs`, `plugin/lib/domain-check.mjs`, `plugin/lib/studio.mjs`):**
   - Add deterministic `health: { cycles, boundaries, concentration: { totalModules, sharedKernelExemptCount, hotspots } }` to `buildKitGraph()` in `plugin/lib/kit-graph.mjs` (preserving byte-for-byte determinism of `docs/kit-graph.json`), and export `collectGitFreshness(repo, { expectedHead, scopePath })` computing the 4-state git freshness status (`fresh` | `dirty` | `stale` | `unknown`) at render time for `kit-ctl.mjs map-html` and `studio.mjs risk-map` without adding new module-hotspot edges.
   - Upgrade `buildDiffContextPack()` in `plugin/lib/domain-context.mjs` to emit `allChangedFiles`, fail-closed 4-chapter `readingOrder` (`loc * (1 + log2(1 + fanIn))` covering 100% of changed files), `removedStillReferenced` (prioritizing deleted base exports before symbol scan caps), `killList` (non-logic skipped files + dead-boundary warnings), explicit `truncation` counts, and full `neighbors` (`caller` + `feeder` + `preview`).
   - Add `parseReviewerRetracted()` and `formatRetractedAppendix()` in `plugin/lib/review-precision.mjs` (re-exported via `plugin/lib/domain-check.mjs`), excluding `Retracted:` sections from active finding parsing and exposing `manualRetracted` + `retractedAppendix` from `verifyReviewerFindings()`.
3. **Layer 3 · FE (`plugin/lib/studio-render.mjs`, `plugin/lib/kit-graph-html.mjs`, `plugin/shared/ui-craft.md`, `plugin/shared/reviewer-reply.md`, `plugin/skills/review-pr/SKILL.md`, `plugin/skills/review-pr/references/stack-checks.md`, `plugin/skills/review-pr/references/draft-format.md`, `plugin/skills/dev/references/opening-the-pr.md`):**
   - Upgrade `renderPrRiskMapHtml()` to **Guided PR Review Chapters**: 4-state Git Freshness Banner, 3-Question 15-second overview strip, 100%-coverage chapters with `Reviewed` checkboxes, clickable `#diff-<sha256(path)>R<line>` GitHub diff links, zero-drop `caller` + `feeder` neighbors with `<pre>` signature previews, `Removed Symbols Still Referenced`, `Kill List`, explicit truncation banner, Light/Dark toggle, and strict `"Human Review Required"` framing (never `SAFE` / `LOW RISK` / `MERGEABLE`).
   - Upgrade `parseMarkdownBlocks()` and `renderDecisionCanvasHtml()` with `:::question` interactive option cards exporting into Copy Markdown Feedback, sticky H1–H3 TOC with live annotation counts and `Alt+1..9` chips, `Rendered`/`Stacked`/`Clean` mode toggle, `+N / ~M / -K` diff counter, `J`/`K`/`Enter`/`Esc` keyboard navigation, `720px` reading measure, and Light/Dark toggle.
   - Upgrade `renderKitMapHtml()` with a top 4-state Git Freshness Banner, Architecture Health Scorecard, `"Health & Hotspots"` tab rendering every cycle, boundary error, and hotspot module, Light/Dark toggle, and full WCAG 2.2 AA accessibility.
   - Upgrade `plugin/shared/ui-craft.md` (5-Mode UI Surface Classifier + 6-State UI Matrix including `Permission`), `plugin/skills/review-pr/references/stack-checks.md` (Store Side-Effect Map catching Sequential Undo & `useEffect` Interference), `plugin/skills/review-pr/references/draft-format.md` (internal `1..N` 4-part cards + `Retracted:` appendix + `Kill List`), and `plugin/skills/dev/references/opening-the-pr.md` (optional ASCII diff-sketch + `Merge Danger`).

## Prior art

- backnotprop/plannotator (MIT OR Apache-2.0, studied 2026-12-06, via github)
  - card: backnotprop-plannotator
  - https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."
  - Lesson: guided review chapters covering 100% of changed files and interactive decision cards work reliably over `file://` without background servers when generated once into self-contained static HTML.
  - Taken: Guided PR Review Chapters and interactive `:::question` Decision Canvas with sticky H1–H3 TOC (`Alt+1..9`), `Rendered`/`Stacked`/`Clean` modes, and `J`/`K`/`Esc` navigation in `plugin/lib/studio-render.mjs`.
- tirth8205/code-review-graph (MIT, studied 2026-12-06, via github)
  - card: tirth8205-code-review-graph
  - https://github.com/tirth8205/code-review-graph/blob/bbdda4b9e4b4818a9f04d7ef96ac0e50da13f208/evaluate/results/fastapi_token_efficiency_2026-05-25.csv#L2 "Fix typo for client_secret in OAuth2 form docstrings,1,6045,299,195653,0.0,0.0"
  - Lesson: diff-scoped static analysis beats whole-graph dumps on token budget, provided removed base exports, callers, feeders, signature previews, and cap truncation counts are preserved end-to-end instead of dropped silently.
  - Taken: `readingOrder`, `removedStillReferenced`, `killList`, explicit `truncation` counters, and zero-drop `caller`/`feeder` signature previews in `plugin/lib/domain-context.mjs` and `plugin/lib/studio-render.mjs`.
- BridgLabs/opencodereview (PolyForm-Small-Business-1.0.0, studied 2026-11-05, via github)
  - card: bridglabs-opencodereview
  - https://github.com/BridgLabs/opencodereview/blob/1a47d4f35f3f87acdd5dd4e1767477628dd27a25/REVIEW.md#L19 "a review with a dropped point is never treated as clean"
  - Lesson: review tooling must never emit auto-approval verdicts (`SAFE`, `LOW RISK`, `MERGEABLE`) or hide dropped/skipped items when human judgment and non-logic exclusions govern merge safety.
  - Taken: strict `"Human Review Required"` framing (banning `SAFE`/`LOW RISK`/`MERGEABLE` stamps), explicit `Kill List (Skipped Non-Logic)`, and truncation disclosure in `plugin/lib/studio-render.mjs`.
- elementalsouls/Claude-BugHunter (MIT, studied 2026-12-01, via github)
  - card: elementalsouls-claude-bughunter
  - https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/triage-validation/SKILL.md#L331 "Document the retraction in the report's appendix."
  - https://github.com/elementalsouls/Claude-BugHunter/blob/08e7a233aef636d778555076f339270dd8f86928/skills/triage-validation/SKILL.md#L340 "**Why it looked like a bug:**"
  - Lesson: keeping an explicit retraction appendix (`Original signal` / `Disproving evidence` / `Why it looked real`) prevents silent deletion of dropped findings and stops later lenses from re-triggering the same false positive.
  - Taken: `parseReviewerRetracted` and `formatRetractedAppendix` in `plugin/lib/review-precision.mjs` paired with internal `1..N` 4-part review cards and `## Retracted / Disproved Leads` in `plugin/skills/review-pr/references/draft-format.md`.
- W3C WCAG 2.2 Specification (W3C Recommendation, studied 2026-12-07, via web)
  - https://www.w3.org/TR/WCAG22/ "The visual presentation of text and images of text has a contrast ratio of at least 4.5:1"
  - Lesson: static developer review tools need `>= 4.5:1` text contrast, `>= 24x24px` interactive targets, accessible names, and zero horizontal overflow across desktop and mobile viewports.
  - Taken: WCAG 2.2 AA dark/light palette, accessible controls, and live headless Chrome `ui-layout-check.mjs` checks across `plugin/lib/kit-graph-html.mjs`, `plugin/lib/studio-render.mjs`, and `plugin/tests/v061-visual-zero-drop-dto-and-fe-craft.test.mjs`.
no social prior art: 2026-12-08 reddit: "guided PR review chapters diff anchor reading order decision canvas architecture scorecard store side effect map"; youtube: "guided PR review chapters diff anchor reading order decision canvas architecture scorecard store side effect map"
sweep-receipt: sha256:4568092a95f8395891c46fc842d2a773dea0c4bf6360c634a0b36de886cea4f3 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 69 hits)

position: none (closes silent BE-to-FE HTML DTO drops and upgrades static HTML visual surfaces and on-demand FE/review craft docs without adding top-level CLIs, skills, daemons, or npm runtime dependencies)

## Considered and rejected

- **Embedding volatile git `freshness` inside committed `docs/kit-graph.json`:** Rejected because `scripts/kit-ctl.mjs check` compares committed `docs/kit-graph.json` byte-for-byte against `buildKitGraph(repo)`; keeping `health` deterministic inside `kit-graph.json` while computing `collectGitFreshness` at HTML render time preserves determinism without losing staleness visibility.
- **Emitting numeric risk scores with `SAFE` / `LOW RISK` / `MERGEABLE` verdict badges on PR Risk Map HTML:** Rejected because static diff scanners cannot prove behavioral or PRD correctness; showing ordered reading chapters, blast radius, and `"Human Review Required"` keeps judgment with the engineer.

## Consequences and kill criterion

- Both silent BE-to-FE data drops in `kit-graph.mjs` and `studio-render.mjs` are permanently eliminated and guarded by mechanical parity tests plus live headless Chrome WCAG 2.2 AA audits on desktop and mobile viewports.
- `studio.mjs` stays at `12` local imports (`< 14` hotspot threshold) by reusing `collectGitFreshness` through `kit-ctl.mjs`, keeping `CORE_MODULE_HOTSPOT_BASELINE`, `0` SCC cycles, `47` top-level CLIs, `9` skills, and `0` npm runtime dependencies unchanged.
- **Kill / revisit criterion:** If `:::question` Decision Canvas blocks, Guided PR Review Chapters, or the Architecture Explorer Health Scorecard see zero usage across 60 days of active sessions, or if chapter ordering consistently buries true defects below wiring files, simplify back to a flat sorted file list while preserving the zero-drop BE-to-FE DTO parity tests.
