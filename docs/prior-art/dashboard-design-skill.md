---
name: abdiraimov-otabek/dashboard-design-skill
pinned: https://github.com/abdiraimov-otabek/dashboard-design-skill/tree/16253ae8fdb9a04c397baa3f58afc1de90b82d06
license: MIT
studied: 2026-12-16
channel: github
domains: frontend, qa
use-when: a metric needs a target and a small previous count
---

# abdiraimov-otabek/dashboard-design-skill

## Evidence
- https://github.com/abdiraimov-otabek/dashboard-design-skill/blob/16253ae8fdb9a04c397baa3f58afc1de90b82d06/skills/dashboard-design/SKILL.md#L42 "a bullet graph against a target"
- https://github.com/abdiraimov-otabek/dashboard-design-skill/blob/16253ae8fdb9a04c397baa3f58afc1de90b82d06/skills/dashboard-design/references/components.md#L72 "A red −100% for 1 → 0 is noise."
- https://github.com/abdiraimov-otabek/dashboard-design-skill/blob/16253ae8fdb9a04c397baa3f58afc1de90b82d06/skills/dashboard-design/references/components.md#L198 "the target as a short perpendicular line"
- https://github.com/abdiraimov-otabek/dashboard-design-skill/blob/16253ae8fdb9a04c397baa3f58afc1de90b82d06/skills/dashboard-design/SKILL.md#L60 "web: three widths"

## Issues and changelog

The project documents the one-to-zero display failure. Its visual rules are design guidance. Screenshots check layout and cannot establish comprehension.

## Lessons
- Plot the value and target on one zero-based scale in plugin/lib/studio-reply.mjs. Supply direction and period. Keep the previous count visible. Omit qualitative bands when thresholds are unknown.
- Test zero, equality, maximum, long labels and both directions. Reject a layout if the text fallback reverses the result or the target disappears at an endpoint.
