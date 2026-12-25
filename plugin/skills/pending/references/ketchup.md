# Ketchup — Fast Executive Catch-Up & Recall Capsule

Load this reference when the user asks for a fast catch-up after a break, compaction, or context switch (`"ketchup"`, `"catch up"`, `"bắt kịp"`, `"đang làm dở gì"`, `"where did we leave off"`).

## 1. Zero-LLM Mechanical Gather First

Run these three read-only commands before summarizing anything (never reconstruct status from memory):

1. `node <plugin>/scripts/pending.mjs list --all` — names every work with its files (`blocked by:` on a blocked one), unpushed commits, dirty/detached worktrees, safe-to-prune worktrees, draft PRs and scheduled items; read it, never paste it. Plain `list` is the seven-row version for the reply.
2. `node <plugin>/scripts/handoff.mjs list` (and `node <plugin>/scripts/handoff.mjs check <latest-handoff>` when one exists) — surfaces `HEAD` drift, `Reversals and Do-Not-Repeat`, `UNVERIFIED:` working hypotheses, and the `First Safe Step`.
3. `node <plugin>/scripts/tedy.mjs session recap [session-id]` (or `node <plugin>/scripts/tedy.mjs session recent --limit 5` to pick a session) — zero-LLM deterministic recap of turn count, token footprint `(~Nt)`, top-5 tools, newest-first touched files, and redacted last ask/reply without spending model tokens reading raw transcripts.

## 2. Executive Catch-Up Format (`<= 100` words, Highest Risk First)

Write the prose catch-up in **at most 100 words**, strictly ordered by risk so urgent hazards are never buried behind routine housekeeping:

1. **Broken or drifted state first:** `HEAD` drift, dirty/detached/reflog-only worktrees, failing checks, or `UNVERIFIED:` hypotheses that must not be treated as settled facts.
2. **Human-gated items next:** drafts ready to publish, unpushed commits, and draft PRs awaiting one user decision.
3. **External blockers third:** items marked `blocked by: <dependency>` that cannot move until the dependency clears.
4. **Quiet housekeeping last (1 line max):** scheduled items (count only) and clean `safe-to-prune` worktrees.

## 3. Tagged Recall Capsule (Closed Status Vocabulary)

Follow the `<= 100`-word catch-up with a compact bullet list (1 line per active thread/branch/draft) using ONLY these six closed status tags:

- `[merged #N]` — verified merged in git or GitHub (`#N` is the PR number).
- `[in flight]` — active branch, PR, or worktree with unfinished local work.
- `[blocked by: <dep>]` — stopped by a technical or external dependency (cannot proceed even if the user says go).
- `[gated by: human]` — ready to run or publish, waiting only on the user's decision or `[AP-<8hex>]` confirmation.
- `[waiting on external]` — handed off to a teammate, reviewer, or CI run.
- `[done]` — verified completed and archived via `pending.mjs done`.

Close with the single `First Safe Step` (one concrete next command or decision, no multi-option menu).
