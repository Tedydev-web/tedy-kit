---
name: avhn/secret
pinned: https://github.com/avhn/secret/tree/c0278a71424722305c67ef079a29e7153e82c575
license: GPL-3.0
studied: 2026-12-11
channel: github
domains: security, guardrails
use-when: studying clean-room patterns for names-only secret inspection, selective key injection, and auto-clearing clipboard handoff for AI coding agents
---

# avhn/secret

A GPL-3.0 CLI and agent plugin (studied clean-room only; zero code copied) separating names-only inspection (`show`), selective env/template execution with output redaction (`run`), and timed clipboard copy (`clip`, auto-clearing after 45 seconds unless the clipboard changed).

## Evidence
- https://github.com/avhn/secret/blob/c0278a71424722305c67ef079a29e7153e82c575/README.md#L15-L18 "**Secret lets a coding agent run commands that need your credentials while the"
- https://github.com/avhn/secret/blob/c0278a71424722305c67ef079a29e7153e82c575/README.md#L72-L79 "- **Clipboard**: `secret clip FILE KEY [SECONDS]` copies a value and clears it"

## Issues and changelog
- none read with failures (studied clean-room from README architecture only; GPL-3.0 code never read or copied).

## Lessons
- Separate read-only inspection (`inspect`), selective blind execution (`run`), and timed auto-clearing clipboard handoff (`clip`) as a zero-daemon accident-prevention broker so secrets never enter the LLM context or session transcript: touches plugin/lib/env-safe.mjs:1; gap; cost low.
- Hash-check the clipboard before clearing after the TTL so timed wipes never erase unrelated content the user copied later, and pass only the digest (never the secret) to the cleanup timer: touches plugin/lib/env-safe.mjs:1; gap; cost low.
