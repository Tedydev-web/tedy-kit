---
name: pandra-io/pandra
pinned: https://github.com/pandra-io/pandra/tree/4016aa1784d7c8f48829a917043999f252603f2d
license: Apache-2.0
studied: 2026-12-17
channel: github
domains: platform, agent-skills, guardrails
use-when: you separate shared repository or team agent configuration from personal user settings across Claude Code and Codex
---

# pandra-io/pandra

Studied on 2026-12-17 at `4016aa17` (Apache-2.0). `pandra` packages a portable coding-agent setup (`AGENTS.md`, skills, MCP servers, hooks) into one declarative `pandra.toml` that executes on the user's existing Claude Code or Codex harness in an isolated configuration boundary so shared agent setups never clobber personal defaults.

## Evidence
- https://github.com/pandra-io/pandra/blob/4016aa1784d7c8f48829a917043999f252603f2d/README.md#L10 "Pandra runs each agent with your login, in a configuration of its own that leaves your personal setup untouched."

## Lessons
- Keep personal profile defaults (`~/.config/tedy/config.json`, `rules.md`, `voice`) strictly separated from project-scoped facts (`projects/<slug>.json`) and never silently overwrite user-authored host files (`~/.codex/AGENTS.md` managed delimiters, `~/.codex/hooks.json` user-group preservation in `plugin/lib/codex-build.mjs`, ADR 0100).
- Reject adopting `pandra.toml` wrapper runtime as a dependency; `tedy-kit` compiles directly to native host surfaces (`Claude`, `Antigravity`, `Codex`) without an extra outer runner.

## Revisit trigger
Revisit portable single-file agent manifests only if `tedy-kit` adds ephemeral CI or multi-team sandbox profiles that must run with zero local `~/.config/tedy/` state.
