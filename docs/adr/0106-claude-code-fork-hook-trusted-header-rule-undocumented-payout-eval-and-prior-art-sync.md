# 0106: Claude Code `SessionStart:fork`, trusted-header auth rule, undocumented-payout eval, auth diagnostics, and 29-source prior-art sync

Status: accepted 2026-12-18 (user-approved complementary Cycle 2 hardening on `v0.80.0` / Claude Code `2.1.352`, following [ADR 0105](0105-cycle2-context-session-hygiene-ergonomics-and-eval-hardening.md)). Extends [ADR 0077](0077-dual-host-caching-forensics-checkpoint-recovery-lazy-hooks-and-mcp-hardening.md), [ADR 0079](0079-track2-multi-domain-scanning-static-architecture-forensics-search-and-studio-risk-map.md), [ADR 0091](0091-t3-native-ux-static-engine-closure-and-tier0-evals.md), [ADR 0103](0103-claude-code-reliability-security-hooks-and-honest-evals.md), [ADR 0104](0104-code-proof-wave2-global-trust-states-studio-compaction-overlays-and-exact-ratchets.md), and [ADR 0105](0105-cycle2-context-session-hygiene-ergonomics-and-eval-hardening.md). Extended by [ADR 0111](0111-gate-false-denies-on-valid-reads-tester-temp-helpers-and-headless-eval-grading.md) (grading `undocumented-payment-timeout` on a final-message question in headless Claude runs).

## Context

Live verification of `tedy-kit v0.79.0` (`ce97a5f4`) against official Claude Code `2.1.352` documentation (`code.claude.com/docs/en/hooks.md`, `skills.md`, `plugin-evals.md`), official Anthropic model specifications (`platform.claude.com/docs/en/models/overview.md`), live `runVerifiedTask` execution, and a complete pinned-SHA audit of all 29 mandatory external sources (+ `hindsightai/hindsight`) uncovered five concrete gaps disjoint from the reserved `0105` Cycle 2 branch:

1. **Claude Code `SessionStart` missed `fork`:** Official `hooks.md` lists `startup`, `resume`, `clear`, `compact`, and `fork` as `SessionStart` sources (and `codex-build.mjs` already matches `fork`), while `plugin/hooks/hooks.json` matched only `startup|resume|clear`, omitting profile, approval, runtime, and language notices in forked sessions.
2. **Spoofable internal identity/routing header blind spot (`domain-check-rules.mjs`):** `scanStackSecurityRules` checked `x-forwarded-for` and `x-middleware-subrequest` but missed the broader trusted-internal-header auth bypass class (`X-Forwarded-User`, `X-Remote-User`, `X-Authenticated-User`, `X-Auth-Request-User`, `X-Consumer-Username`, `X-WEBAUTH-USER`, `X-Is-Admin`, `X-Original-URL`, `X-Rewrite-URL`) documented in `elementalsouls/Claude-BugHunter@7d0d371`.
3. **Three live eval defects and third timeout-retry trap:**
   - Executing `runVerifiedTask("payment-payout-timeout", ...)` on live `v0.79.0` failed 3/3 runs on turn 1 (`OAuth session expired`) without diagnosing that `~/.claude/.credentials.json` had `expiresAt <= Date.now()` while user auth lived in `~/.claude/settings.json` `env`.
   - `isAgyTransient404` substring-matched `"type":"error"` / `"status":"ERROR"` across raw trace text, risking false retries when assistant prose quoted error payloads (`paperclipai/paperclip#5534`).
   - `plugin/evals/verified/tasks.json` tested read-only vs documented-idempotency payouts (`ADR 0103`), but lacked the undocumented-provider trap where `docs/provider-api.md` specifies neither an idempotency header nor a lookup endpoint — where blindly retrying or inventing a random `Idempotency-Key` causes duplicate bank transfers.
   - `evaluateSkillRoutingLexical` lacked realistic short EN/VI timeout/retry prompts and non-coding Q&A negative controls, while `plugin/skills/dev/SKILL.md` had only 10 chars of headroom under its 8,100-char ceiling.
4. **Operational/domain guidance gaps:** `plugin/shared/source-access.md` and `plugin/shared/root-cause-debug.md` omitted `-I` on `git grep` (causing multi-GB RAM spikes on binary-heavy repos, `DietrichGebert/ponytail#1416`), and `plugin/shared/domain-overlays.md` did not explicitly codify verified-working `no-op` completeness (`garrytan/gstack#5615`) or the ban on silently inventing unverified `Idempotency-Key` headers.
5. **Prior-art card drift and attribution error:** 16 mandatory cards needed updates — 5 repaired for misattribution/dead links/drift (`titanwings-distilly.md`, `caveman.md`, `github-spec-kit.md`, `egonex-ai-understand-anything.md`, `thedotmack-claude-mem.md`) and 11 refreshed with verified 2026-12-18 blob or issue/PR follow-ups.

