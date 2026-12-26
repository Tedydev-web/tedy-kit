# 0083: Track 6 — Untrusted PR sanitization, `BLOCKED`/fork merge-readiness guards, read-only worktree audit, lossless PRD sharding, WCAG 2.2 AA CDP auditing, `0600` resumable HITL wizard, and eval snapshot/A/A noise hardening

Status: accepted 2026-12-07 (user decision: ship Track 6 covering the final three high-leverage `L2–L4` distillation clusters across PR/worktree/PRD sharding, WCAG 2.2 AA accessibility and frozen `0600` HITL devops runbooks, and tamper-evident eval grader snapshots, A/A noise-floor gating, and pre-edit auto-rollback while preserving `47` top-level CLIs, `0` npm runtime dependencies, and `0` SCC cycles). Extends [ADR 0081](0081-track4-offline-eval-harness-blinding-witness-and-distribution-acceptance.md) and [ADR 0082](0082-track5-dual-host-spill-shell-rc-egress-ratchet-control-matrix-and-cycle-witness.md). Extended by [ADR 0084](0084-dual-host-lifecycle-hooks-premodelswitch-precompact-user-markdown-and-telemetry-parity.md) (registering standing kill criteria for ADRs 0077–0084 in `plugin/lib/kit-telemetry.mjs`) and [ADR 0085](0085-surface-daily-ux-risk-map-tma-wcag-and-continuity-in-skills.md) (surfacing `ui-layout-check.mjs --tma --json`, `prd-section.mjs shard`, and PR `mergeStateStatus`/`isCrossRepository` checks directly inside daily skills and subagents), and [ADR 0091](0091-t3-native-ux-static-engine-closure-and-tier0-evals.md) (wiring `assessPrMergeReadiness` into `merged-sweep.mjs` and `pending.mjs`), and [ADR 0100](0100-codex-adapter-effective-config-eval-pruning-and-gate-precision.md) (pruning zero-caller Track-6 eval helpers `clearsNoiseFloor`, `createPreEditSnapshot`, `rollbackToSnapshot`, and `withAutoRollback` from `plugin/lib/eval-rubric-harness.mjs`). Amended by [ADR 0121](0121-the-waiting-list-asks-git-once-for-many-commits-and-stops-inside-a-slow-repository.md) (the squash check compares two `git diff-tree` outputs with `git patch-id --verbatim`, and the time limit holds inside a repository).

## Context

Completing Tracks 1–5 (`v0.51.0`–`v0.55.0`) left three remaining high-leverage `L2–L4` operational and verification clusters from the 29-project distillation, plus two Track 5 runtime-wiring opportunities (`plugin/lib/line-ranges.mjs` and `plugin/lib/process-safety.mjs` kill criteria from [ADR 0082](0082-track5-dual-host-spill-shell-rc-egress-ratchet-control-matrix-and-cycle-witness.md)):

1. **Untrusted PR text, green-but-blocked PR state traps, un-audited worktrees, and monolithic `>50 KB` PRDs.** Remote PR titles and review replies flowed into `plugin/lib/pending.mjs` and `plugin/lib/lens-yield.mjs` without stripping OSC/DCS terminal escape sequences or hidden HTML comments (`<!-- ... -->`). No shared readiness classifier distinguished green checks on a `mergeStateStatus === "BLOCKED"`, `headRollupState === "FAILURE"`, or `isCrossRepository === true` fork PR from a genuinely merge-ready PR. `worktreeIssues` checked dirty/detached state but did not perform read-only squash-merge detection or active-transcript pin checks. `plugin/lib/prd-section.mjs` lacked lossless `>50 KB` document sharding with a line-indexed table of contents pinned via `plugin/lib/line-ranges.mjs`.
2. **Partial WCAG 2.2 AA coverage and no frozen `0600` resumable HITL shell template.** `plugin/lib/ui-layout-check.mjs` audited contrast, overflow, alt text, and `24x24px` targets, but did not check duplicate IDs, dangling ARIA references, skipped heading levels, real keyboard `Tab` focus-outline suppression (`WCAG 2.4.7`), keyboard traps (`WCAG 2.1.2`), or `44x44px` TMA/mobile target sizing and spacing, and terminated Chrome via raw `child.kill` rather than PID-reuse-safe `plugin/lib/process-safety.mjs`. `/tedy-devops` manual prod handoffs had no frozen `0600` idempotent resumable shell wrapper.
3. **Eval grader snapshots, A/A noise floor, and pre-edit auto-rollback.** `plugin/lib/eval-rubric-harness.mjs` and `plugin/lib/verified-eval.mjs` lacked `0444` SHA-256 read-only grader materialization (`verify-grader --materialize`), same-arm `A/A` noise-floor estimation (`aa-noise`) to prevent promoting noise-indistinguishable prompt/code diffs, and path-safe pre-edit snapshot + automatic rollback helpers.

