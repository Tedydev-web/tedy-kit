# 0073: Domain and topology diff scanner (`domain-check`), headless Chrome CDP UI layout & `oklch` contrast verifier (`ui-check`), lazy craft pages, and clean-room eval isolation (`Q29`/`Q30`)

Status: accepted 2026-12-05 (user decisions: approve Wave 3 `v0.48.0` of the Standalone Maturity Roadmap—wiring `domain_profile` and `topology` into `project-map.schema.json` with weakening guards and deterministic `domain-check.mjs`, shipping zero-dependency headless Chrome CDP `ui-layout-check.mjs` plus lazy `ui-craft.md` and `root-cause-debug.md` pages, and closing `Q29`/`Q30` eval leaks in `devops/evals/harness/`). Extends [ADR 0026](0026-maps-are-plain-json-edited-by-hand-and-overrides-pin-their-base.md), [ADR 0043](0043-the-devops-eval-reports-its-pass-rate-on-two-denominators.md), [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md), and [ADR 0071](0071-unified-tedy-cli-sqlite-fts5-knowledge-search-sha256-bootstrap-session-handoff-and-skill-diet.md). Extended by [ADR 0074](0074-declarative-cli-capability-registry-ast-lite-domain-context-and-deterministic-kit-audit.md) (AST-lite JSX/template `.toFixed` filter, multiline `catch` scan, `fingerprintFinding`, 2-hop `buildDiffContextPack`, and `verifyFindingQuotes`) and [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md) (lexical string/comment masking, 2-step float taint, and optional standalone `ast-grep` wiring), and [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md) (making `domain-check.mjs scan` unconditional and wiring `ui-layout-check.mjs --tma --json` into `test-runner.md` and `/tedy:tester`). Amended by [ADR 0126](0126-the-tester-measures-the-screen-it-has-open-and-a-result-no-picture-can-show-is-cited-as-text.md).

## Context

Cross-checking `tedy-kit v0.47.0` against the remaining non-infra pillars of the Master Directive (`directive.md`, `Q13`, `Q29`, `Q30`) and companion skill capabilities (`emil-design-eng`, `apple-design`, `ak:debug`, `ak:enhance-ux-ax`) identified three structural gaps:

1. **Domain and team-topology rules siloed inside `/tedy:advisor`.** `ADR 0069` introduced Fintech/Ledger (`TigerStyle`), CEX/DEX (`Nautilus`), Security (`Trail of Bits`), and Multi-Team (`Hyperswitch`) overlays inside `plugin/skills/advisor/references/domain-and-topology-overlays.md`, yet `plugin/lib/project-map-schema.mjs` carried neither `domain_profile` nor `topology`, `/tedy:dev`, `/tedy:review-pr`, and `tedy:reviewer` did not consume them, and no deterministic script checked diffs for IEEE-754 float money math, `Math.random()` on matching paths, swallowed settlement errors, deleted security guards, live destructive DDL, or multi-owner `.github/CODEOWNERS` intersections.
2. **No deterministic DOM geometry or `oklch` contrast verifier, and always-idle external UI/debug skill bloat.** Screenshot inspection alone misses subtle `oklch` / Tailwind v4 contrast drops below WCAG 2.1 AA (`4.5:1`), `1px` mobile horizontal overflow, and sub-`24x24px` tap targets, while external UI/debug companion skills consumed idle description tokens in every session without enforcing mechanical verification.
3. **Self-judging and config-leak gaps in the `devops` ablation eval harness (`Q29`, `Q30`).** `plugin/skills/devops/evals/harness/eval-options.mjs` used `MODEL = "claude-opus-5-5"` for both answer generation and rubric grading (`grade-arm.mjs`), violating `ADR 0007`'s rule against same-model self-preference bias (`Q29`), and omitted `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `ENABLE_CLAUDEAI_MCP_SERVERS=false`, and `--bare` on API-key runs (`Q30`), allowing `~/.claude.json` and auto-memory to leak into clean-room arms.

## Decision

