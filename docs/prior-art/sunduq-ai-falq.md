---
name: sunduq-ai/falq
pinned: https://github.com/sunduq-ai/falq/tree/32c39b5e2f1ca65bb80e79fed4c4f769428788f6
license: MIT
studied: 2026-12-11
channel: github
domains: infra, guardrails, testing
use-when: deterministic worktree port allocation, browser-blocked port avoidance, and worktree-scoped stale dev-server cleanup
---

# sunduq-ai/falq

Falq allocates deterministic ports per git worktree, filters out Chromium/Firefox unsafe ports (`BROWSER_BLOCKED`), and distinguishes stale dev servers belonging to the current worktree from servers owned by sibling worktrees before terminating anything.

## Evidence
- https://github.com/sunduq-ai/falq/blob/32c39b5e2f1ca65bb80e79fed4c4f769428788f6/src/ports.rs#L46-L50 "const BROWSER_BLOCKED: &[u16] = &[6000, 6665, 6666, 6697];"
- https://github.com/sunduq-ai/falq/blob/32c39b5e2f1ca65bb80e79fed4c4f769428788f6/src/ports.rs#L186-L195 "is held by a stale dev server from THIS worktree"

## Lessons
- Exclude browser-blocked ports during dynamic allocation and scope automatic server termination strictly to the caller's own session/worktree or provably stale/orphan/overstay zombies: touches plugin/lib/runtime-broker.mjs:1; gap; cost low.
