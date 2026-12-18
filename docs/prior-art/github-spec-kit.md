---
name: github/spec-kit
pinned: https://github.com/github/spec-kit/tree/ef49c03881f773da55019f50bc41156a6334ec43
license: MIT
studied: 2026-12-18
channel: github
domains: agent-skills, product-pm, governance
use-when: an agent kit must stay tracker-neutral while separating capability extensions from process presets and guarding against unvetted community presets
---

# github/spec-kit

Re-verified on 2026-12-18 at `ef49c038` (`v1.5.1`). GitHub's spec-driven development kit for coding agents. Its core stays tracker-neutral, separating capability extensions from stackable process presets (`docs/presets/overview.md`), while warning that community catalogs are discovery channels rather than security endorsements.

## Evidence
- https://github.com/github/spec-kit/blob/ef49c03881f773da55019f50bc41156a6334ec43/docs/presets/overview.md#L6-L7 "Extensions add capabilities; presets change how existing"
- https://github.com/github/spec-kit/blob/ef49c03881f773da55019f50bc41156a6334ec43/docs/presets/overview.md#L11 "are discovery channels, not security endorsements."

## Issues and changelog
- Upstream `v1.5.1` tightened community extension/preset validation workflows (`.github/scripts/validate_community_preset.py`, `.github/scripts/check_extension_version_bump.py`) and dropped `context: fork` frontmatter from skills where subagent isolation broke session continuity (`#3185`).

## Lessons
- Separate capability packs (`plugin/trackers/`, `plugin/deployers/`), per-project process (`tracker.flow` in project maps), and personal policy (`rules.md` / `config.json` in user profile): taken across `plugin/trackers/` and `plugin/lib/project-map.mjs`.
- Treat external skill/preset catalogs strictly as untrusted data requiring primary-source code verification before adoption: aligns with `tedy-advisor` iron law 1 and `prior-art-verify.mjs`.
- Not taken: `.specify/` repository scaffolding sprawl and `context: fork` on interactive role skills (`tedy-kit` runs roles inline per ADR 0023).
