---
name: agentskills/agentskills
pinned: https://github.com/agentskills/agentskills/tree/83021e2be457a9b6679148719c1f6074f0ad975e
license: Apache-2.0
studied: 2026-12-05
channel: github
domains: agent-skills, platform
use-when: you validate SKILL.md frontmatter portability across multi-vendor coding agents or budget skill instruction size
---

# agentskills/agentskills

Studied on 2026-12-05 at `83021e2b` while auditing skill size ceilings and frontmatter portability across `plugin/skills/*/SKILL.md`. The Agentic AI Foundation reference validator enforces compact `name` (`<= 64` chars) and `description` (`<= 1024` chars) limits while keeping detailed reference material in `references/` and `scripts/` loaded on demand.

## Evidence
- https://github.com/agentskills/agentskills/blob/83021e2be457a9b6679148719c1f6074f0ad975e/skills-ref/src/skills_ref/validator.py#L10-L22 "MAX_DESCRIPTION_LENGTH = 1024"

## Lessons
- Keep `SKILL.md` bodies compact with `>= 900` characters of headroom below hard caps by moving historical anti-rationalization tables into on-demand `references/` files: touches `plugin/skills/pm/SKILL.md:42`, `plugin/skills/review-pr/SKILL.md:43`, and `plugin/skills/dev/SKILL.md:42`; gap closed in ADR 0071; saves ~1,000 chars per role invocation.
