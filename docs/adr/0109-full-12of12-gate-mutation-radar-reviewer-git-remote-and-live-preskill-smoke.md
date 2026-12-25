# 0109: Full 12/12 real-source gate mutation radar ratchet, read-only `git remote` reviewer/tester parity, ADR 0093 review closure, and `$0` live `PreSkillShellCommand` smoke

Status: accepted 2026-12-18 (user-approved Chặng 3 mechanical audit, gate, and smoke upgrade on `v0.83.0` / Claude Code `2.1.352`, strictly confound-isolated with `+0` changes to `SKILL.md` or `agent-core.md`). Extends [ADR 0093](0093-unhobbling-denial-contracts-reviewer-cwd-and-prompt-hygiene-audit.md), [ADR 0102](0102-code-proof-wave1-sync-precheck-helper-freeze-real-mutation-and-defang.md), and [ADR 0108](0108-preskill-shell-gate-obfuscation-claude-md-process-kill-doctor-and-ci-hardening.md). Extended by [ADR 0111](0111-gate-false-denies-on-valid-reads-tester-temp-helpers-and-headless-eval-grading.md) (adding read-only `git worktree list`, `git sparse-checkout list`, `node -v` and seven source mutants, `50` in total). Extended by [ADR 0118](0118-the-reviewer-gate-lists-the-read-flags-it-allows-and-refuses-words-the-shell-builds.md).

## Context

After shipping `v0.83.0` ([ADR 0108](0108-preskill-shell-gate-obfuscation-claude-md-process-kill-doctor-and-ci-hardening.md)), live `tedy audit` and `gate-log.jsonl` telemetry on `2026-12-18` surfaced four concrete mechanical gaps:

1. **Half-covered mutation radar (`6/12` uncovered gates) and unmutated ADR 0108 closures:** `plugin/lib/kit-audit-mutations.mjs` maintained a hand-listed `COVERED_GATES` set (`6` gates) rather than deriving coverage from `SOURCE_MUTANTS`, left 6 gate files completely uncovered (`context-firewall-gate.mjs`, `infra-gate.mjs`, `publish-quote-gate.mjs`, `review-run-gate.mjs`, `tester-gate.mjs`, `tracker-token-gate.mjs`), had no direct source mutants for `host-write-gate.mjs`, `infra-secrets-gate.mjs`, `no-comments-gate.mjs`, `reviewer-gate.mjs`, or the ADR 0108 security boundaries (`PreSkillShellCommand`, `decodedFileExecCause`, `processKillBroadcastCause`, `~/.claude/CLAUDE.md`), and did not fail `runKitAudit` when `uncovered.length > 0`.
2. **Valid read-only `git remote -v` denied by `reviewer-gate.mjs`:** Live `gate-log.jsonl` (`2026-12-18T10:11:12Z`) recorded `reviewer-gate` refusing `git remote -v` (`git remote is not a read`) even though `git remote`, `git remote -v`/`--verbose`, and `git remote get-url [--push] [--all] <name>` are pure local metadata reads with zero network or repository mutation.
3. **Overdue dated kill criterion for ADR 0093 (`2026-12-17`):** `evaluateKillCriteria` flagged `ADR 0093` as due; 7-day telemetry confirmed `reviewerDomainRepoDenies7d = 0` while remaining reviewer denies traced to subagents invoking worktree script copies (addressed in the separate prose PR) and `git remote -v` (fixed here).
4. **No automated `$0` live wire smoke for `PreSkillShellCommand`:** `plugin/lib/dual-host-smoke.mjs` (`fixture-smoke --live-claude`) verified tool-free and `PreToolUse` loopback roundtrips against real `claude`, but did not exercise a skill-injected shell command (`!` backtick) through `PreSkillShellCommand` -> `gate-dispatch (deny-skill-shell)`.

## Decision

1. **Close gate mutation radar to `12/12` (`uncovered=0`) and enforce it as an audit ratchet (`plugin/lib/kit-audit-mutations.mjs`, `plugin/lib/kit-audit.mjs`):**
   - Add 21 real `count === 1` source mutants (`43` total) covering every single gate file in `plugin/gates/*.mjs` (`context-firewall-gate`, `git-gate`, `host-write-gate`, `infra-gate`, `infra-secrets-gate`, `no-comments-gate`, `profile-guard-gate`, `publish-quote-gate`, `review-run-gate`, `reviewer-gate`, `tester-gate`, `tracker-token-gate`) plus the ADR 0108 security boundaries (`profile-guard-claude-md`, `gate-dispatch-preskill-deny`, `shell-unreadable-decoded-file-exec`, `shell-unreadable-process-kill`) with hermetically isolated child env (`TEDY_STATE_DIR`, `TEDY_PROFILE_DIR`, `XDG_*`, `GIT_CONFIG_NOSYSTEM=1`).
   - Replace hardcoded `COVERED_GATES` with exported `deriveCoveredGates(mutants = SOURCE_MUTANTS)` inside `runGateCoverageRadar`, and fail `runKitAudit` whenever `coverageRadar.uncovered.length > 0` so no future gate can land without at least one real source mutant.