## Decision

1. **PR sanitization, merge-readiness/fork guards, read-only worktree audit, and lossless PRD sharding:**
   - Extend `plugin/lib/unicode-safety.mjs` (`stripTerminalControls`) to strip OSC sequences and 2-byte ESC introducer/ST markers (keeping inner DCS payload text visible to injection scanners).
   - Add `plugin/lib/pr-safety.mjs` exporting `stripHiddenHtmlComments`, `sanitizeUntrustedPrText`, `sanitizePrCommentBody`, and `assessPrMergeReadiness` (flagging `cross_repository_fork`, `merge_state:BLOCKED|DIRTY|BEHIND|UNSTABLE|DRAFT`, `head_rollup:FAILURE|ERROR|PENDING`, `review:CHANGES_REQUESTED|REVIEW_REQUIRED`, `merge_conflicts`, and check-run/status-context failures even when individual checks pass), wired into `plugin/lib/lens-yield.mjs` and `plugin/lib/pending.mjs`.
   - Extend `plugin/lib/pending.mjs` with strictly read-only `auditWorktrees` detecting squash-merged branches via `git diff` + `git patch-id --stable` (zero `.git/objects/` mutation) and active-transcript pin references without deleting any worktree.
   - Extend `plugin/lib/prd-section.mjs` with `SHARD_THRESHOLD_BYTES` (`50 * 1024`), `shardDocumentLossless` (fence-aware heading splitting with line-range pins from `plugin/lib/line-ranges.mjs` and Markdown line-indexed TOC), `reconstructShards`, `verifyLosslessShards`, and read-only `prd-section.mjs shard <file> [--max-bytes <n>] [--json]`.
2. **Automated WCAG 2.2 AA CDP auditing, `safeStopPid` wiring, and `0600` resumable HITL wizard:**
   - Extend `plugin/lib/ui-layout-check.mjs` with `WCAG_CRITERIA_MAP`, `summarizeWcagAudit`, duplicate-ID, invalid ARIA reference, skipped heading-level, dialog/live-`Tab` `keyboard-trap` (`WCAG 2.1.2`), real keyboard `Tab` `:focus-visible` `focus-outline-suppressed` (`WCAG 2.4.7`), and `--tma` `44x44px` + `<8px` `crowded-tap-target` checks; wire `readProcessStartTicks` and `safeStopPid` from `plugin/lib/process-safety.mjs` into headless Chrome cleanup.
   - Ship `plugin/shared/hitl-wizard.sh` (`set -euo pipefail`, `umask 077`, refuses symlink or non-`600` state files, interactive `yes` HITL confirmation per step, `--dry-run`, `--reset`, idempotent step resume, silent secret prompts) referenced from `plugin/skills/devops/references/operate.md`.
3. **Eval hardening (`verify-grader --materialize`, `aa-noise`, pre-edit auto-rollback):**
   - Extend `plugin/lib/eval-rubric-harness.mjs` (re-exported from `plugin/lib/verified-eval.mjs`) with `materializeReadOnlyGraderSnapshot` (`0444` files + `grader-manifest.json` `treeSha256`), `verifyReadOnlyGraderSnapshot`, `removeReadOnlySnapshot`, `estimateAaNoiseFloor`, `clearsNoiseFloor`, `createPreEditSnapshot`, `rollbackToSnapshot`, and `withAutoRollback`.
   - Add `verifyGrader` in `plugin/lib/verified-eval.mjs` and expose `verify-grader [--materialize <dir>] [--json]` and `aa-noise <arm1.json> [<arm2.json>] [--json]` in `plugin/lib/kit-ctl.mjs` (guarding `--materialize` write targets in `plugin/gates/profile-guard-gate.mjs`).

## Prior art