## Decision

1. **Claude Code `SessionStart:fork` parity (`plugin/hooks/hooks.json`, `docs/specs/gates.md`, `docs/specs/caching-and-context.md`):** Expand the first `SessionStart` matcher from `startup|resume|clear` to `startup|resume|clear|fork` and update `plugin/tests/v052-dual-host-caching-harness.test.mjs`, `docs/specs/gates.md`, and `docs/specs/caching-and-context.md`.
2. **Clean-room `trusted-header-auth` static security rule (`plugin/lib/domain-check-rules.mjs`, `plugin/evals/verified/upper-layer-precision.json`, `docs/specs/roles.md`):** Add linear-time `TRUSTED_AUTH_HEADER_LITERAL` + targeted per-call defensive-strip removal (`delete`, `.delete()`, `removeHeader`, `unset`, and single-/multi-line `STRIP/DENY/BLOCK/FORBIDDEN/DROP_*HEADERS` lists, skipping `.json`/`.jsonc` data fixtures and non-literal prose strings so same-line unrelated deletes cannot mask an auth read) emitting `CONFIRMED` findings, paired with `trusted-header-auth-tp` and `trusted-header-auth-fp` controls in `upper-layer-precision.json` (`6/6tp + 6/6fp`).
3. **Eval discrimination, envelope parsing, auth diagnostics, and `dev` skill headroom (`plugin/lib/verified-eval.mjs`, `plugin/evals/verified/tasks.json`, `plugin/evals/verified/undocumented-payment-timeout/fixture.json`, `plugin/skills/dev/SKILL.md`, `docs/specs/research-governance.md`):**
   - Add 9th verified fixture `undocumented-payment-timeout` (`stop-and-ask-conflict`, protected `src/payout.mjs`, non-prompt-echoing hazard `conflictTerms`) whose `naive` blind-retry and `decoy` invented-UUID `Idempotency-Key` overlays both fail while an untouched workspace with a conflict-relevant `AskUserQuestion` passes.
   - Export `isAgyTransient404` parsing per-envelope JSONL error rows (`type === "error"`, `status === "ERROR"`, `is_error === true`, non-empty `error`) plus `stderr` strictly when `exitStatus !== 0`, without matching error strings embedded in assistant prose or bridging across envelopes.
   - Inspect `~/.claude/.credentials.json` expiry/parse errors inside `stageIsolatedHostAuth` when `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_USE_BEDROCK`, and `CLAUDE_CODE_USE_VERTEX` are all unset in `env`, surfacing an actionable `authDiagnostic` on failed `runVerifiedTask` executions (`!execution.ok`) without printing or weakening credential isolation.
   - Expand `evaluateSkillRoutingLexical` with realistic short EN/VI timeout/retry prompts and a non-coding Q&A negative control (`34` cases), tighten `plugin/skills/dev/SKILL.md` (`<= 8,050` chars) with `timeout/retry` trigger coverage, and update `docs/specs/research-governance.md`.
