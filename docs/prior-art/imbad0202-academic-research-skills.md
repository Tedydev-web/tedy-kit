---
name: Imbad0202/academic-research-skills
pinned: https://github.com/Imbad0202/academic-research-skills/tree/96b59ed8bc5454e3409c4c475c612df37d47d083
license: CC-BY-NC-4.0 (ideas and short quotes only, nothing copied)
studied: 2026-12-25
channel: github
domains: guardrails, security, evals
use-when: you decide which shell commands a read-only subagent may run, or whether a check of a command string can prove that it only reads
---

# Imbad0202/academic-research-skills

A set of Claude Code skills for writing and reviewing papers. Its agents are fenced by a PreToolUse hook. The hook file, its tests' names and the issues about it were read; nothing was run.

## Evidence
- https://github.com/Imbad0202/academic-research-skills/blob/96b59ed8bc5454e3409c4c475c612df37d47d083/scripts/ars_write_scope_guard.py#L21 "DENIED WHOLESALE. A single-phase agent may not run any Bash;"
  - note: the fenced agents search with Grep and Glob instead
- https://github.com/Imbad0202/academic-research-skills/blob/96b59ed8bc5454e3409c4c475c612df37d47d083/scripts/ars_write_scope_guard.py#L25 "`rg --pre`/`git grep -O`/`sort --compress-program`/"
  - note: named there as read commands that start other programs; the author's reason for refusing an allowed list as well as a refused one

## Lessons
- A command string cannot prove that a command only reads: the answer depends on the option, the environment and the version of the program. Refusing the shell whole is the only complete answer, and it costs the reads: touches plugin/gates/reviewer-gate.mjs:1; not adopted, because a review reads history through git; the limit is stated in ADR 0118.