- mattpocock/skills (MIT, studied 2026-12-04, via github)
  - card: mattpocock-skills
  - https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/diagnosing-bugs/SKILL.md#L125 "against a pristine copy to prove the mutation landed before you trust it."
  - Lesson: freeze pristine copies before mutating and gate risky multi-step operations behind explicit human checkpoints so runs resume cleanly instead of silently drifting.
  - Taken: `plugin/shared/hitl-wizard.sh` and `createPreEditSnapshot`/`withAutoRollback` in `plugin/lib/eval-rubric-harness.mjs`.
- affaan-m/ECC (MIT, studied 2026-12-06, via github)
  - card: affaan-m-ecc
  - https://github.com/affaan-m/ECC/blob/b38be6a7f6350964d59328b52f0624e1d1d552d1/docs/gateguard/question-effectiveness.md#L171 "Every arm passed every trial on every scenario."
  - Lesson: quantify baseline variance and freeze grader fixtures read-only before claiming a harness optimization beat baseline.
  - Taken: `materializeReadOnlyGraderSnapshot`, `verifyReadOnlyGraderSnapshot`, `estimateAaNoiseFloor`, and `clearsNoiseFloor` wired into `plugin/lib/kit-ctl.mjs` (`verify-grader --materialize`, `aa-noise`).
- bmad-code-org/BMAD-METHOD (MIT, studied 2026-12-04, via github)
  - card: bmad-method
  - https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/AGENTS.md#L31 "Automated tests assert outcomes produced by deterministic code."
  - Lesson: keep large specification sharding lossless and mechanically verifiable via line-range digests rather than prose summaries.
  - Taken: `shardDocumentLossless` and `verifyLosslessShards` in `plugin/lib/prd-section.mjs` backed by `plugin/lib/line-ranges.mjs`.
- r/Frontend discussion on automated WCAG accessibility CI workflows (community post, studied 2026-12-07, via reddit)
  - https://www.reddit.com/r/Frontend/comments/1o7euvi/we_automated_our_accessibility_workflow_heres/ "We automated our accessibility workflow, here's what we did"
  - Lesson: pair automated DOM/keyboard WCAG 2.2 AA checks in CI with explicit human review rather than claiming conformance from static markup alone.
  - Taken: real CDP `Tab` `:focus-visible` and keyboard-trap probing plus `WCAG_CRITERIA_MAP` and `--tma` mode in `plugin/lib/ui-layout-check.mjs`.
sweep-receipt: sha256:8be1e5d481733a7cc8e54fbfc2b4ab9c7514b6277ee2d3817c45a34ef48b535e (github, x:need_login, x_fallback, reddit, web, youtube, last30days, hn, arxiv, openalex, lobsters, 17 hits)

position: none (adds PR/worktree safety helpers, lossless PRD sharding, WCAG 2.2 AA CDP auditing, a shared `0600` HITL shell template, and eval snapshot/noise-floor/rollback helpers; no standing private position page is contradicted)

## Considered and rejected

- **Auto-pruning squash-merged worktrees inside `pending.mjs`:** Rejected; deleting a worktree is destructive and can destroy uncommitted scratch files or break an active session referencing that path. `auditWorktrees` stays strictly read-only and flags `safeToPrune` only as advisory metadata.
- **Evaluating `:focus-visible` via programmatic `el.focus()` alone:** Rejected after live headless Chrome testing confirmed programmatic `.focus()` on `<button>` does not activate UA `:focus-visible` rings, causing false positives on clean HTML; dispatching real CDP `Tab` key events verifies true keyboard focus visibility.

## Consequences and kill criterion

- Satisfies two Track 5 ([ADR 0082](0082-track5-dual-host-spill-shell-rc-egress-ratchet-control-matrix-and-cycle-witness.md)) kill criteria ahead of schedule by wiring `plugin/lib/line-ranges.mjs` into `plugin/lib/prd-section.mjs` and `plugin/lib/process-safety.mjs` into `plugin/lib/ui-layout-check.mjs`, while keeping `47` top-level CLIs, `0` npm runtime dependencies, and `0` SCC cycles.
- **Kill / revisit criterion:** If `plugin/lib/pr-safety.mjs` `assessPrMergeReadiness` or `plugin/shared/hitl-wizard.sh` acquires zero runtime invocations across two releases (`v0.57.0`–`v0.58.0`), wire `assessPrMergeReadiness` into `op-status.mjs`/`merged-sweep.mjs` or prune the unused helper.
