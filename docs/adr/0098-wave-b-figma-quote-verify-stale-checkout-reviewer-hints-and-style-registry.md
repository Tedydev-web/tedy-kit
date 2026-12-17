# 0098: Wave B — Figma Copy Verification, Stale Checkout Notice, Reviewer Live-Path Hints, and Style Enforcement Registry

Status: accepted 2026-12-17 (user approved 5-line Wave B plan on top of `v0.76.4`). Extends [ADR 0093](0093-unhobbling-denial-contracts-reviewer-cwd-and-prompt-hygiene-audit.md) and [ADR 0097](0097-wave-a-cross-channel-enforcement-and-git-hygiene.md).

## Context

After Wave A (`v0.76.4`, ADR 0097) closed cross-channel prose/lint/git-hygiene gaps, four residual systemic gaps remained in `tedy-kit`:

1. **Unverified Figma quoted copy in PR reviews.** `plugin/lib/github-write.mjs` accepted any `"quoted copy"` beside a Figma URL as `unverified` without reading the cited Figma node's text, allowing misquoted Figma copy to post silently.
2. **Stale checkout drift.** An advisor session audited `<workspace>/tedy-kit` while it sat 35 commits behind `main` (`b9fa4dcd`), because `SessionStart` gave no local freshness signal.
3. **Top `reviewer-gate` denial retry loops (83 of 175 denies in 14d telemetry).** When `tedy-reviewer` reviewed a `tedy-kit` worktree and invoked `<worktree>/plugin/scripts/project-map.mjs`, `plugin/gates/reviewer-gate.mjs` emitted a generic refusal without naming the live `SCRIPTS_DIR` path, causing up to 9 consecutive retries; `for` loops accounted for another 52 denies.
4. **No mechanical anti-regression registry for Two-Strike style rules and tight `SKILL.md` ceilings.** Nothing in `kit-ctl check` prevented future refactors from dropping deterministic style-enforcement symbols, while `dev` (10 chars left), `review-pr` (14 chars left), and `pm` (44 chars left) had near-zero `SKILL.md` headroom.

## Decision

1. **Lazy Figma quoted-copy verification (`plugin/lib/github-write.mjs`, `plugin/lib/figma-read.mjs`).** Reuse `linkedDocs` (`plugin/lib/source-pin-links.mjs`) via `extractFigmaNodeRefs` in `plugin/lib/figma-read.mjs` (handling `/branch/<key>`, `%3A`/`%3B` decoding, and adjacent links) and lazily fetch visible `TEXT` nodes (`loadFigmaTexts` -> `readFigmaNodeTexts` -> `visibleTextLines`, excluding hidden/zero-opacity layers and returning explicit `null` for deleted/missing node IDs) only when a PR review comment quotes copy absent from the diff, repository head, and PRD. Match with plain whitespace normalization (preserving bracketed UI copy like `"Plan [pro]"`), refuse when every cited ref was checked and none matches (or cited nodes are missing), and degrade to `unverified` naming all unchecked nodes whenever any cited ref could not be fetched.
2. **Zero-network `SessionStart` stale-checkout notice (`plugin/lib/session-hooks.mjs`, `plugin/lib/antigravity-hook.mjs`).** Add `staleCheckoutNotice(cwd)` using `SAFE_GIT_FLAGS`, `scrubGitEnv`, one shared `500 ms` wall-clock deadline, and `git for-each-ref` + `versionsort.suffix=-` stable `vX.Y.Z` tag lookup to compare `HEAD` against local `origin/main`, `main`, `origin/master`, `master`, and (for `kit.manifest.json` repositories) the latest local `vX.Y.Z` tag, warning at `behind >= 1` for kit checkouts and `behind >= 5` for other repositories across both Claude Code and Antigravity.
3. **Actionable `reviewer-gate` live-script hints and loop replacements (`plugin/gates/reviewer-gate.mjs`, `plugin/agents/reviewer.md`).** Keep `allowWorktreeCandidates: false` unchanged for untrusted PR safety, but when a denied script matches a known `REVIEWER_READ_SCRIPTS` name and read verb, return the exact live path (`${SCRIPTS_DIR}/${name}`); document concrete `git show <sha>:a <sha>:b` / multi-path `rg` and live `<plugin>/scripts/...` forms in `plugin/agents/reviewer.md`.
4. **Mechanical `STYLE_ENFORCEMENT_REGISTRY` and zero-bloat `SKILL.md` posture (`plugin/lib/kit-invariants-registry.mjs`, `plugin/lib/kit-governance-checks.mjs`).** Register all Two-Strike deterministic enforcement hooks/linters in `STYLE_ENFORCEMENT_REGISTRY` (plus dynamic `plugin/trackers/*/cli.mjs` directory checks requiring an active `findBareFigmaNodeIds(...)` call so core code stays tracker-agnostic) and verify file + escaped symbol presence inside `runGovernanceChecks()` (`kit-ctl check`). Keep `dev`, `review-pr`, and `pm` `SKILL.md` untouched (`+0` chars) so existing verbatim contract tests stay intact while all enforcement lives in deterministic code.

