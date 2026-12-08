# 0086: Three-layer architecture spine (`Infra <-> BE <-> FE`), `writing-craft.md` anti-AI-slop & Auto-Clarity, proportional density, and `UNVERIFIED:` compaction separation

Status: accepted 2026-12-08 (user decision: approve the four-release vertically-integrated three-layer architecture plan `v0.59.0`–`v0.62.0` keeping 9 inline skills and `1 task = 1 branch = 1 PR`, starting with Release 1 `v0.59.0` establishing the `Infra <-> BE <-> FE` contract spine, `UNVERIFIED:` compaction/handoff separation, calm local-preservation refusal messaging, low-false-positive AI-slop/curly-quote/hedge-verb draft linting, on-demand `plugin/shared/writing-craft.md`, and bounded `plugin/shared/agent-core.md` density and Simplicity ladder upgrades). Extends [ADR 0061](0061-each-capability-the-roles-share-has-one-owner-page.md), [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md), and [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md). Extended by [ADR 0087](0087-pre-coding-discovery-decision-briefs-track3-surfacing-and-setup-help.md) (Release 2 `v0.60.0`: tight-skill 8,100-char manifest caps, 31+ bilingual routing cases, visible `Prior ruling applied:` output, `tedy help --live`, `discovery-and-elicitation.md`, `D<N>` Decision Brief Cards, `/aside` & `/wait-what`, `dev` pre-build intent + `## Review Focus`, and surfacing all 7 passive Track 3 craft assets) and [ADR 0088](0088-guided-pr-chapters-zero-drop-dto-parity-decision-canvas-and-fe-craft.md) (Release 3 `v0.61.0`: Guided PR Review Chapters, zero-drop BE-to-FE DTO parity, `:::question` Decision Canvas, Architecture Health Scorecard, 4-state Git Freshness, and FE/review craft upgrades), and [ADR 0089](0089-ketchup-zero-llm-session-recap-honest-digest-triage-cockpit-and-synthesis.md) (Release 4 `v0.62.0`: `Ketchup` catch-up, zero-LLM `session recap|recent`, honest `Cost Data Quality` & `--compare` digest, triage Cockpit, multi-source synthesis, and ADR `0085–0089` kill criteria).

## Context

A dedicated upper-layer audit across all 30 external GitHub repositories plus local `AgentKit` (`31` sources, `2,102` lines of `file:line` dossiers) showed that roughly 90% of `v0.49`–`v0.58` work landed in underground plumbing while leaving the human-facing layer (`Layer 3 · FE`) under-distilled and weakly coupled to `Layer 1 · Infra` and `Layer 2 · BE`:

1. **No formal `Infra <-> BE <-> FE` contract spine:** Modules in `plugin/lib/` could drop or alter outputs without mechanical FE consumption checks, `PreCompact` carried settled decisions without separating `UNVERIFIED:` working hypotheses, and one-way gate holds omitted plain reassurance that local drafts and working-tree changes stayed untouched.
2. **Only 2% of `humanizer` and 0% of `caveman`/`ponytail`/`hermes` upper-layer communication craft had landed:** `plugin/lib/draft-lint.mjs` held only two chatbot-filler regex lines while missing curly quotes (`“`/`”`) that break verbatim UI/PRD quote matching, EN/VI staged openers, and vague hedge verbs (`could potentially`, `may allow`). `plugin/shared/agent-core.md` lacked proportional reply sizing, anti-replay bounded tool narration, `ponytail`'s 6-rung Simplicity ladder with a Never-Cut floor, and mandatory 1–2 line risk/skip closers; and no on-demand `writing-craft.md` codified English + Vietnamese anti-AI-slop rules, 7-case Auto-Clarity stop rules, or `style/*.md` precedence.

## Decision

Deliver Release 1 (`v0.59.0`) as a complete vertical slice across all three layers while preserving `0` npm runtime dependencies, `47` top-level CLIs, `0` SCC cycles, and `9` inline skills (`dev`, `review-pr`, `pm <= 8,100` chars):

