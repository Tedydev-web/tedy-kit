---
name: bmad-code-org/BMAD-METHOD
pinned: https://github.com/bmad-code-org/BMAD-METHOD/tree/c978bf8542c3f13f734dc70356266d40514c3a94
license: MIT
studied: 2026-12-04
channel: github
domains: agent-skills, governance, testing, cost
use-when: you design a maintainer meta-skill that routes across build, scaffold, edit, cut, delete and validate workflows, keeps tests/evals outside shipped skill folders, and tracks retired components
---

# bmad-code-org/BMAD-METHOD

Studied on 2026-12-04 at `c978bf85` while designing `scripts/kit-ctl.mjs` and `plugin/skills/advisor/SKILL.md`. BMAD ships a dedicated `bmad-toolsmith` skill with explicit lifecycle routes (`BUILD`, `SCAFFOLD`, `EDIT`, `CONVERT`, `REVIEW`, `CUT`, `PACKAGE`, `VALIDATE`, `MIGRATE`, `EVAL`) that loads one route reference on demand, keeps evals and script tests outside shipped skill directories, enforces deterministic pre-pass validators, and records retired component names so deleted skills do not linger or get silently reused.

## Evidence
- https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/AGENTS.md#L3 "Edit skill source in `skills/` — never the dogfooded installs in `.agents/`, `.claude/`, or `_bmad/`"
- https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/AGENTS.md#L31 "Automated tests assert outcomes produced by deterministic code."
- https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmad-toolsmith/SKILL.md#L17 "The skill's cases and trigger queries live in `{evals}` and its script tests in `{tests}`, outside the skill, so they never ship with it."
- https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmad-toolsmith/SKILL.md#L49-L50 "Nothing is built or changed until the user has approved a Smithy execution plan."
- https://github.com/bmad-code-org/BMAD-METHOD/blob/c978bf8542c3f13f734dc70356266d40514c3a94/skills/toolsmith/bmod-toolsmith/retired.toml#L1-L2 "A retired name is never reused."

## Issues and changelog
- https://github.com/bmad-code-org/BMAD-METHOD/issues/474 "Installation failed: glob is not defined"
  - Broke: installer and maintainer scripts relied on implicit runtime globals or third-party dependencies missing across user Node environments. Closed upstream; avoided in `tedy-kit` by keeping `scripts/kit-ctl.mjs` zero-dependency on Node built-ins (`node:fs`, `node:path`, `node:url`).

## Lessons
- Route kit evolution and system architecture through a compact router skill (`plugin/skills/advisor/SKILL.md`, ~45 idle tokens) that loads detailed route playbooks (`plugin/skills/advisor/references/*.md`) on demand and keeps tests outside shipped skill folders: touches `kit.manifest.json:110`; gap closed in ADR 0069; low cost.
- Track retired component identifiers in a declarative manifest (`kit.manifest.json` `retired`) and block deletion when live repo files still reference the component: touches `plugin/lib/kit-ctl.mjs:514`; gap closed in ADR 0069; low cost.
- Edit canonical plugin sources under `plugin/` rather than compiled Antigravity bundles or release worktrees: touches `AGENTS.md:23`; gap closed in ADR 0069; low cost.
