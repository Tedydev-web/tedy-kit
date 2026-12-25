---
name: GMO Flatt Security / Pwning Claude Code in 8 Different Ways
pinned: https://flatt.tech/research/posts/pwning-claude-code-in-8-different-ways/
license: all rights reserved (security research post; short quotes only)
studied: 2026-12-25
channel: web
domains: guardrails, security
use-when: you check shell commands by their text in a gate, or weigh a list of refused options against a list of allowed ones
---

# GMO Flatt Security / Pwning Claude Code in 8 Different Ways

RyotaK, published 2026-01-12. Eight commands that Claude Code before 1.0.93 took for reads and ran without asking, reported to Anthropic and fixed as CVE-2025-66032.

## Evidence
- https://flatt.tech/research/posts/pwning-claude-code-in-8-different-ways/ "because Git parses abbreviated arguments, it was possible to bypass this filtering"
  - note: `git ls-remote --upload-pa=…` passed a pattern that refused `--upload-pack`
- https://flatt.tech/research/posts/pwning-claude-code-in-8-different-ways/ "by introducing an allowlist approach instead of the previous blocklist approach"
  - note: the vendor's fix; the pattern for `sort` had refused `-o` and `--output` and missed `--compress-program`
- https://github.com/advisories/GHSA-xq4m-mc3c-vvg3 "Reliably exploiting this requires the ability to add untrusted content into a Claude Code context window."
  - note: the advisory names `$IFS` and short flags as the parsing errors

## Lessons
- List the options that may pass, not the ones that may not: programs accept shortened names, bundled letters and values from the shell that a refused list does not spell: touches plugin/gates/reviewer-gate.mjs:1; gap closed in ADR 0118; low cost, no real read of the period refused.
