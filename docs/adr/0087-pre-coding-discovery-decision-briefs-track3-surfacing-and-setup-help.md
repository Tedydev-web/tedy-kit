# 0087: Pre-coding discovery & elicitation, `D<N>` decision briefs, `/aside` & `/wait-what`, visible prior rulings, Track 3 surfacing, and read-only `/tedy:setup help`

Status: accepted 2026-12-08 (user decision: approved 4-release vertically-integrated three-layer architecture plan `v0.59.0`–`v0.62.0` keeping 9 inline skills and `1 task = 1 branch = 1 PR`; Release 2 `v0.60.0` closes pre-coding discovery/elicitation gaps, tightens `dev`/`review-pr`/`pm` manifest caps to `8,100` chars and expands bilingual routing coverage to `31` cases, surfaces `Prior ruling applied:` in calibration output and read-only `tedy help --live` for `/tedy:setup help [question]`, adds `D<N>` Decision Brief Cards + `/aside`/`/wait-what` escape hatches, adds 4-field `dev` intent playback + `## Review Focus`, and surfaces all 7 passive Track 3 craft assets). Extends [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md), [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md), and [ADR 0086](0086-three-layer-architecture-spine-writing-craft-and-proportional-density.md).

## Context

Even after Release 1 (`v0.59.0`) established the `Infra <-> BE <-> FE` spine and writing craft, four high-friction human-layer gaps remained across daily work:

1. **No structured pre-coding discovery or requirements-elicitation playbook:** Users wanting to brainstorm, grill a design, pressure-test ambiguities, or rewrite fuzzy requirements into testable EARS clauses had no single-owner on-demand reference, while `dev` jumped into edits without a compact 4-field intent playback or a `## Review Focus` list pinning spec-silent edge cases to red->green tests.
2. **Decision questions and mid-task detours lacked crisp ergonomics:** `decision-points.md` lacked structured `D<N>` Decision Brief Cards (`Stakes if wrong`, parallel `human / AI` effort, standalone `?`, verb-led options, `old -> new` diff on re-staging) and lightweight read-only escape hatches (`/aside`, `/wait-what`) for side questions or re-orientation without losing active branch/task state.
3. **Seven Track 3 craft assets sat passive or silent:** `review-calibration.mjs` applied prior rulings without emitting a visible `Prior ruling applied: <title> (<date>)` line; `Expand–Contract` and `Idempotency Key` were locked inside `fintech-ledger` / `multi-team` instead of also applying to `web2`; `Error & Rescue Map`, `Design It Twice`, `4 Scope Postures`, `root-cause-debug.md` escalation, and `to-questionnaire` lacked explicit daily workflow triggers.
4. **No read-only live help router and no manifest-enforced `8,100`-char tight-skill cap:** Users asking how kit workflows, gates, or maps work in the current workspace had no `/tedy:setup help [question]` read-only path backed by live profile/map state, and the `8,100`-char budget for `dev`, `review-pr`, and `pm` lived only in individual test files rather than `kit.manifest.json`.

## Decision

Deliver Release 2 (`v0.60.0`) as a coordinated three-layer vertical slice keeping `0` npm runtime dependencies, `47` top-level CLIs, `0` SCC cycles, and `9` inline skills:

1. **Layer 1 · Infra (`kit.manifest.json`, `plugin/lib/verified-eval.mjs`, `docs/specs/three-layer-architecture.md`, `docs/specs/roles.md`, `docs/specs/research-governance.md`):**
   - Lower `capChars` in `kit.manifest.json` from `9000` to `8100` for `dev`, `review-pr`, and `pm` so `scripts/kit-ctl.mjs check` enforces the tight-skill ceiling mechanically.
   - Expand `ROUTING_CASES` and `VI_ROUTING_CONCEPTS` in `plugin/lib/verified-eval.mjs` to `31` bilingual EN/VI cases (`22` positive + `9` negative), locking zero routing collision for pre-coding discovery (`advisor`) and live help (`setup`).
