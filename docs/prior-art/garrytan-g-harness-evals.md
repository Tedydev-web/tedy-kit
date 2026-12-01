---
name: garrytan/g-harness-evals
pinned: https://github.com/garrytan/g-harness-evals/tree/f4dc3dff41f1edc39beedfbe71b50cb0245209d7
license: MIT
studied: 2026-11-18
channel: github
domains: evals, cost
use-when: you decide where a must-follow rule goes (CLAUDE.md, system prompt, per-turn hook, skill) or compare harnesses on cost per solved task
verdict: IMPLEMENTED
stars: 158 (created 2026-11-05)
---

# garrytan/g-harness-evals

Not archived. Code is MIT; findings, docs and data are CC BY 4.0 (THIRD_PARTY_NOTICES.md line 5), so findings are described, not quoted. The recursive tree is truncated (30,465 entries, almost all `docs/benchmarks`); top-level `runner/`, `harnesses/`, `findings/` were listed per subtree. Implemented: a per-turn route hook that emits the rule only when the adapter sets a flag, an equal-size placebo (both files 289 bytes), clustered paired statistics, and cost per solve with a 95% range. The rule-placement result is dev-grade by its own caveat: 10 public tasks, one repetition, one model per harness.

Nuance against the screen row: on Claude Code (Opus 5.5) the addendum reports the system prompt and the startup file at 30 of 30 turns, the per-turn hook at 26, a one-time copy at 23 and no rule at 18; an unmentioned skill did nothing (18 against 17), and naming the skill in the prompt reached 30 of 30. The placebo arm was not run on Claude Code.

## Evidence
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/harnesses/claude-code/routes/he-route-hook.sh#L3-L8 "[ "$(cat "$1" 2>/dev/null)" = emit=1 ] || exit 0"
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/runner/stats/frontier.ts#L128-L134 "export function costPerSolve("
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/runner/stats/paired.ts#L16-L24 "Items in one cluster are not independent"
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/runner/stats/paired.ts#L19-L20 "Anything else blocks the"
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/findings/rule-placement/addendum-details.md#L10 "Claude Code (command line, Opus 5.5)"
  - note: CC BY 4.0, described not quoted. Per-arm turn counts for Claude Code: system prompt and startup file 30/30, per-turn hook 26/30, one-time copy 23/30, no rule 18/30.
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/findings/rule-placement/README.md#L11-L12 "Naming the skill fixed it on Claude Code."
  - note: CC BY 4.0, described not quoted. The unmentioned skill was opened 0 times in 30 turns on Claude Code; naming it in the prompt gave 30/30.
- https://github.com/garrytan/g-harness-evals/blob/f4dc3dff41f1edc39beedfbe71b50cb0245209d7/findings/harness-cost/README.md#L10-L14 "Cost per solved task on Opus."
  - note: CC BY 4.0, described not quoted. Pass rates of 71-79% could not separate seven harness setups; cost per solved task on Opus differed about twofold, mostly from cache writes of re-sent context; 14 of 20 tasks scored the same in every cell

## Issues and changelog
- none read

## Lessons
- On Claude Code a must-follow rule did best in the startup file or system prompt, the per-turn hook came second, and a skill the prompt does not name was never opened: touches plugin/shared/rules-template.md:3 (always-on rules imported from `~/.claude/CLAUDE.md`), plugin/hooks/hooks.json:73-81 (SessionStart and Stop only, no UserPromptSubmit) and KB note skill-auto-activation-measured-rates (index line 38); overlap on startup-file rules, and supports the kit's habit of invoking role skills by name; cost low.
- A rule given once fades on later turns of a session, so re-state it rather than trust one injection: touches plugin/lib/session-hooks.mjs:117 (re-states the active role only after compaction) and KB note compaction-preserve-line-plus-sessionstart-compact-hook (index line 288); overlap; cost low.
- Give an instruction arm an equal-size placebo so an effect is attributed to the content, not to extra bytes or an interruption: touches KB card affaan-m/ECC (index line 642, placebo arm); overlap in the KB, gap in the kit (no live eval runner, docs/adr/0011-kit-development-standard-canon.md:29); cost medium.
- Compare setups by cost per solved task with a range, and check task difficulty first, because easy tasks hide pass-rate gaps: touches KB note claude-4-7-tokenizer-inflates-token-counts (index line 397) and docs/adr/0014-kit-artifacts-meet-quota-techniques.md:86; overlap; cost medium.
