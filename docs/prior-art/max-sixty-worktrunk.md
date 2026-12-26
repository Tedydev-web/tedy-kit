---
name: max-sixty/worktrunk
pinned: https://github.com/max-sixty/worktrunk/tree/056528d53e0b20d787add1cb0f5a0cb409474cc7
license: Apache-2.0
studied: 2026-12-25
channel: github
domains: platform, cost
use-when: you decide from local git alone whether a branch or worktree was merged, squash merges included, and how long that check may take
---

# max-sixty/worktrunk

Studied on 2026-12-25 at `056528d5` (13,136 stars). A command-line tool for git worktrees, written for people who run several coding agents at once. It answers the question of `auditWorktrees` ("was this branch squash-merged?") with the same mechanism, patch ids, and has met the failures of that mechanism in public.

## Evidence
- https://github.com/max-sixty/worktrunk/blob/056528d53e0b20d787add1cb0f5a0cb409474cc7/src/git/repository/integration.rs#L472 "Uses `--verbatim` (not `--stable`) to avoid false positives from"
  - note: `--stable` drops whitespace, so an indentation change gives the same id as the merged one
- https://github.com/max-sixty/worktrunk/blob/056528d53e0b20d787add1cb0f5a0cb409474cc7/src/git/repository/integration.rs#L446 "generator: `git patch-id --verbatim` hashes context lines, and"
  - note: both sides come from `git diff-tree`, which ignores the user's `diff.*` settings; `git diff` and `git log -p` follow them
- https://github.com/max-sixty/worktrunk/blob/056528d53e0b20d787add1cb0f5a0cb409474cc7/src/git/repository/integration.rs#L138 "const PATCH_ID_SCAN_MAX_COMMITS: usize = 500;"
  - note: past the cap a branch counts as not merged, the direction that never deletes

## Issues and changelog
- https://github.com/max-sixty/worktrunk/pull/1820 "to avoid false positives from whitespace normalization"
  - note: merged; the first version of the check already chose `--verbatim`
- https://github.com/max-sixty/worktrunk/pull/2821 "for any user with non-default diff config the two sides never agreed on a byte-identical change"
  - note: merged; one side came from `git log -p`, so a user setting made equal changes look different

Read through the public web pages of GitHub; nothing here was run.

## Lessons
- `isSquashMergedReadOnly` compared a `git diff` with a `git diff-tree` through `patch-id --stable`, so it had both faults: touches `plugin/lib/pending.mjs`; gap closed in ADR 0121.
- worktrunk diffs every commit since the fork, up to 500, in one stream. The kit first keeps only the commits that touch exactly the files of the branch, because it runs at every session start and most branches have no such commit: touches `plugin/lib/pending.mjs`.
- Not taken: the answers kept on disk by commit id, and the simulated merge that runs before the patch ids. The scan is fast enough without a second store.
