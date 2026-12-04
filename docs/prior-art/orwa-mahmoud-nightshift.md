---
name: orwa-mahmoud/nightshift
pinned: https://github.com/orwa-mahmoud/nightshift/tree/08b966b1279763ea8418fcece013659925f2cb0a
license: MIT
studied: 2026-11-18
channel: github
domains: governance, guardrails
use-when: designing an unattended or long agent run that must not stop early, must park owner decisions instead of asking, and must leave a per-item receipt
verdict: IMPLEMENTED
stars: 469 (created 2026-07-14)
---

# orwa-mahmoud/nightshift

Claude Code / Codex / Cursor plugin (bash + PowerShell, bats tests). Screen row holds in code: a PreToolUse hook denies build tools while the plan room is open; the shift plan schema requires a stopping rule and a rejected list (shift-plan.json#L8-L19), while per-item `evidence` is optional (items require only contractId, title, ending, estimateMinutes, scoring, L95); a Stop hook releases only on STOP file, an empty punch list with evidence present, or the deadline; receipts record host token counts per item. Nuance: mechanical parking (`park-needs.sh`) covers only permission-preflight gaps; parking a judgment call is skill text plus a template, and parked entries are surfaced in the next plan-room review, not checked at stop (the stop-time disposition check covers the snag log). Screen flag: created 2026-07-14, out of window.

## Evidence
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/clock-out-gate.sh#L220-L221 "An unreadable punch # list is not zero open: do not release."
  - note: the Stop hook releases only on a STOP file, an empty punch list, or the deadline (header L4-L10).
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/clock-out-gate.sh#L232 "evidence missing — the done clock-out stays blocked until the named files are present"
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/clock-out-gate.sh#L12 "By default a stalled shift is HELD"
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/clock-out-gate.sh#L15 "the file is guarded during a shift, so only a human chooses that."
  - note: L14 names the owner opt-in, `stallMax N` in the rules file, that auto-ends a stalled shift.
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/shared/hardhat-core.sh#L1700 "BLOCKED: the plan room is bound to another conversation."
  - note: `ns_hardhat_plan_room_reason` (L1688) binds the room to one session; the PreToolUse hook matches every tool (hooks/hooks.json L3-L13).
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/skills/nightshift/references/schemas/v1/shift-plan.json#L40 ""stoppingRule": { "type": "string", "minLength": 1 },"
  - note: `rejected` and `stoppingRule` are in the top-level required list (L16, L18); per-item `evidence` is optional.
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/skills/nightshift/references/templates/parking-lot.md#L15-L16 "`rejected-because`, `accepted-tradeoff`. An entry with no disposition is open and waits for the owner"
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/lib/plan-room.sh#L281 "printf 'review parked %s\n'"
  - note: open parking-lot entries are listed when the owner next enters the plan room (L278-L283).
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/hooks/shared/gate-core.sh#L195 "the receipt's runtime section, Tokens and Time totals"
- https://github.com/orwa-mahmoud/nightshift/blob/08b966b1279763ea8418fcece013659925f2cb0a/plugins/nightshift/skills/nightshift/references/shift/direct-mode-decisions.md#L12 "Stop for the owner only when the action is outside the granted coding-work boundary"
  - note: L13 lists publishing, merging, deploying, deleting production data, exposing secrets, spending money and legal or licensing policy.

## Issues and changelog
- none read (last 30 issues/PRs are release and feature PRs; no failure-and-fix thread)

## Lessons
- A Stop hook that blocks until a file-backed checklist is empty and its evidence files exist (STOP file and deadline the only other releases; unreadable list counts as open) turns "Done" into a check: touches plugin/skills/dev/SKILL.md:55 (Done is prose) and plugin/lib/session-hooks.mjs:13 (Stop only nudges AskUserQuestion); gap, and it conflicts with the kit's own note docs/prior-art/private/notes/stop-hook-nudge-with-additional-context.md (nudge, not decision block) — block fits only an armed unattended run; cost medium.
- Stall guard keeps blocking by default; only an owner-edited, hook-guarded rule may auto-release: touches plugin/lib/session-hooks.mjs:38 (stop_hook_active short-circuit) and the S29 criterion in docs/prior-art/private/index.md:903 (loop-counting stop hook); overlap with S29, opposite default (S29 hands back at the cap); cost low.
- Parked decisions carry a closed disposition vocabulary and resurface at the next planning session: touches plugin/shared/decision-points.md:40 (Remote Control draft stub) and plugin/shared/standing-decisions.md:16; overlap (plans/drafts stub + calibration ledger), kit has no disposition vocabulary for stubs; cost low.
- The "stop only outside the coding boundary" list (publish, merge, deploy, delete prod data, secrets, money, license) matches the kit's ask-list: touches plugin/shared/decision-points.md:38-38; overlap; cost low.
- Plan gate enforced by a PreToolUse hook bound to one session, not by prose: touches plugin/skills/dev/SKILL.md:13 (iron law 1 is prose; native plan mode exists); gap; cost medium.
