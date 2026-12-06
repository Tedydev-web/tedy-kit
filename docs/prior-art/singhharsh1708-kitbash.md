---
name: singhharsh1708/kitbash
pinned: https://github.com/singhharsh1708/kitbash/tree/56c452f4d5dd2ad40ddc889793aca600898c168e
license: Apache-2.0
studied: 2026-12-06
channel: github
domains: agent-skills, cost, platform
use-when: you enforce standing versus lazy context token budgets or strip UTF-8 BOMs from cross-OS skill and hook inputs
---

# singhharsh1708/kitbash

Studied on 2026-12-06 at `56c452f4` during the 25-repo OSS benchmark audit to compare formal skill-manifest budgets (`standing` vs `budget`, `lazy` vs `eager` disclosure) and Windows UTF-8 BOM handling against `kit.manifest.json` and `antigravity-hook.mjs`.

## Evidence
- https://github.com/singhharsh1708/kitbash/blob/56c452f4d5dd2ad40ddc889793aca600898c168e/packages/cli/src/ksf.ts#L16 "context: { budget: number; standing: number;"
- https://github.com/singhharsh1708/kitbash/blob/56c452f4d5dd2ad40ddc889793aca600898c168e/packages/cli/src/ksf.ts#L40-L43 "return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;"

## Lessons
- Separate standing description cost (`< 1,024` chars) from lazy body caps (`<= 9,000` chars) and strip UTF-8 BOMs (`0xfeff`) before parsing frontmatter or hook JSON: overlap with `plugin/lib/kit-checks.mjs:121`, `plugin/shared/domain-overlays.md` (`0` standing tokens), and BOM stripping in `plugin/lib/antigravity-hook.mjs`.
