---
name: mralexivy/AutoMode
pinned: https://github.com/mralexivy/AutoMode/tree/ecdc39414799ae17954de6b52e484d1ad3db278c
license: MIT
studied: 2026-11-18
channel: github
domains: cost, guardrails
use-when: Deciding from a change's paths and wording when work needs a stronger model or an independent review, or keeping a keyword list from over-triggering review.
verdict: PARTIAL
stars: 74 (created 2026-10-27)
---

# mralexivy/AutoMode

A Claude Code mod (`hooks/register.ts`, ~50 modules under `hooks/lib/`) that picks model and effort per prompt. Implemented: a layered risk assessment (prompt text, named and edited paths, exported-interface changes, failed checks, a judge model) and a floor that takes Haiku out for critical non-trivial work. Partial: the review is not "always". At pin it is a line injected into the prompt telling the model to call `automode:reviewer`, only on observed critical risk unless `review: prospective` is set. A skipped review only raises a toast at the next task boundary; nothing blocks. The README's 45-51% savings come from the author's committed bench runs (20 and 30 tasks); not re-run here, so unverified.

## Evidence
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/lib/risk.ts#L1-L4 "never raise risk: that sent 14 of 16 benchmark runs to review."
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/lib/risk.ts#L12-L13 "A database schema, not any file named schema: marshmallow's schema.py is its core module"
  - note: `RISK_PATHS` (lines 10-18) are path regexes for auth, migrations, public API, payments and deploy config.
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/lib/consequence.ts#L7-L9 "judge are opinions, so either alone caps at elevated, and only their agreement stands in for hard evidence."
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/lib/consequence.ts#L127-L128 "The judge can raise but never lower the deterministic layers."
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/lib/auto-route.ts#L145-L152 "exclude.haiku = why"
  - note: critical and not trivial also sets Sonnet effort at least high and Opus at least medium.
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/v4.ts#L1269-L1272 "a review only on observed critical risk"
  - note: the review is a pushed prompt line, not a gate.
- https://github.com/mralexivy/AutoMode/blob/ecdc39414799ae17954de6b52e484d1ad3db278c/hooks/v4.ts#L570-L571 "the previous task still had a required review"

## Issues and changelog
- none read (issue titles 155-169 at pin are release, CI-pin and marketing records, no failure and fix)

## Lessons
- Base review triggers on hard evidence (edited paths, operations, a production target), and let topic words or a judge alone reach only the level below, because a word list sent 14 of 16 benchmark runs to review: touches plugin/skills/review-pr/references/stack-checks.md:38 (lens threshold is a domain word list the agent applies to the diff); overlap (kit judges the diff, i.e. observed risk) with a gap: no deterministic path regex, so the threshold call is unchecked; cost low.
- Match risky surfaces by path shape, not bare words (`db/schema`, not any `schema.py`): touches plugin/skills/review-pr/references/stack-checks.md:38; gap; cost low.
- A required step that is only a prompt line gets skipped silently; enforce it at a gate or at least record and surface the skip: touches plugin/skills/dev/SKILL.md:39 (independent review is a prose step; nothing checks a reviewer ran before push); gap; cost medium.
- A model judge may raise a deterministic risk level but never lower it: touches plugin/agents/reviewer.md:36; overlap in spirit (CONFIRMED needs the source read this run); cost low.
