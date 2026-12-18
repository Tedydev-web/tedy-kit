---
name: blader/humanizer
pinned: https://github.com/blader/humanizer/tree/a32f24407364c74c812b43c15926d638bee1e072
license: MIT
studied: 2026-12-18
channel: github
domains: product-pm, agent-skills
use-when: you strip AI drafting leftovers and chatbot wrappers from PR comments, Doc/Figma notes, or human-facing drafts
---

# blader/humanizer

Studied on 2026-12-06 at `a32f2440` (`v4.0.0`). Prose-editing skill cataloging structural LLM tells (`Staging`, `Rhythm by rule`, `Inflation`, `Formatting by rule`, `Leftovers`, `Wrong reader`) and guarding against prompt-injection tags embedded inside edited text.

## Evidence
- https://github.com/blader/humanizer/blob/a32f24407364c74c812b43c15926d638bee1e072/SKILL.md#L25 "- **Leftovers.** Chat wrappers and drafting moves never meant for the reader."

## Issues and changelog
- Model-specific buzzword lists age quickly across releases, whereas structural chatbot wrappers (`Certainly!`, `I hope this helps`, `Great question`, `As an AI`) and invisible Unicode injection characters remain deterministic defects in teammate-facing drafts.

## Lessons
- Reject chatbot wrapper leftovers and unsafe Bidi/Tag/mid-word zero-width Unicode mechanically in `draft-lint.mjs` before PR/Doc/Figma drafts reach user approval: touches `plugin/lib/draft-lint.mjs:1` and `plugin/lib/unicode-safety.mjs:1`; gap closed in ADR 0076; low cost.

## Follow-up on 2026-12-16

- https://github.com/blader/humanizer/blob/a7d8ee075f06e624024beac0d4485b179a5e16ab/SKILL.md#L29 "Copy direct quotations exactly"
- https://github.com/blader/humanizer/blob/a7d8ee075f06e624024beac0d4485b179a5e16ab/SKILL.md#L30 "a cause and a correlation"
- https://github.com/blader/humanizer/blob/a7d8ee075f06e624024beac0d4485b179a5e16ab/SKILL.md#L33 "Use writing samples for style only."

Protect conditions, quantities and attribution when shortening text. Retain identifiers a reader needs to find the actual control.

## Follow-up on 2026-12-18 (`v5.0.0`, `a7d8ee07`)

- https://github.com/blader/humanizer/issues/324 "When the reader already knows the term and the acronym is not used later, the parenthetical adds nothing."
  - Flagged redundant parenthetical English glosses in multilingual technical prose; aligns with `tedy-kit`'s Vietnamese writing-craft discipline (`plugin/shared/writing-craft.md`).
