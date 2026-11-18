---
name: aryehlev/PeerHarness
pinned: https://github.com/aryehlev/PeerHarness/tree/20d2285c5d549d95710a0181d7312d7812427a5c
license: Apache-2.0
studied: 2026-11-18
channel: github
domains: governance, guardrails
use-when: letting an agent draft rules or lessons from user corrections while keeping, sharing and approving them a human-only step the agent session cannot answer
verdict: IMPLEMENTED
stars: 33 (created 2026-11-09)
---

# aryehlev/PeerHarness

Rust workspace (crates ph-core, ph-governance, ph-learning, ph-protocol ...) plus an app with CLI, MCP server and OS confirmation windows. Screen row confirmed: a detector drafts a rule from tokens; inside an agent session every consent step refuses or opens an OS window the session cannot answer; a team rule passes on a majority of the whole electorate counted per member from signed ballots. The author states the agent check is "a guard against accidents, not a security boundary", and that the 0.4.0 audit and fixes were AI-made and not human-reviewed.

## Evidence
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/apps/peerharness/src/consent.rs#L9-L10 "An agent may write a rule down for its user to review //! (`peerharness note`); approving, sharing, voting and installing are the person's."
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/apps/peerharness/src/consent.rs#L17 "that window appear and cannot answer it"
  - note: L20-L22 state the check reads env vars the agent's shell sets, so it is "a guard against accidents, not a security boundary".
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/apps/peerharness/src/mcp.rs#L72 "tools start steps for the user; they never decide for them."
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/apps/peerharness/src/mcp.rs#L74 "only the user's click in that window decides."
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/crates/ph-governance/src/tally.rs#L12 "Majority of the whole electorate."
  - note: L10-L20 also count per member, not per device, give no veto, and let approvals only accumulate.
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/crates/ph-governance/src/tally.rs#L14 "Not voting counts the same as not approving."
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/crates/ph-governance/src/tally.rs#L269 "Some(IgnoreReason::Duplicate)"
  - note: `tally` refuses a wrong charter digest and drops ballots as duplicate, wrong circle, wrong proposal, scope mismatch, not on roll, not in electorate or revoked (L249-L292).
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/crates/ph-protocol/src/signing.rs#L141 "pub fn verify_input("
  - note: returns `BadSignature` on failure (L147-L149).
- https://github.com/aryehlev/PeerHarness/blob/20d2285c5d549d95710a0181d7312d7812427a5c/crates/ph-learning/src/draft.rs#L3 "The text produced here never contains observation text, repository keys or paths:"
  - note: drafts are assembled from fixed templates plus validated tokens and stay drafts until the human edits and redacts them (L4-L8).

## Issues and changelog
- https://github.com/aryehlev/PeerHarness/pull/10 "A rule could carry syntax that Claude Code runs as a shell command when the skill loads"
  - Broke: a shared rule installed as a skill could execute shell on load. Fixed: the check reads the whole file and refuses at least what Claude Code's own patterns would run.
- https://github.com/aryehlev/PeerHarness/pull/10 "Connecting Claude Code rewrote numbers elsewhere in its settings file"
  - Broke: a JSON round-trip of the user's settings turned `1.0` into `1` and lost digits of large integers. Fixed: numbers are written back as they were read.

## Lessons
- The agent may draft a rule or lesson but cannot answer the approval: the approval channel is one the session can open and not drive: touches docs/adr/0022-one-approval-per-publish-at-the-command-prompt.md and plugin/shared/standing-decisions.md:28 (lesson needs the user's yes, written by hand); overlap; cost low.
- Text written into a SKILL.md or command file from outside input must be scanned for load-time shell syntax: the kit writes no such file today (its learned text goes to `review-calibration.md`, read through `review-calibration.mjs match`, not loaded as a skill), and grep found no `!` backtick check in plugin/lib/public-scan.mjs, draft-lint.mjs or comment-scan.mjs; not applicable now, a gap if the kit ever generates skills; cost low.
- Edit the user's Claude settings without a lossy JSON round-trip: touches plugin/lib/publish-approval-settings.mjs:49 and :82 (JSON.parse then JSON.stringify of the whole settings file, so `1.0` becomes `1` and integers past 2^53 lose digits); gap; cost low.
- Rule drafts built from fixed templates plus validated tokens keep observation text and paths out of anything shared: touches plugin/shared/standing-decisions.md:20-23 (the record command stores the user's answer as quoted free text in `--decision`); overlap in intent, the kit stores free text where PeerHarness uses templates; cost low.