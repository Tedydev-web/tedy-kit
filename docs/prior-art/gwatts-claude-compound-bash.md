---
name: gwatts/claude-compound-bash
pinned: https://github.com/gwatts/claude-compound-bash/tree/b7fa27860b55c577d544d2555e641f13a25285b9
license: MIT
studied: 2026-12-06
channel: github
domains: guardrails, security
use-when: you parse compound shell commands, prefix redirects or heredocs in a PreToolUse Bash gate
---

# gwatts/claude-compound-bash

Studied on 2026-12-06 at `b7fa2786` during the 25-repo OSS benchmark audit to eliminate prefix-heredoc leaks in `shell-segments.mjs` and `shell-program-arguments.mjs`. It walks `mvdan.cc/sh/v3/syntax` AST statements so redirects placed before the command word (`<<EOF git push`, `2>&1 <<EOF ...`) are extracted at statement level while `CallExpr.Args` exposes the real command word, and inspects `sed -i` / `perl -i` in-place write flags separately from read-only stream filters.

## Evidence
- https://github.com/gwatts/claude-compound-bash/blob/b7fa27860b55c577d544d2555e641f13a25285b9/internal/parser/parser.go#L94-L102 "Extract redirects from every statement."
- https://github.com/gwatts/claude-compound-bash/blob/b7fa27860b55c577d544d2555e641f13a25285b9/internal/parser/inplace.go#L66-L77 "inPlaceShort:      'i',"

## Lessons
- Strip statement-leading redirects (including `<<TAG`, `<<-TAG`, and spaced `<< TAG` heredocs) before resolving the command word while remembering leading stdin feeds for bare interpreters: touches `plugin/lib/shell-program-arguments.mjs:25` and `plugin/lib/shell-unreadable.mjs:137`, closing all 3 `knownGitLeaks` in `plugin/lib/kit-audit.mjs` (`0/0` leaks across 213 bash/zsh oracle forms).
