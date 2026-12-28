# 0007: Options considered and rejected

Status: accepted (2026-10-06 to 2026-10-07, recorded 2026-10-17). Extended by [ADR 0069](0069-super-meta-advisor-skill-honest-radar-sweep-domain-ttls-and-kit-manifest.md) (`kit-ctl.mjs inspect` searches this rejected-ideas ledger automatically).

## Context
These options came up while building the kit. Each was tried or measured, and the reason it was dropped is recorded so it is not proposed again without new evidence.

## Decision

| Option | Reason |
|---|---|
| Role persona through `claude --agent` | Replaces the default Claude Code system prompt (kill-test 2026-10-06) |
| Agent `memory:` for accumulated experience | `code-reviewer` ran 97 times with an empty memory directory |
| New MCP servers for GitHub, Figma, Google Docs, OpenProject | Existing CLIs and REST cover them; the Figma MCP cannot read or write comments (amended 2026-11-26: it now reads them through `get_comments` and still cannot post one; REST still covers both, so the rejection stands) |
| Router skill | `/tedy:` autocomplete already lists every command |
| Self-update gate, CHANGELOG | The plugin loads in place from a checkout; git history and release tags are enough. Version parity was rejected here for a personal kit and is superseded by ADR 0011 (2026-10-28): with the public-release goal, `npm test` checks that each release tag holds its own manifest version |
| Blind LLM-judge acceptance | Circular (the judge reads the same style docs), underpowered at 6 pairs, self-preference bias; the edit rate on real approvals replaces it. Fact graders with a no-plugin arm are a different thing, allowed by 0009 |
| Recall ≥ 90% routing target | The skill listing is over budget and is not re-injected after compaction; manual invocation plus routing lines is the path |
| `CLAUDE_CODE_THRIFTY_SONIC=0` | Undocumented internal flag; the report after each push covers Bash-side writes |
| `skillOverrides` for `mattpocock-skills:code-review` | Plugin skills ignore `skillOverrides`; the plugin stays enabled by the user's choice (amended 2026-12-03: the user uninstalled the plugin, so no override is needed and none is set) |
| Footer disclosing AI-drafted review comments | User's decision on 2026-10-07: no disclosure |
| `rtk`-style `PreToolUse` Bash command rewriter (`updatedInput`) and BUSL-1.1 compression engine | Rewriting shell commands mid-hook broke shell chains, heredocs, and subshells upstream (`rtk-ai/rtk` issues `#1155`, `#1282`, `#3157`, `#3864`) and interferes with `git-gate` exact command verification; `engine/` and `proxy/` are BUSL-1.1. Instead `tedy-kit` unwraps `rtk` prefixes in `plugin/lib/shell-unreadable.mjs` so user-installed `rtk` never bypasses gates (ADR 0103) (amended 2026-12-28: the four issues, all closed before this row was written, report no broken heredoc or subshell; `#1109` and the open `#3644` (Windows) do. `rtk` 1.4.0 in a sandbox left most heredocs and `$(…)` alone, but it broke `(/usr/bin/jq . x.json)`, changed what other commands do (open `#3764`, `#5420`, `#5586`, `#3410`, `#5090`) and ignored `Read` deny rules (`#5259`), so the rejection stands) |
| `oraios/serena`-style Python/LSP MCP daemon and per-edit LSP diagnostics | Requires a 38-package Python/LSP runtime (`src/serena/` is GPL-3.0-or-later), forces Read-before-Edit tool lock-in bypassing `no-comments-gate`, and per-edit diagnostics fail noisily mid-refactor; `tedy-kit` remains zero-dependency Node with deterministic `domain-check`/`kit-ctl` checks and compact file line-range anchors (ADR 0103) |

## What it avoids
Re-litigating settled options without new evidence.