1. **Layer 1 · Infra (`docs/specs/three-layer-architecture.md`, `kit.manifest.json`, `plugin/lib/session-hooks.mjs`, `plugin/lib/action-grant.mjs`):**
   - Publish living specification `docs/specs/three-layer-architecture.md` (registered in `kit.manifest.json` and linked from `AGENTS.md`, `README.md`, and `docs/specs/roles.md`) defining `Layer 1 · Infra`, `Layer 2 · BE`, `Layer 3 · FE`, and six cross-layer contract invariants.
   - Extend `buildCompactionCarryover` and `buildPreCompactInstructions` in `plugin/lib/session-hooks.mjs` to extract `UNVERIFIED:` working hypotheses solely from assistant/user prose (never untrusted tool output), run full-line `secretShaped` + `redact` checks before the 140-char cap, and preserve them separately from settled decisions without breaking the empty-input `""` contract.
   - Add calm local-preservation reassurance (`"Local drafts and changes remain untouched; nothing was published or pushed."`) to both interactive and autonomous hold branches of `holdOrAllow` in `plugin/lib/action-grant.mjs` and to `plugin/shared/decision-points.md`.
2. **Layer 2 · BE (`plugin/lib/draft-lint.mjs`, `plugin/lib/handoff.mjs`):**
   - Extend `plugin/lib/draft-lint.mjs` (`lintComment`, `lintChatComment`) with linear, low-false-positive checks for curly quotes (`“`/`”`) on comment sentences (leaving verbatim `> ` PRD/SPEC quotes untouched), EN/VI staged openers and AI-slop framing scoped via `withoutSpans` (`Let's dive in`, `Hãy cùng đi sâu`, `Nhìn chung,`, `Tóm lại,`, `In conclusion,`, `To summarize,`, `đóng vai trò then chốt`), and vague hedge verbs (`could potentially`, `may allow`, `could be used to`, `might possibly`).
   - Extend `plugin/lib/handoff.mjs` (`createHandoff`, `extractHandoffSummary`, `runHandoffCli`) with optional `--unverified "<item>"` emitting `## Unverified / Working Hypotheses` (`- UNVERIFIED: ...`), collapsing embedded newlines on write, and redacting secret-shaped summary entries in `check` output.
