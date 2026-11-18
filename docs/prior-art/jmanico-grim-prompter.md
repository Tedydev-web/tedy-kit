---
name: jmanico/grim-prompter
pinned: https://github.com/jmanico/grim-prompter/tree/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf
license: MIT
studied: 2026-11-18
channel: github
domains: security, agent-skills
use-when: writing a threat-model or security-review role, or typing evidence so a claim, an observation and a proposal cannot be confused
verdict: PARTIAL
stars: 533 (created 2026-10-28)
---

# jmanico/grim-prompter

A prompt library with no executable code: 36 architecture packs, each with a quick file and a deep run of six stages (`00-scope-and-evidence` to `05-report-and-handoff`). It adds about 30 method files, a privacy track with GDPR and CCPA profiles, and one `skills/threat-model/SKILL.md`. Quick and deep modes, the stages and the privacy review are present as prompts. PARTIAL because "checkable evidence" is a typed record contract, and the repo says it ships no validator. Nothing in the repo checks a model against it.

## Evidence
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/artifact-contract.md#L206-L221 "| `status` | `observation` / `claim` / `proposal` |"
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/artifact-contract.md#L116 "An evidenced weakness needs observation evidence with purpose `implementation` or `execution`. A description alone cannot establish a weakness."
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/artifact-contract.md#L120 "Implemented controls require observation evidence whose purpose is implementation. Tested controls also require effectiveness evidence and a passed verification referring back to that control."
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/artifact-contract.md#L122 "Without a supplied rubric, keep rating null and status unrated; a rubric the analysis made up is not a supplied one."
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/artifact-contract.md#L666 "This repository does not include a JSON schema or validator, and agent use does not need one."
- https://github.com/jmanico/grim-prompter/blob/2a94457c7bc63ffbc4a44ea50ae645ab8cee26bf/reference/tool-credential-boundaries.md#L14-L18 "Tool description poisoning is indirect prompt injection through tool discovery metadata, a separate input surface from tool results."

## Issues and changelog
- https://github.com/jmanico/grim-prompter/issues/5 "A threat model output looks equally confident whether the agent read the whole codebase or only part of it."
  - Broke: silent coverage gaps. A report read as complete although the agent never opened the auth middleware. Fixed, by the title match, in PR #6 "Expose inspection coverage and unmapped boundaries in reports" (the link between the two was not checked). Files inspected, files skipped with reasons, and suspected but untraced boundaries now appear as explicit gaps.

## Lessons
- Mark every piece of evidence as observation, claim or proposal. A control counts as implemented only on observation evidence, and as tested only on a passed verification: touches plugin/agents/reviewer.md:36 (CONFIRMED needs the line and its proof read this run); overlap; cost low.
- No rating without a supplied rubric, and confidence kept apart from severity: touches plugin/agents/reviewer.md:40; overlap (the kit drops severity and percentages altogether); cost low.
- Coverage is part of the result: list files read, files skipped with reasons, and suspected boundaries the agent could not trace: touches plugin/agents/reviewer.md:52; overlap for files read and skipped; "unmapped boundary" gaps are new; cost low.
- A typed contract with no validator relies on the model's good faith, and the repo says so itself (L666). A kit contract worth typing deserves a lint: touches plugin/scripts/draft-lint.mjs; overlap in practice (the kit lints its drafts); cost low.
- The kit has no threat-model or security-review role. This library is a ready source for one, and its tool-poisoning checklist fits review of MCP config: touches plugin/skills/ (7 roles, none for security); gap; cost high.
