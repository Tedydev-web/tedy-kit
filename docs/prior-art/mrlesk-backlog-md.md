---
name: MrLesk/Backlog.md
pinned: https://github.com/MrLesk/Backlog.md/tree/31f74334356fa3547dedd1b67bc7b3b7305a9a2c
license: MIT
studied: 2026-12-25
channel: github
domains: product-pm, governance
use-when: you show a person what waits on them across repositories, or decide where finished work files go
---

# MrLesk/Backlog.md

Studied on 2026-12-25 at `31f74334` (README only). Tasks, plans and decisions as Markdown files in Git, with a terminal board, a browser view and a command line that agents share.

## Evidence
- https://github.com/MrLesk/Backlog.md/blob/31f74334356fa3547dedd1b67bc7b3b7305a9a2c/README.md#L90 "**Waiting for you** inbox"
  - note: one inbox of what a person must do, beside the full board
- https://github.com/MrLesk/Backlog.md/blob/31f74334356fa3547dedd1b67bc7b3b7305a9a2c/README.md#L200 "Both keep their IDs and dependency links, stay readable with"
  - note: finished and dropped tasks move to folders of their own and can be restored; nothing is deleted

## Issues and changelog
- Not read; the lesson rests on the documented behaviour only.

## Lessons
- Show what waits on the person apart from the full list, and move a finished file out of the working folder without deleting it: touches `plugin/lib/pending-works.mjs` and `plugin/lib/publish-batch.mjs`; gap closed in ADR 0119; low cost.
- Its tasks carry an id in the file, so grouping is given. Drafts here carry none, so the chat that makes a file is recorded instead.