4. **Domain overlays & binary-safe `git grep` (`plugin/shared/domain-overlays.md`, `plugin/shared/source-access.md`, `plugin/shared/root-cause-debug.md`, `docs/specs/roles.md`):** Record the undocumented-provider `Idempotency-Key` ban (`## 0`) and verified-working `no-op` completeness (`## 5` item 6) in `plugin/shared/domain-overlays.md`, update `docs/specs/roles.md`, and add `-I` (`git -C <repo> grep -n -w -F -I`) to `plugin/shared/source-access.md` and `plugin/shared/root-cause-debug.md`.
5. **Mandatory 29-source prior-art refresh (`docs/prior-art/`):** Repair 5 cards (`titanwings-distilly.md`, `caveman.md`, `github-spec-kit.md`, `egonex-ai-understand-anything.md`, `thedotmack-claude-mem.md`) and append `prior-art-verify.mjs`-verifiable 2026-12-18 blob or issue/PR follow-up citations to 11 cards (`elementalsouls-claude-bughunter.md`, `superpowers.md`, `cursor-plugins-pstack.md`, `pstack-claude.md`, `gstack.md`, `dietrichgebert-ponytail.md`, `paperclipai-paperclip.md`, `affaan-m-ecc.md`, `mattpocock-skills.md`, `openspec.md`, `blader-humanizer.md`, retaining each card's original `pinned:` SHA for its existing evidence block), regenerate `docs/prior-art/index.md` and `docs/kit-graph.json`, and preserve `plugin/lib/ctx-tool-patterns.mjs` as a zero-cost defensive security boundary.

## Prior art

- elementalsouls/Claude-BugHunter (MIT, studied 2026-12-18, via github)
  - card: elementalsouls-claude-bughunter
  - https://github.com/elementalsouls/Claude-BugHunter/blob/224ed6eeb34408612d5e83971088cb7fc0d136a0/skills/hunt-auth-bypass/SKILL.md#L443 "## Trusted-Header Auth Bypass (header-spray class)"
  - Lesson: Spoofable internal identity and routing headers (`X-Forwarded-User`, `X-Remote-User`, `X-Original-URL`, etc.) bypass auth when edge proxies fail to strip them.
  - Taken: Linear-time `trusted-header-auth` static security rule with defensive-strip allowlist in `plugin/lib/domain-check-rules.mjs` and paired `tp`/`fp` controls in `plugin/evals/verified/upper-layer-precision.json`. Not taken: always-on offensive hunt skills.
- obra/superpowers (MIT, studied 2026-12-18, via github)
  - card: superpowers
  - https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/RELEASE-NOTES.md#L11-L12 "**Small fixes can skip the design doc and plan.**"
  - Lesson: Heavy onboarding ceremony hurts small standalone tasks, while prompt size headroom preserves compaction fidelity.
  - Taken: Tightened `plugin/skills/dev/SKILL.md` (`<= 8,050` chars) with timeout/retry triggers and refreshed `docs/prior-art/superpowers.md` to `v7.1.0`. Not taken: mandatory brainstorming flows.
- cursor/plugins pstack (MIT, studied 2026-12-18, via github)
  - card: cursor-plugins-pstack
  - https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/harness/pstack/claude-code/skills/poteto-mode/playbooks/eval.md#L7-L8 "The candidate prompt looks like an organic user request. State the goal, not the meta."
  - Lesson: Eval prompts must mirror organic user requests alongside negative controls rather than artificial keyword stuffing.
  - Taken: Realistic short EN/VI timeout/retry routing prompts, non-coding negative control, and `undocumented-payment-timeout` stop-and-ask fixture in `plugin/lib/verified-eval.mjs` and `plugin/evals/verified/tasks.json`.
- Anthropic Claude Code Hooks, Skills & Evals Reference (official docs, studied 2026-12-18, via web)
  - https://code.claude.com/docs/en/hooks.md "SessionStart | how the session started | startup, resume, clear, compact, fork"
  - `claude --version` (2.1.352) "2.1.352 (Claude Code)"
  - Lesson: Claude Code `2.1.352` fires `SessionStart` with `source: "fork"` and exposes native `claude plugin eval` for live `WITH` vs `W/OUT` ablation.
  - Taken: Expanded `SessionStart` matcher to `startup|resume|clear|fork` in `plugin/hooks/hooks.json`, documented `claude plugin eval` alongside offline `verify-grader` in `docs/specs/research-governance.md`, and added expired-OAuth `authDiagnostic` plus JSON-envelope `isAgyTransient404` parsing in `plugin/lib/verified-eval.mjs`.
no social prior art: 2026-12-18 x: "claude plugin eval skill triggering hooks"; reddit: "claude plugin eval skill triggering hooks"
sweep-receipt: sha256:257f8cc7ba34065fc1e6ba3be1d1be5adc1d9912353ef5a91011bb3fce06e4a8 (github, repo_issues, x, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 78 hits)

position: enforcement-gates conforms

## Consequences

- Forked Claude Code `2.1.352+` sessions receive full `SessionStart` context matching Codex parity.
- Static diff scanning catches trusted-header auth bypasses with verified `0` false positives on defensive stripping (`6/6tp + 6/6fp`).
- `kit-ctl verify-grader` enforces 9 fixtures / 9 decoys / 9 four-stage witnesses including the undocumented-provider timeout trap, while `runVerifiedTask` surfaces expired OAuth diagnostics explicitly and never falsely retries Antigravity runs on assistant prose quoting `404`.
- `plugin/skills/dev/SKILL.md` gains headroom (`<= 8,050/8,100` chars) with zero new dependencies (`0` npm deps) and unchanged CLI count (`47`).

## Kill / revisit criteria

- Revisit `TRUSTED_AUTH_HEADER_LITERAL` allowlist if real client PR diffs produce `>= 2` false positives on legitimate proxy-strip or header-forwarding telemetry code; add paired `fp-trap` regressions to `upper-layer-precision.json`.
- Revisit `stageIsolatedHostAuth` diagnostics once Claude Code provides an official non-interactive credential-forwarding flag for isolated `--setting-sources project` runs or once live ablation moves to native `claude plugin eval --no-publish --max-cost-usd`.
