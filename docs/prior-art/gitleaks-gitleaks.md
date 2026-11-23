---
name: gitleaks/gitleaks
pinned: https://github.com/gitleaks/gitleaks/tree/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c
license: MIT
studied: 2026-11-23
channel: github
domains: security, guardrails
use-when: you weigh scanning outgoing commits for secrets, or how to live with a pattern scanner's false positives
---

# gitleaks/gitleaks

A Go binary that finds secrets with a pattern list, in a repository's history, a folder or standard input. Read on 2026-11-23: the README at the pinned commit and the closed issues with "false positive" in the title, sorted by reactions.

## Evidence
- https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/README.md#L177 "You can configure the behavior of `git log -p` with the `log-opts` option."
- https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/README.md#L193 "it can be convenient to use a baseline"
- https://github.com/gitleaks/gitleaks/blob/5f6ec56cfa6f8c67648d863582c7ae2f206d5c1c/README.md#L488 "If you are knowingly committing a test secret that gitleaks will catch you can add a `gitleaks:allow` comment to that line"

## Issues and changelog
- https://github.com/gitleaks/gitleaks/issues/579 "I can see the situation where a secret could be found during the pre-commit hook routine"
  - Broke: a hook that refuses stopped commits whose match was not a real secret, with no way to say so at the line. Fixed: the inline `gitleaks:allow` comment.

## Lessons
- A history scan is `git log -p` over a commit range with a pattern list on the added lines. Touches plugin/lib/pushed-claude-settings.mjs; overlap: the kit reads the same patch for the commits a push sends; cost: none, no binary is added.
- A pattern scanner that refuses needs a way to pass a known test value: an inline comment, an ignore file or a baseline report. Touches plugin/gates/git-gate.mjs; gap closed another way: the kit asks the user instead of refusing, so no allow list is kept; cost: a question on every push that carries a fixture.
