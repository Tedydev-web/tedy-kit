---
name: Fission-AI/OpenSpec
pinned: https://github.com/Fission-AI/OpenSpec/tree/7413e4142d8e1639f03dd718f654b771cc2b874d
license: MIT
studied: 2026-12-18
channel: github
domains: governance, agent-skills, release
use-when: you separate living capability specifications from historical decision records so coding agents read current system contracts without scanning dozens of chronological ADRs
---

# Fission-AI/OpenSpec

Studied on 2026-12-04 at `7413e414` while designing `docs/specs/` and `plugin/skills/advisor/SKILL.md` for `tedy-kit`. OpenSpec maintains permanent living capability specifications synchronized through explicit `ADDED`, `MODIFIED`, `REMOVED`, and `RENAMED` requirement deltas rather than leaving agents to reconstruct current truth from chronological proposals or decision logs.

## Evidence
- https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L12-L14 "you will read delta specs and directly edit main specs to apply the changes."
- https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L27 "never create the root as a side effect: do not run `openspec init` until the user asks for it"
- https://github.com/Fission-AI/OpenSpec/blob/7413e4142d8e1639f03dd718f654b771cc2b874d/skills/openspec-sync-specs/SKILL.md#L77-L81 "- `## ADDED Requirements` - New requirements to add"

## Issues and changelog
- https://github.com/Fission-AI/OpenSpec/issues/557 "found supporting architecture decision records has been very beneficial."
  - Broke: relying on living specs alone lost the historical *why* and rejected alternatives behind architectural choices, whereas relying on ADRs alone lost current state. Closed upstream; solved in `tedy-kit` by pairing 8 living domain specs in `docs/specs/` (current truth) with immutable historical ADRs in `docs/adr/` (rationale and prior art).
- https://github.com/Fission-AI/OpenSpec/issues/662 "OpenSpec currently assumes a flat spec structure (`specs/{capability}/spec.md`)"
  - Broke: creating one spec file per micro-feature fragmented specifications across too many small directories as projects grew. Closed upstream; avoided in `tedy-kit` by bounding `docs/specs/` to eight stable architectural domains (`gates`, `approvals`, `cross-host`, `roles`, `extensibility`, `research-governance`, `caching-and-context`, `three-layer-architecture`) registered in `kit.manifest.json`.

## Lessons
- Pair concise living domain specs (`docs/specs/*.md`, stating how the kit works right now) with historical ADRs (`docs/adr/`, stating why decisions were made), updating the living spec on every `ADDED`, `MODIFIED`, or `REMOVED` capability change: touches `kit.manifest.json:102` and `plugin/lib/kit-checks.mjs:76`; gap closed in ADR 0069; low cost.
- Never initialize specification or governance scaffolding in client repositories as an unasked side effect; keep `tedy-kit` maintainer specs and skills scoped to the kit repository itself: touches `AGENTS.md:3`; gap closed in ADR 0069; zero client session cost.

## Follow-up on 2026-12-18 (`v2.4.1`, `3a369962`)

- https://github.com/Fission-AI/OpenSpec/pull/2417 "Every config read paid for validation and tool discovery, even to print the config path."
  - Skipped validation imports and tool discovery on read-only config lookups (matches `tedy-kit`'s lazy gate dispatch).
- https://github.com/Fission-AI/OpenSpec/pull/2418 "Choosing where to keep skills used to discard edits in every project sharing them."
  - Protected user-edited global skills from silent overwrite during project switches (matches `tedy-kit`'s profile override pinning and `host-sync` prechecks).