1. **First-class `domain_profile` & `topology` map fields, weakening guard, shared overlay, and `domain-check.mjs` (`plugin/lib/project-map-schema.mjs`, `plugin/shared/project-map.schema.json`, `plugin/lib/deploy-tier-edits.mjs`, `plugin/gates/profile-guard-gate.mjs`, `plugin/gates/reviewer-gate.mjs`, `plugin/shared/domain-overlays.md`, `plugin/lib/domain-check.mjs`, `plugin/scripts/domain-check.mjs`).**
   - Adds `domain_profile` (`web2 | fintech-ledger | cex-dex | security-critical`, default `"web2"`) and `topology` (`solo | feature-owner | multi-team`, default `"feature-owner"`) to `MAP_SCHEMA` and `plugin/shared/project-map.schema.json`, and flags silent downgrades/removals in `weakenings()` (`plugin/lib/deploy-tier-edits.mjs`) and `WEAKENING_SET` (`plugin/gates/profile-guard-gate.mjs`).
   - Ships `plugin/lib/domain-check.mjs` (`tedy domain-check` and `domain-check.mjs scan`, allowed read-only without `--repo` in `plugin/lib/script-contracts.mjs`, `plugin/gates/profile-guard-gate.mjs`, and `plugin/gates/reviewer-gate.mjs`) scanning unified diffs and git ranges for `float-money-arithmetic`, `non-deterministic-rng`, `swallowed-critical-error`, `deleted-security-guard` (promoted to `CONFIRMED` when `git blame` on the base commit cites `security`/`CVE`/`auth`/`fix`/`hmac`/`sig`), `destructive-migration-ddl`, and `codeowners-multi-owner`, paired with `plugin/shared/domain-overlays.md` across `plugin/shared/scripted-checks.md`, `plugin/skills/review-pr/references/stack-checks.md`, and `plugin/agents/reviewer.md`.
2. **Zero-dependency headless Chrome CDP UI verifier and lazy craft pages (`plugin/lib/ui-layout-check.mjs`, `plugin/scripts/ui-layout-check.mjs`, `plugin/shared/ui-craft.md`, `plugin/shared/root-cause-debug.md`, `plugin/shared/app-run.md`, `plugin/skills/dev/SKILL.md`).**
   - Ships `plugin/lib/ui-layout-check.mjs` (`tedy ui-check <url|file.html>`, using Node 24 native `WebSocket` over headless Chrome `--remote-debugging-port=0` with SSRF guards on remote URLs, no `--allow-file-access-from-files`, and `--chrome` blocked in `script-contracts.mjs` and `profile-guard-gate.mjs`) verifying `horizontal-overflow` (`scrollWidth > innerWidth`), `small-tap-target` (`< 24x24px` WCAG 2.2 SC 2.5.8), `clipped-text`, and `low-contrast` via `1x1` `<canvas>` `getImageData` sRGB/`oklch` compositing over ancestor backgrounds (`>= 4.5:1` normal, `>= 3.0:1` large).
   - Ships on-demand shared guides `plugin/shared/ui-craft.md` (optical typography, tabular numerals, interruptible `transform`/`opacity` motion, `prefers-reduced-motion`) and `plugin/shared/root-cause-debug.md` (two-hypothesis falsification, boundary bisection, synchronized race barriers, two-strike escalation, red-green-revert proof) at `0` idle tokens.
   - **Kill criterion:** If `domain-check.mjs` or `ui-layout-check.mjs` produces more than 1 in 4 false-positive findings across 20 mapped runs, narrow the offending rule or demote it to `LEAD` in calibration.