2. **Layer 2 · BE (`plugin/lib/review-calibration.mjs`, `plugin/lib/review-calibration-settled.mjs`, `plugin/lib/tedy-cli.mjs`):**
   - Export `formatPriorRulingApplied(item)` (`Prior ruling applied: <title> (<date>)`) from `plugin/lib/review-calibration.mjs`, emitting it solely for settled `decision`/`dismissal` rulings (never stack `lesson` items) on direct diff matches and on `live` source-verified matches in `plugin/lib/review-calibration-settled.mjs` without altering existing `^live:` line formats or `matchCalibration(...).text`.
   - Export `buildLiveHelpSnapshot` and add `tedy help --live [--json]` (strictly read-only under `TEDY_PURE_READ_TOP`) in `plugin/lib/tedy-cli.mjs` reporting plugin version, fail-closed effective profile settings (mirroring `ALL_GATES_ON` / `strict` when `config.json` is missing alongside `rules.md` or unreadable), error-safe project map summary, Antigravity-aware setup command hint, and installed skills.
3. **Layer 3 · FE (`plugin/skills/advisor/references/discovery-and-elicitation.md`, `plugin/skills/dev/references/pre-build-and-focus.md`, `plugin/shared/decision-points.md`, `plugin/shared/domain-overlays.md`, `plugin/shared/standing-decisions.md`, `plugin/shared/reconcile-flow.md`, `plugin/shared/scripted-checks.md`, `plugin/agents/reviewer.md`, `plugin/skills/review-pr/references/stack-checks.md`, `plugin/skills/dev/SKILL.md`, `plugin/skills/dev/references/anti-rationalization.md`, `plugin/skills/advisor/SKILL.md`, `plugin/skills/setup/SKILL.md`):**
   - Add on-demand `plugin/skills/advisor/references/discovery-and-elicitation.md` (`0` idle tokens) covering Explore Stance, `interview-me`/`brainstorming` mechanics (`Open before options`, `Want vs Should Want`, `HYPOTHESIS + CONFIDENCE %`, `Q + GUESS`, 6-line Statement of Intent with `Out of scope`, `Play It Back`, `Builder Check`), 1-page throwaway proposals, `Design It Twice`, `4 Scope Postures`, 18 Advanced Elicitation moves, 10-category ambiguity scan + `to-questionnaire` handoff, 6 EARS requirement patterns, and 3-tier OKR alignment, routed from `plugin/skills/advisor/SKILL.md`.
   - Upgrade `plugin/shared/decision-points.md` with `D<N>` Decision Brief Cards, `old -> new` re-staging deltas, `/aside`, and 7-line plain-language `/wait-what` re-pitch in project terms.
   - Add `plugin/skills/dev/references/pre-build-and-focus.md` (wired from `plugin/skills/dev/SKILL.md` step 4 while keeping `dev/SKILL.md <= 8,100` chars) for 4-field session-start intent playback, `## Review Focus` (up to 5 spec-silent edge cases pinned to red->green tests), Error & Rescue Map, Design It Twice, baseline `web2` Expand–Contract + Idempotency Key (`plugin/shared/domain-overlays.md` wired across `reviewer.md`, `stack-checks.md`, `scripted-checks.md`), and mandatory `root-cause-debug.md` round-2 escalation.
   - Surface `Prior ruling applied:` for both diff and source matches across `plugin/shared/standing-decisions.md`, `plugin/skills/review-pr/references/stack-checks.md`, and `plugin/agents/reviewer.md`; surface `to-questionnaire` on >=3 ambiguities in `plugin/shared/reconcile-flow.md`; and add read-only `help [question]` mode to `plugin/skills/setup/SKILL.md` backed by `tedy.mjs help --live --json`.
   - Lock all three layers and cross-host Antigravity compilation in `plugin/tests/v060-discovery-decision-briefs-and-help.test.mjs`.

## Prior art

