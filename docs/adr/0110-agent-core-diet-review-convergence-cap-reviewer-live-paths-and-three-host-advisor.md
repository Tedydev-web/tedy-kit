# 0110: Confound-isolated prose diet (`agent-core.md` < 190 lines), 3-round review convergence cap, `reviewer.md` live-path enforcement, and three-host `advisor` alignment

Status: accepted 2026-12-18 (user-approved Chặng 4 — ADR 0093 Batch B prose and workflow improvements stacked strictly after the mechanical mutation-radar PR, with `+0` changes to gate or library runtime code). Extends [ADR 0093](0093-unhobbling-denial-contracts-reviewer-cwd-and-prompt-hygiene-audit.md) and [ADR 0100](0100-codex-adapter-effective-config-eval-pruning-and-gate-precision.md).

## Context

Following Anthropic's updated Claude Code guidance (`claude.dev/blog/rethinking-claude-code-best-practices/`, 2026-12-16) and live 14-day telemetry audited during ADR 0108/0109, four pure prose/workflow gaps remained intentionally deferred from mechanical code PRs (per Iron Law 6 confound isolation):

1. **Always-loaded `plugin/shared/agent-core.md` exceeded Anthropic's `< 200`-line target (`228` lines):** Hard line-wraps and a 10-line ASCII folder tree inflated line count without adding rules, increasing always-loaded instruction overhead on Claude Code, Antigravity, and Codex.
2. **No review-round convergence cap and a >300-line reading contradiction:** `plugin/skills/review-pr/references/follow-up.md` had no explicit cap against open-ended automated re-review loops, while `plugin/skills/review-pr/SKILL.md` (`every file in the diff, in full`) contradicted `plugin/agents/reviewer.md` (`For files larger than 300 lines, search with rg -n first and read only the needed line slice`).
3. **20/week `reviewer-gate` denies on worktree script copies:** When reviewing kit worktrees, `tedy:reviewer` subagents invoked relative `plugin/scripts/...` instead of the absolute live `<plugin>` root passed by the caller, and `plugin/agents/reviewer.md` did not yet reflect the read-only `git remote` allowance added in ADR 0109.
4. **Stale dual-host wording in `plugin/skills/advisor/SKILL.md`:** Despite full Codex CLI support shipped in ADRs 0100 and 0107, `advisor/SKILL.md` still named only `Claude Code` and `Antigravity` in its frontmatter and Step 2.

## Decision

1. **Trim `plugin/shared/agent-core.md` to `< 190` lines (`138` lines) without removing any core law:**
   - Unwrap redundant hard-wrapped prose lines, condense the 10-line default `./docs` ASCII tree into a 1-line list, and inline the 4-line step-check template while preserving all 15 sections, `The Floor`, `Claim Discipline`, `Simplicity First` (`6-rung ladder`, `**Never cut:**`), `Surgical Changes`, `Guardrails`, `Before Sending`, `Skipped / Not checked / Risk`, `UNVERIFIED:`, and `runPromptAndDenialHygiene` invariants.
2. **Add 3-round review convergence cap and reconcile `>300`-line reading (`plugin/skills/review-pr/references/follow-up.md`, `plugin/skills/review-pr/SKILL.md`):**
   - Add Step 5 (`Convergence cap (3 rounds)`) under `## Re-review` in `plugin/skills/review-pr/references/follow-up.md` stopping incremental comments/replies only on a recurring 3-round thread (while new `<last>..<head>` commits still run Step 3), escalating persistent spec disagreements to direct user/author or PM resolution, and explicitly keeping unresolved security, auth, signing, money, or data-loss defects `still open` (blocking merge, never deferred to a PM ruling) until verified fixed in code or explicitly accepted by the user.
   - Reconcile Step 4 (`4. **Read.**`) in `plugin/skills/review-pr/SKILL.md` (`every file in the diff (files >300 lines: rg -n + needed slice)`) with `plugin/agents/reviewer.md` while keeping `review-pr/SKILL.md` under its `8,100`-char cap.
3. **Eliminate worktree script-copy denies and document `git remote` in `plugin/agents/reviewer.md`:**
   - Clarify at the very first `<plugin>/scripts/` invocation that `<plugin>` must always resolve to the absolute live installed `<plugin>` root from the caller prompt, never relative `plugin/scripts/...` or `<worktree>/plugin/scripts/...` even when reviewing a kit worktree, and list read-only `remote` (`-v`/`--verbose`, `get-url`) under `## Commands` `- git:`.
4. **Align three-host wording in `plugin/skills/advisor/SKILL.md`:**
   - Name `Claude Code`, `Antigravity`, and `Codex` in both frontmatter `description:` and Step 2 while staying well below the `9,000`-char cap.
5. **Preserve strict confound isolation:** `0` changes to any gate or library runtime code, `0` npm runtime dependencies, `47` top-level CLIs.

## Prior art

- claude.dev / Rethinking Claude Code best practices (Anthropic official blog, studied 2026-12-18, via web)
  - card: claude-dev-rethinking-best-practices
  - https://code.claude.com/docs/en/best-practices "Bloated CLAUDE.md files cause Claude to ignore your actual instructions!"
  - Lesson: Keep always-loaded core instruction files concise (`< 200` lines), resolve conflicting reading directives, and cap automated review loops at 3 rounds before escalating to humans.
  - Taken: `< 190`-line `agent-core.md`, 3-round convergence cap in `follow-up.md`, reconciled `>300`-line reading in `review-pr/SKILL.md`, explicit live `<plugin>` script-path guidance in `reviewer.md`, and 3-host wording in `advisor/SKILL.md`.
- anthropics/skills (Apache-2.0, studied 2026-12-10, via github)
  - card: anthropics-skills
  - https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/claude-api/shared/harness-audit.md#L126 "The model tends to follow a denial's widest reading"
  - Lesson: Explicit positive command forms and separation of prose edits from gate-code PRs prevent confounded attribution and recurring subagent denials.
  - Taken: Confound-isolated prose PR stacked cleanly after ADR 0109, explicitly stating live `<plugin>/scripts/...` vs relative `plugin/scripts/...`.
no social prior art: 2026-12-18 x: "Claude Code CLAUDE.md under 200 lines review convergence 3 rounds"; reddit: "Claude Code CLAUDE.md 200 lines review loop cap"
sweep-receipt: sha256:a296b44c55b968f9bf036b86b0afa97a5994f792f3ac08af2c70a02101de37ec (github, repo_issues, x, reddit:upstream_broken, web:rate_limited, youtube, last30days, hn, arxiv, openalex, lobsters, feeds, 142 hits)

position: instruction-writing conforms

## Consequences and kill criterion

- **Positive:** Cuts `agent-core.md` by ~40% in line count (`228` -> `<190`) with zero rule loss, aligns `review-pr/SKILL.md` with `reviewer.md` under the `8,100`-char ceiling, caps futile multi-round review loops at 3 rounds, closes the prompt gap behind 20/week worktree-script `reviewer-gate` denies, and brings `advisor/SKILL.md` to 3-host parity.
- **Negative / Risk:** Unwrapping prose into longer single lines changes line-level diff granularity on future `agent-core.md` edits; personal `~/.agents/shared-core.md` files on existing workstations will continue reporting benign drift warnings until synced by the user.
- **Kill / revisit criterion:** Check `gate-log.jsonl` after 14 days of live reviews (`kit-ctl.mjs trace-slice --days 14`): if worktree script-copy denies on `reviewer-gate` remain `> 5/week`, escalate from prose to a deterministic caller-prompt pre-flight check; revisit the 3-round convergence cap only if real PRs regularly resolve on round 4 without human sync.
