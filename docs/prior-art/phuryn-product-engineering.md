---
name: phuryn/product-engineering
pinned: https://github.com/phuryn/product-engineering/tree/cea779f703f4d57a54ece91a3b1a03bd96da7555
license: MIT
studied: 2026-11-18
channel: github
domains: agent-skills, qa
use-when: you want each skill rule tied to the dated incident that taught it and checked by a lint, or you want a fresh reviewer process, of another model family when one can run, whose isolation is verified from its event log
verdict: IMPLEMENTED
stars: 619 (created 2026-10-29)
---

# phuryn/product-engineering

Six plugin packs of skills, a validator and a review runner. All three screen claims hold. (1) Dated cases: each skill keeps its rules in SKILL.md and the incidents behind them in a `receipts.md`. `tools/validate.py` fails a SKILL.md line that opens with a date, the shape a story takes. It also fails any receipts heading that is not a bold rule in SKILL.md. Whether the cases come from three live products cannot be checked in the repo, because `sources.local.json` is uncommitted. (2) `start-here` is a manual-only router (`disable-model-invocation: true`). It checks repository ownership and fetches before it reads. Then it maps what the user has (idea, evidence, small or complex change, bug, release) to the next skill. The router is prose, not code. (3) `independent-review/scripts/review.py` runs Grok, Codex or Claude Code as a fresh read-only process. For Codex it parses the JSON event stream and fails the round on an outside MCP call, a web search, a completed file change, or no successful command. `sources.json` records each upstream skill's ref and a reason for every upstream commit deliberately not ported.

## Evidence
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/tools/validate.py#L221 "opens with its date, the form a story"
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/tools/validate.py#L228 "is not a bold rule in SKILL.md"
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/product/skills/start-here/receipts.md#L7 "a session read a product's docs from a checkout six days behind"
  - note: the receipt under the rule that the skill fetches first, because a stale checkout describes the past
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/product/skills/start-here/SKILL.md#L113 "No session reviews its own work."
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/ai-shipping/skills/independent-review/SKILL.md#L19 "It shares more blind spots than another family would."
  - note: a fresh session of the builder's own model is accepted when no other family can run; the building session itself never is
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/ai-shipping/skills/independent-review/scripts/review.py#L278 "auto: installed Grok, then Codex, then Claude Code."
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/ai-shipping/skills/independent-review/scripts/review.py#L290 "never a subagent, fork or resumed session of this one"
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/ai-shipping/skills/independent-review/scripts/review.py#L781 "a file_change completed; the reviewer changed files during a read-only round."
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/ai-shipping/skills/independent-review/scripts/review.py#L783 "no command succeeded; nothing was read through Codex's shell, so the review is unproved."
- https://github.com/phuryn/product-engineering/blob/cea779f703f4d57a54ece91a3b1a03bd96da7555/sources.json#L2 "record a deliberately unported change under"

## Issues and changelog
- none read (the repository has no issues or PRs as of the pin)

## Lessons
- Run the independent reviewer as a fresh separate process, preferring another model family and falling back to a fresh session of the builder's model, never as a subagent of the author session: touches plugin/skills/dev/SKILL.md:40 (the dev skill spawns the `tedy:reviewer` subagent) and plugin/agents/reviewer.md:5 (pinned to claude-sonnet-5-5); gap; KB note same-family-llm-judges-share-errors (index line 436) backs it; cost medium.
- Accept a review round only when its own event log proves it read something and touched nothing outside the repository (a completed command, no file change, no outside MCP call, no web search): touches plugin/gates/reviewer-gate.mjs:20 (reviewer calls refused before they run); gap, the kit gates calls, and no audit of the finished round was found in plugin/skills/dev/SKILL.md or plugin/skills/review-pr/SKILL.md; cost medium.
- Keep each rule in the skill and its dated incident in a sibling receipts file, and lint that every receipt heading is a stated rule and no story sits in the skill: touches plugin/lib/kit-checks.mjs:109 (skillSectionErrors checks skill sections); overlap in intent, since the kit keeps reasons in ADRs and in the rule text itself, gap in a per-rule lint; cost low.
- Record each upstream skill's ref and a reason for every upstream commit left unported, so a re-sync lists only new changes: touches docs/prior-art/procedure.md:79 (cards pin a sha) and :183 (monthly re-run of saved queries, not per-repo drift); gap; cost low.