- obra/superpowers (MIT, studied 2026-12-01, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/writing-plans/SKILL.md#L84 "its silence on an input is not permission for that input to"
  - Lesson: implementers repeatedly ship the same crash on inputs a spec implied without naming; listing spec-silent edge cases under `## Review Focus` and pinning each to a red->green test catches them before review.
  - Taken: `## Review Focus` (up to 5 spec-silent edge cases) in `plugin/skills/dev/references/pre-build-and-focus.md` and `plugin/skills/dev/references/anti-rationalization.md`.
- bmad-code-org/BMAD-METHOD (MIT, studied 2026-12-04, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmad-toolsmith/SKILL.md#L49-L50 "Nothing is built or changed until the user has approved a Smithy execution plan."
  - Lesson: separating pre-coding discovery and structured adversarial elicitation from execution keeps compact router skills lean while preventing premature implementation.
  - Taken: on-demand `plugin/skills/advisor/references/discovery-and-elicitation.md` (18 Advanced Elicitation moves, 1-page throwaway proposal, Explore Stance) routed from `plugin/skills/advisor/SKILL.md`.
- github/spec-kit (MIT, studied 2026-11-16, via github)
  - card: github-spec-kit
  - https://github.com/github/spec-kit/blob/2ee2b1e8005905db05f5717300a469b3068b908f/docs/presets/overview.md#L6 "Extensions add capabilities; presets change how existing"
  - Lesson: separating core invariant contracts from domain/profile overlays lets baseline engineering rules apply universally while domain packs layer stricter checks on top.
  - Taken: baseline `web2` Expand–Contract and Idempotency Key section (`## 0`) in `plugin/shared/domain-overlays.md`.
- Conversational Coding Guided Discovery Facilitator Guide (community documentation, studied 2026-12-08, via web)
  - https://www.conversationalcoding.dev/engineering-with-ai-harness/docs/guided-discovery-facilitator-guide/ "Do not rush ambiguity into a clean-looking answer."
  - Lesson: pre-coding discovery must keep observed code, intended requirements, and unknown hypotheses distinct and read back intent before locking plans.
  - Taken: Explore Stance non-code boundary, 10-category ambiguity scan, EARS requirement templates in `plugin/skills/advisor/references/discovery-and-elicitation.md`, and 4-field intent playback in `plugin/skills/dev/references/pre-build-and-focus.md`.
no social prior art: 2026-12-08 reddit: "pre-coding discovery elicitation EARS requirements decision brief cards aside wait-what routing help"; youtube: "pre-coding discovery elicitation EARS requirements decision brief cards aside wait-what routing help"
sweep-receipt: sha256:dcc8b170defad31070ae8fb1b20b13a9f548bd523b244d09a0c74e40384ca1d6 (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 67 hits)

position: none (adds on-demand discovery/pre-build references, visible prior-ruling output, read-only live help snapshot, and tighter manifest skill budgets with zero new top-level skills or CLIs)

## Considered and rejected

- **Adding standalone `/tedy:brainstorm`, `/tedy:grill`, `/tedy:aside`, and `/tedy:help` top-level skills:** Rejected per user decision to keep `9` inline skills; folding discovery into `advisor`, escape hatches into `decision-points.md`, and live help into `setup` avoids idle token bloat and lexical routing collisions.
- **Emitting `Prior ruling applied:` for diff-matched items that still hold unverified PRD/Figma pins:** Rejected; pinned rulings must first verify pin freshness via `review-calibration.mjs match --source` before claiming application, preventing stale decisions from firing silently.

## Consequences and kill criterion

- **Zero skill/CLI sprawl:** `kit.manifest.json` stays at `9` inline skills (`dev`, `review-pr`, and `pm` mechanically locked at `<= 8,100` chars) and `47` top-level CLIs with `0` npm runtime dependencies; `discovery-and-elicitation.md` and `pre-build-and-focus.md` add `0` idle tokens until loaded.
- **Kill / revisit criterion:** If `discovery-and-elicitation.md`, `pre-build-and-focus.md`, or `/tedy:setup help` sees zero real invocations across 60 days of active sessions, or if `D<N>` brief cards add friction to routine binary decisions, fold the unused moves back into `system-and-role-design.md` and keep `D<N>` restricted strictly to `Full`-depth decisions.