3. **Layer 3 · FE (`plugin/shared/writing-craft.md`, `plugin/shared/agent-core.md`, `plugin/shared/decision-points.md`, `plugin/skills/dev/references/opening-the-pr.md`, `plugin/skills/review-pr/references/draft-format.md`, `plugin/skills/pm/references/comment-channels.md`, `plugin/skills/advisor/SKILL.md`):**
   - Add single-owner on-demand `plugin/shared/writing-craft.md` (`0` idle tokens) encoding the 6 structural AI-slop families (English + Vietnamese), strict zero-invention lock (rejecting `humanizer v4.0.0`'s invented-detail rule), 7-case `caveman` Auto-Clarity stop rules with Vietnamese particle preservation (`ạ`, `chưa`, `nha`), `distilly` Situation-Action & `{scene, wrong, correct}` voice calibration (`<profile>/style/*.md` always outranks generic rules), and ASD-STE100 clarity floor.
   - Surgically upgrade `plugin/shared/agent-core.md` (`235 -> 231` lines, `+101` words / `+783` bytes, well within Antigravity's `24,000`-byte inline cap) with proportional reply sizing, bounded anti-replay tool narration, the 6-rung Simplicity ladder with explicit Never-Cut floor, mandatory 1–2 line `Skipped / Not checked / Risk` closer, and `UNVERIFIED:` tagging.
   - Wire `plugin/shared/writing-craft.md` into `opening-the-pr.md`, `draft-format.md`, all channels in `comment-channels.md`, `advisor/SKILL.md`, and `agent-core.md` via `${CLAUDE_PLUGIN_ROOT}/shared/writing-craft.md`, and lock all three layers in `plugin/tests/v059-three-layer-spine-and-writing-craft.test.mjs`.

## Prior art

- blader/humanizer (MIT, studied 2026-12-06, via github)
  - card: blader-humanizer
  - https://github.com/blader/humanizer/blob/a32f24407364c74c812b43c15926d638bee1e072/SKILL.md#L25 "- **Leftovers.** Chat wrappers and drafting moves never meant for the reader."
  - Lesson: structural AI-slop editing requires targeting six structural patterns plus Wrong Reader (§26) and survivor audits while strictly refusing invented details and respecting author voice samples.
  - Taken: `plugin/shared/writing-craft.md` and low-FP EN/VI staged-opener/curly-quote lints in `plugin/lib/draft-lint.mjs`.
- DietrichGebert/ponytail (MIT, studied 2026-12-06, via github)
  - card: dietrichgebert-ponytail
  - https://github.com/DietrichGebert/ponytail/blob/ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10/benchmarks/results/2026-06-17-cost-verification.md#L12-L14 "gpt-5.4-mini is **26% more expensive** and the newest top model **gpt-5.5 is"
  - Lesson: standing always-on rulesets must stay ultra-lean or they invert cost on reasoning models; simplicity rules need an ordered decision ladder and an explicit Never-Cut safety floor.
  - Taken: compact line-budget edit (`235 -> 231` lines, `+783` bytes) to `plugin/shared/agent-core.md` introducing the 6-rung Simplicity ladder, Never-Cut floor, and 1–2 line closer while keeping deep writing craft on-demand (`0` idle tokens) in `plugin/shared/writing-craft.md`.
- NousResearch/hermes-agent (MIT, studied 2026-12-06, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/9efc37608a512aa743c38d2f95b1a5467576b052/evals/compaction/README.md#L3 "Measures what context compaction actually costs in *recall*, not just tokens."
  - Lesson: concise proportional replies cut human reading friction without losing facts, and compaction must keep unverified working hypotheses distinct from settled decisions so guesses never harden across resets.
  - Taken: proportional reply sizing + anti-replay rules in `plugin/shared/agent-core.md`, `--unverified` in `plugin/lib/handoff.mjs`, and `UNVERIFIED:` carryover/preservation in `plugin/lib/session-hooks.mjs`.
- Hacker News discussion on Claudette and concision styles (community post, studied 2026-12-08, via web)
  - https://news.ycombinator.com/item?id=49388752 "Claudette: Make Claude stop talking like a BuzzFeed article"
  - Lesson: practitioners want AI assistants to subtract staging filler and hype while keeping technical accuracy and stance intact, switching back to careful prose on warnings and irreversible actions.
  - Taken: subtract-not-warmth, stance independence, and 7-case Auto-Clarity rules in `plugin/shared/writing-craft.md`.
no social prior art: 2026-12-08 reddit: "humanizer anti ai slop terse output auto clarity unverified hypotheses compaction"; youtube: "humanizer anti ai slop terse output auto clarity unverified hypotheses compaction"
sweep-receipt: sha256:157fe561ae7876580c7eaf9e8bf628dc4b4e2e143cfe2aa0837c573a62caa85a (github, repo_issues, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 70 hits)

position: none (adds on-demand `writing-craft.md`, negative-bloat `agent-core.md` polish, `UNVERIFIED:` compaction/handoff separation, and low-FP `draft-lint.mjs` rules without altering gate boundaries or adding external dependencies)

## Considered and rejected

- **Adding a 10th `/tedy:write` skill or an always-on `ultracave`/`megacave` compression hook:** Rejected by user decision to keep `9` inline skills and because always-on terse hooks risk breaking Vietnamese particles (`ạ`, `chưa`, `nha`) and inflating reasoning-model standing-prompt spend (`ponytail` benchmark).
- **Adopting `blader/humanizer v4.0.0`'s rule allowing rewritten text to add "a specific detail you know to be true":** Rejected; violates `agent-core.md` Claim Discipline and risks fluent factual fabrication.

## Consequences and kill criterion

- **Bounded standing footprint:** `plugin/shared/agent-core.md` drops from `235` to `231` lines (`1,894 -> 1,995` words, `12,303 -> 13,086` bytes, comfortably below Antigravity's `24,000`-byte inline cap) while gaining proportional sizing, bounded narration, 6-rung Simplicity + Never-Cut, and `UNVERIFIED:` tagging; `plugin/shared/writing-craft.md` adds `0` idle tokens until loaded; `kit.manifest.json` registers all `8` living specs while staying at `47` CLIs and `0` npm deps.
- **Kill / revisit criterion:** If any new `draft-lint.mjs` rule triggers false positives on valid human-authored comments (>1 in 20 real drafts) or if `plugin/shared/writing-craft.md` records zero reads across 60 days of active drafting sessions, narrow the offending regex or fold the surviving checklist lines into `decision-points.md`.
