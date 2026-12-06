---
name: gastownhall/beads
pinned: https://github.com/gastownhall/beads/tree/c9d5848a9f844883f269ec59442bb95a0fdc5311
license: MIT
studied: 2026-12-06
channel: github
domains: guardrails, product-pm, security
use-when: you write lock-conflict refusal messages that batch agents read, or protect lock files from self-service deletion
---

# gastownhall/beads

Studied on 2026-12-06 at `c9d5848a`. Git/Dolt-backed agent issue tracker (`bd`) whose claim-conflict refusal handler (`internal/storage/issueops/claim.go`) documents a live production failure (`wy-yuclk`): whenever a lock-conflict error message names a force-release command or unlock path, agents pattern-match it into an automatic unclaim-and-claim steamroller over live concurrent holders.

## Evidence
- https://github.com/gastownhall/beads/blob/c9d5848a9f844883f269ec59442bb95a0fdc5311/internal/storage/issueops/claim.go#L217-L220 "// Do not name a release command here — not `bd unclaim`, not"

## Issues and changelog
- Naming `remove <lockfile>` or `unclaim --force` in a lock-refusal error turns a concurrency guard into a copy-paste bypass instruction for the blocked agent (`wy-yuclk`).

## Lessons
- Remove the `remove ${path}` self-delete hint from `record-lock.mjs` and hard-deny agent Bash/Write/Edit access to `<state>/locks` in `profile-guard-gate.mjs`: touches `plugin/lib/record-lock.mjs:23` and `plugin/gates/profile-guard-gate.mjs:80`; gap closed in ADR 0076; zero runtime cost.