## Prior art

- Internal 14-day `gate-log.jsonl` telemetry and `v0.76.4` audit (internal codebase, studied 2026-12-17, via local)
  - plugin/gates/reviewer-gate.mjs:136-153 "isTrustedScriptPath(path, { cwd, allowWorktreeCandidates: false })"
  - Lesson: Keeping untrusted worktree scripts blocked is required for security, but omitting the live plugin path from the denial string triggered 31 repeated denies across 14 days; similarly, unverified Figma copy quotes and stale checkouts persisted because neither had a mechanical check.
  - Taken: live-path recovery hint in `plugin/gates/reviewer-gate.mjs`, lazy Figma node text verification in `plugin/lib/github-write.mjs`, local `staleCheckoutNotice` in `plugin/lib/session-hooks.mjs` + `plugin/lib/antigravity-hook.mjs`, and `STYLE_ENFORCEMENT_REGISTRY` in `plugin/lib/kit-invariants-registry.mjs` + `plugin/lib/kit-governance-checks.mjs`. Not taken: relaxing `allowWorktreeCandidates` on `reviewer-gate.mjs` or adding network fetches to `SessionStart`.
- Git Documentation — `git-rev-list` count and `git-tag` version sort (official docs, studied 2026-12-17, via web)
  - https://git-scm.com/docs/git-rev-list "Print a number stating how many commits would have been listed, and suppress all other output."
  - Lesson: Local `git rev-list --count HEAD..<ref>` combined with `git tag --list 'v*.*.*' --sort=-v:refname` detects stale checkouts in milliseconds with zero network egress.
  - Taken: `staleCheckoutNotice(cwd)` in `plugin/lib/session-hooks.mjs` with a `500 ms` local timeout and `SAFE_GIT_FLAGS`. Not taken: running `git fetch` on `SessionStart`.
no social prior art: 2026-12-17 x: "agent harness stale worktree detection reviewer gate hint figma quote verification"; reddit: "agent harness stale worktree detection reviewer gate hint figma quote verification"
sweep-receipt: sha256:0accb0e24aab3385bcdb7f9cc6522f75ec5d928c2cf61c09a8acc004411cf015 (github, x, reddit:upstream_broken, reddit_fallback, web, youtube, last30days, hn, arxiv:error, openalex, lobsters, 28 hits)

position: enforcement-gates conforms

## Consequences

- Quoted UI copy citing a Figma link in PR reviews is verified against the cited frame text whenever Figma API access is available, stale checkouts are surfaced on `SessionStart`, reviewer worktree-script denials guide recovery on the first miss, and `kit-ctl check` mechanically blocks any accidental removal of Two-Strike enforcement symbols.
- Kill/tuning criterion: if `staleCheckoutNotice` emits noisy warnings on normal active feature branches in 30 days of telemetry, raise the non-kit default threshold above `5` commits while keeping `1` commit for `kit.manifest.json` repositories.
