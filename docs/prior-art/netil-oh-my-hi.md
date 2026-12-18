---
name: netil/oh-my-hi
pinned: https://github.com/netil/oh-my-hi/tree/bcea7652726ef369c159bc9b8a6ad919000a24fe
license: MIT
studied: 2026-12-17
channel: github
domains: platform, frontend, agent-skills
use-when: you design read-only multi-host configuration inspection, startup context budgeting, or harness analytics across Claude Code and Codex
---

# netil/oh-my-hi

Studied on 2026-12-17 at `bcea7652` (MIT). `oh-my-hi` inspects both Claude Code (`CLAUDE_CONFIG_DIR`) and OpenAI Codex (`CODEX_HOME`) config/usage directories side by side, stores parsed token and catalog metadata in monthly SQLite files, and serves a read-only local HTTP dashboard showing skills, hooks, rules, plugins, MCP servers, and startup context cost.

## Evidence
- https://github.com/netil/oh-my-hi/blob/bcea7652726ef369c159bc9b8a6ad919000a24fe/SPEC.md#L6-L9 "Each tool is discovered by its config directory (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`); a tool whose directory is absent is skipped, and present tools appear side by side via the scope selector."
- https://github.com/netil/oh-my-hi/blob/bcea7652726ef369c159bc9b8a6ad919000a24fe/SPEC.md#L11 "Parses harness configuration and usage data, stores results in SQLite, and serves an interactive dashboard via a local HTTP server."

## Lessons
- Discover installed hosts cleanly from their canonical config directories (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `~/.gemini`) and skip absent hosts without noisy errors: adopted in `plugin/lib/codex-build.mjs`, `plugin/lib/config-explain.mjs`, and `plugin/lib/profile.mjs` (ADR 0100).
- Keep configuration visibility read-only and zero-daemon (`tedy config explain` and `tedy studio cockpit`) instead of adding a local HTTP server or CRUD write daemon that expands port/CSRF/profile-guard attack surface.

## Revisit trigger
Reconsider a read-only local server or richer `studio cockpit` config view only if users onboard >3 non-CLI teammates or maintain >15 active project maps needing frequent cross-project diffs.
