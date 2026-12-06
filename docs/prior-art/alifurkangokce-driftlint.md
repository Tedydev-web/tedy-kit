---
name: alifurkangokce/driftlint
pinned: https://github.com/alifurkangokce/driftlint/tree/4568adad21c380a5ac7d86e0b6e0a75cef715bb0
license: MIT
studied: 2026-12-06
channel: github
domains: governance, agent-skills, release
use-when: you verify that commands, paths and twin instruction files referenced in CLAUDE.md, AGENTS.md and skills still exist on disk
---

# alifurkangokce/driftlint

Studied on 2026-12-06 at `4568adad` during the 25-repo OSS benchmark audit to compare agent-instruction drift checks against `kit-checks.mjs`. `driftlint` indexes `package.json` scripts and `Makefile` targets per directory scope and flags `dead-command` whenever `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or a skill instructs an agent to run a script that was renamed or deleted.

## Evidence
- https://github.com/alifurkangokce/driftlint/blob/4568adad21c380a5ac7d86e0b6e0a75cef715bb0/src/checks/deadCommands.ts#L66-L72 "A command the context file tells the agent to run, but that no longer exists."
- https://github.com/alifurkangokce/driftlint/blob/4568adad21c380a5ac7d86e0b6e0a75cef715bb0/src/checks/deadCommands.ts#L98-L103 "is not in ${where} at this scope."

## Lessons
- Cross-check every `npm run <script>` in maintainer docs, specs, workflows and advisor playbooks against `package.json` `scripts` during `kit-ctl.mjs check`: touches `plugin/lib/kit-checks.mjs:260` and `plugin/lib/kit-ctl.mjs:295`; closed in ADR 0075.
