---
name: backnotprop/plannotator
pinned: https://github.com/backnotprop/plannotator/tree/8e46e1c7c12f4ba01a76e7e2d45f9f980e23970d
license: MIT OR Apache-2.0
studied: 2026-12-06
channel: github
domains: agent-skills, platform, frontend
use-when: you build human-in-the-loop plan or diff review surfaces that work cleanly across local files, SSH, containers, and multi-host coding agents
---

# backnotprop/plannotator

Studied on 2026-12-05 at `e2c6e4ac` and re-audited on 2026-12-06 at `8e46e1c7` (`v0.29.20`, dual-licensed `MIT OR Apache-2.0` since PR `#144`). `plannotator` pairs a two-pass hierarchical Markdown plan diff engine (collapsing fenced code blocks, inline code spans, and links into atomic sentinels before word diffing) with frontmatter-adjusted 1-based line citations and dynamic backtick fences in exported feedback.

## Evidence
- https://github.com/backnotprop/plannotator/blob/e2c6e4acdd5992d7796c68fae478d8114067ef0a/adr/decisions/007-portable-guided-reviews-20260815.md#L42-L43 "`(snapshot) → HTML` lives once, in the format package."
- https://github.com/backnotprop/plannotator/blob/8e46e1c7c12f4ba01a76e7e2d45f9f980e23970d/package.json#L7 "MIT OR Apache-2.0"

## Issues and changelog
- https://github.com/backnotprop/plannotator/issues/1134 "Two small gaps make a running Plannotator session hard to reach."
  - Broke: loopback HTTP review servers require port forwarding and session lifetime coupling that break across containers, remote SSH, or closed agent turns (`#551`, `#528`), while `createGuideHtml` still loads external `https://guides.show/v1/` assets offline.

## Lessons
- Generate self-contained `(markdown) -> HTML` decision canvases (`file://` compatible, zero CDN, zero background server) with block-level Click-to-Annotate and 1-click structured Markdown clipboard export: touches `plugin/lib/studio-render.mjs:75` and `plugin/lib/studio.mjs:40`; gap closed in ADR 0072; zero daemon overhead.
- Support `--prev <old.md>` sentinel-protected plan diffing, frontmatter-adjusted 1-based `L<start>-L<end>` block line citations, and dynamic backtick fences in `studio.mjs canvas`: touches `plugin/lib/studio-render.mjs:1` and `plugin/lib/studio.mjs:40`; gap closed in ADR 0076; zero npm dependencies.