3. **Distinct judge model and clean-room launch isolation in `devops` evals (`plugin/skills/devops/evals/harness/eval-options.mjs`, `plugin/skills/devops/evals/harness/grade-arm.mjs`, `plugin/skills/devops/evals/harness/run-arm.mjs`, `plugin/skills/devops/evals/harness/score-results.mjs`).**
   - Sets `DEFAULT_JUDGE_MODEL = "claude-sonnet-5-5"` against `MODEL = "claude-opus-5-5"` and enforces `assertDistinctJudgeModel` in `grade-arm.mjs` unless `--allow-same-model-judge` is explicitly passed for a bias probe (`Q29`), recording `answer_model` and `judge_model` in the graded report.
   - Isolates `CLAUDE_CONFIG_DIR` (`<homeDir>/.claude`), sets `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `ENABLE_CLAUDEAI_MCP_SERVERS=false`, and adds `--bare` automatically whenever `ANTHROPIC_API_KEY` is present so clean-room arms inherit zero host memory, `~/.claude.json` state, or connectors without breaking `ANTHROPIC_AUTH_TOKEN` runs (`Q30`).

## Consequences

- Domain risk (`fintech-ledger`, `cex-dex`, `security-critical`) and `topology` (`solo`, `feature-owner`, `multi-team`) are enforced mechanically from the central project map across `/tedy:dev`, `/tedy:review-pr`, and `tedy:reviewer`, and cannot be silently downgraded without user approval.
- Frontend screens and HTML artifacts gain deterministic headless Chrome CDP geometry and `oklch` contrast verification (`tedy ui-check`) with zero npm dependencies, and `tedy-kit` reaches full standalone parity without companion UI/debug/plan-canvas/memory kits.

## Prior art

- tigerbeetle/tigerbeetle (Apache-2.0, studied 2026-12-05, via github)
  - card: tigerbeetle
  - https://github.com/tigerbeetle/tigerbeetle/blob/739a42df12756d2f188b43a9b3b87f57bbe86b69/docs/TIGER_STYLE.md#L96-L100 "all loops and all queues must have a fixed upper bound"
  - https://github.com/tigerbeetle/tigerbeetle/issues/68 "timeout"
  - Lesson: financial ledgers require exact integer base units, pre-mutation overflow bounds, and finite expiry timeouts on two-phase reservations rather than IEEE-754 floats.
  - Taken: `fintech-ledger` rules in `plugin/shared/domain-overlays.md` and `float-money-arithmetic` check in `plugin/lib/domain-check.mjs`.
- nautechsystems/nautilus_trader (LGPL-3.0, studied 2026-12-05, via github)
  - card: nautilus-trader
  - https://github.com/nautechsystems/nautilus_trader/blob/b3cfb5b7fca74937732dd393b5ae716ea74d5188/AGENTS.md#L28-L29 "- Preserve exact arithmetic for prices, quantities, money, fees, and other discrete values. Use the"
  - https://github.com/nautechsystems/nautilus_trader/pull/4618 "All-or-neither registration and a single dispatch barrier"
  - Lesson: matching engines and multi-leg settlement paths break when float rounding, non-deterministic RNG, or swallowed leg errors enter hot paths.
  - Taken: `non-deterministic-rng` and `swallowed-critical-error` rules in `plugin/lib/domain-check.mjs` (zero LGPL code copied).
- trailofbits/skills (CC-BY-SA-4.0, studied 2026-12-05, via github)
  - card: trailofbits-skills
  - https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/differential-review/skills/differential-review/SKILL.md#L24-L26 "Heartbleed was 2 lines"
  - https://github.com/trailofbits/skills/blob/149d7b21f4067765b82e67029730b42d228ef4b4/plugins/variant-analysis/tests/score.py#L4-L7 "Grades the ARTIFACT, not the transcript."
  - Lesson: small diffs that delete security/auth guards carry critical risk regardless of line count, and deterministic stdlib pre-scans (`git blame` on removed guards) give reviewers hard evidence.
  - Taken: `deleted-security-guard` with base-commit `git blame` promotion in `plugin/lib/domain-check.mjs` (zero CC-BY-SA prose copied).
- juspay/hyperswitch (Apache-2.0, studied 2026-12-05, via github)
  - card: juspay-hyperswitch
  - https://github.com/juspay/hyperswitch/blob/ebe38bb12ec58ab2375b883f9b70baa0a409609d/.clippy.toml#L10-L12 "# a raw read in either place is the one the next person copies onto a request path."
  - Lesson: multi-team payment repositories need mechanical checks on `.github/CODEOWNERS` multi-owner intersections and destructive live SQL migrations.
  - Taken: `destructive-migration-ddl` and `codeowners-multi-owner` checks in `plugin/lib/domain-check.mjs`.
- Reddit r/reactjs automated accessibility consistency discussion (public post, studied 2026-12-05, via reddit)
  - https://www.reddit.com/r/reactjs/comments/1t0dyfq/how_are_people_making_accessibility_fixes/ "How are people making accessibility fixes consistent across a large React codebase?"
  - Lesson: manual component-by-component accessibility cleanups regress across screens unless rendered DOM contrast, tap targets, and viewport overflow are checked mechanically.
  - Taken: headless Chrome CDP `ui-layout-check.mjs` (`1x1` Canvas `oklch`/sRGB contrast + `24x24px` tap target + `scrollWidth` overflow checks) and `plugin/shared/ui-craft.md`.
sweep-receipt: sha256:b504c54da7b663c74b4fdeae2bc78246b53c33920503d42a977ed02e201b5d3c (github, repo_issues, x:need_login, x_fallback, reddit:timeout, reddit_fallback, web, youtube, last30days, hn, arxiv, openalex:error, lobsters, feeds, 33 hits)

position: eval-gating conforms