2. **Allow strictly read-only `git remote` inspection in `plugin/gates/reviewer-gate.mjs` (and inherited `plugin/gates/tester-gate.mjs`):**
   - Add `safeGitRemote(args)` allowing only `git remote`, `git remote -v`/`--verbose`, and `git remote get-url [--push] [--all] <name>` (validating remote name `/^[A-Za-z0-9._-]+$/`), while continuing to refuse `add`, `set-url`, `rename`, `remove`, `rm`, `prune`, `update`, `set-head`, `set-branches`, `show` (which hits the network without `-n`), extra positionals, or unknown flags.
3. **Settle ADR 0093's overdue dated kill criterion (`plugin/lib/kit-telemetry.mjs`):**
   - Mark `ADR 0093` dated review `reviewedOn: "2026-12-18"` with measured outcome (`reviewerDomainRepoDenies7d = 0`; remaining denies root-caused to worktree script copies and `git remote -v`) and register ADR 0109's standing criterion.
4. **Wire `$0` live `PreSkillShellCommand` wire verification (`plugin/lib/dual-host-smoke.mjs`):**
   - Export `preskillSmokePassed(rows)` (requiring `git-gate:ask` + `gate-dispatch:deny-skill-shell` and rejecting `granted-one-way`, `held-one-way`, `deny-on-error`, or `allow` on `gate-dispatch`) and run `live-claude-preskill-shell-command` inside `runOfflineFixtureSmoke({ liveClaude: true })` using a temp project skill with an injected `git push origin HEAD:main` command against the loopback Anthropic model fixture, asserting `!res.timedOut && res.status !== 130`, unchanged remote `refs/heads/main`, and `preskillSmokePassed(preskillRows)`.
5. **Preserve strict confound isolation:** `0` edits to any `SKILL.md` or `agent-core.md`, `0` npm runtime dependencies, `47` top-level CLIs.

## Prior art

- facebookresearch/code-proof (Apache-2.0 with non-ML preamble, studied 2026-12-18, via github)
  - card: facebookresearch-code-proof
  - https://github.com/facebookresearch/code-proof/blob/cfc4616452dbd273e2a14286441f40b89d174c9f/skills/code-proof/semantics/tools/muta_assist_audit.py#L23 "This is the early warning for new language features and new languages:"
  - Lesson: Coverage radars only prevent drift when mechanically derived from real mutants and enforced as a non-zero failure ratchet.
  - Taken: Dynamic `deriveCoveredGates(SOURCE_MUTANTS)` and `coverageRadar.uncovered.length > 0` failure in `runKitAudit` across all 12/12 gates (`43` real mutants in `~2.1s`).
- claude.dev / Rethinking Claude Code best practices & Claude Code Hooks docs (Anthropic official docs, studied 2026-12-18, via web)
  - card: claude-dev-rethinking-best-practices
  - https://code.claude.com/docs/en/hooks "PreToolUse hooks don't fire for injected commands. To log or block them with a script you already run on PreToolUse, add the script to this event too."
  - Lesson: Wire-level hook registration must be exercised end-to-end against the real host binary, not only via unit-level `dispatchPreToolUse` calls.
  - Taken: `$0` `live-claude-preskill-shell-command` check inside `dual-host-smoke.mjs fixture-smoke --live-claude`.
no social prior art: 2026-12-18 x: "facebookresearch code-proof mutation coverage radar PreSkillShellCommand"; reddit: "Claude Code PreSkillShellCommand hook wire test mutation coverage"
sweep-receipt: sha256:a296b44c55b968f9bf036b86b0afa97a5994f792f3ac08af2c70a02101de37ec (github, repo_issues, x, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 142 hits)

position: enforcement-gates conforms

## Consequences and kill criterion

- **Positive:** Every gate in `plugin/gates/*.mjs` (`12/12`) plus ADR 0108 security boundaries is proven alive by real `count === 1` source mutants (`43/43` killed in `~2.1s`), adding an uncovered gate fails `kit-ctl audit`, valid read-only `git remote -v` / `get-url` passes reviewer and tester subagents, ADR 0093's overdue review is closed (`0 due`), and `fixture-smoke --live-claude` verifies `PreSkillShellCommand` on the real Claude binary at `$0`.
- **Negative / Risk:** Refactoring any mutated source line requires updating its `count === 1` anchor in `SOURCE_MUTANTS` (intentional fail-loud design via `does-not-apply`); `runSourceMutationAudit` adds `~1.0s` per `runKitAudit` call (`~2.1s` vs `~1.1s`).
- **Kill / revisit criterion (registered in `plugin/lib/kit-telemetry.mjs`):** Keep dynamic `12/12` gate coverage radar ratchet (`uncovered=0`), read-only `git remote` allowance, and live `PreSkillShellCommand` loopback smoke permanently; revisit only if a new gate requires structural exemption or Claude Code changes `PreSkillShellCommand` wire schema.
