---
name: oraios/serena
pinned: https://github.com/oraios/serena/tree/4ae5e870e05804d7c05f296f199848061670bbcf
license: GPL-3.0-or-later since v2.0.0, with src/solidlsp under MIT
studied: 2026-12-24
channel: github
domains: guardrails
use-when: you consider a hook that nudges or refuses a tool call to change which tool the agent picks, or weigh what a refusal costs when the command also did other work
---

# oraios/serena

An MCP server that gives coding agents symbol-level reads and edits through language servers. Studied for its hooks and its memory rules only; ADR 0007 rejects it as a dependency, and nothing was copied from the GPL part.

## Evidence
- https://github.com/oraios/serena/blob/4ae5e870e05804d7c05f296f199848061670bbcf/docs/02-usage/030_clients.md#L133 "not generally recommended for standard use"
  - note: the authors recommended their own reminder hook for seven months, then stopped

## Issues and changelog
- https://github.com/oraios/serena/issues/2204 "The snapshot silently never happened, and we only noticed later."
  - Broke: a hook that refuses the third search in a row also dropped the download and the snapshot in the same shell command. A comment of 2026-10-25 counts 6 wrong refusals in 9. Open on 2026-12-24.

## Lessons
- A refusal drops the whole command, so a gate should refuse for what a command does and not for how it is spelled: touches plugin/lib/shell-segments.mjs:1; gap closed for heredocs, functions and `case` in ADR 0117; low cost.
