---
name: Dicklesworthstone/destructive_command_guard
pinned: https://github.com/Dicklesworthstone/destructive_command_guard/tree/cd97c41bff4d9ea631a05fe5f85dd4c080aa2001
license: MIT with a rider that grants no rights to OpenAI, Anthropic or anyone acting for them
studied: 2026-12-24
channel: github
domains: guardrails, security
use-when: you change how a PreToolUse gate reads shell text (heredocs, inline code, compound commands), or weigh a parser per language against a narrow accepted shape
---

# Dicklesworthstone/destructive_command_guard

A Rust hook that refuses destructive shell commands for several coding agents. Because of the licence rider only the README, the issues and one release note were read; no source file was opened and nothing was copied.

## Evidence
- https://github.com/Dicklesworthstone/destructive_command_guard/blob/cd97c41bff4d9ea631a05fe5f85dd4c080aa2001/README.md#L632 "Heredoc and inline script scanning uses a three-tier pipeline designed for performance and accuracy:"
  - note: a regex trigger, then extraction, then pattern matching on a syntax tree per language
- https://github.com/Dicklesworthstone/destructive_command_guard/blob/cd97c41bff4d9ea631a05fe5f85dd4c080aa2001/README.md#L688 "Timeout (default: 50ms)"
  - note: extraction also stops at 1 MB, 10,000 lines and 10 heredocs per command

## Issues and changelog
- https://github.com/Dicklesworthstone/destructive_command_guard/issues/674 "The heredoc delimiter is quoted, so the shell passes the body to `node` untouched, and `node` runs it as JavaScript."
  - Broke: any option after `node` hid the receiver, so the body was read as shell and refused. Closed on 2026-12-05 in v0.18.0 by recognising the options.
- https://github.com/Dicklesworthstone/destructive_command_guard/issues/751 "Swift scripts usually start with an `import`, and interpolation is common, so this affects many ordinary `swift -` heredocs."
  - Broke: a receiver the guard does not know sends it to guess the language from the body, and a Swift script is read as Python. Open on 2026-12-24; a search for "heredoc" finds 195 issues in that repository.

## Lessons
- Take the receiver of a heredoc from the command line, never from the body, and accept only receivers whose options the gate can already parse: touches plugin/lib/shell-segments.mjs:1; gap closed in ADR 0117; low cost.
- Judging bodies language by language brings a steady flow of false refusals. Reuse the rules the gate has for `-c` and `-e` code, and leave every other receiver refused: touches plugin/lib/shell-unreadable.mjs:1; overlap; no cost.
