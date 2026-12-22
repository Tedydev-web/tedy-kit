---
name: UiPath/coder_eval
pinned: https://github.com/UiPath/coder_eval/tree/d8cc7844b3bafccf6166c2daf1be4313de76406e
license: Apache-2.0
studied: 2026-12-22
channel: github
domains: evals, cost
use-when: you build an eval where the agent may stop and ask, with scripted or simulated user turns in one resumed session
---

# UiPath/coder_eval

A sandboxed eval framework for coding agents with YAML task suites, A/B experiments and a dialog mode that plays the user. Studied on 2026-12-22 for the question "how to grade a run that stops to ask, without reading its prose": it replays authored user turns inside one agent session, grades once after the last turn, and has already paid for the cost-accounting trap of a resumed Claude Code session.

## Evidence
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/DIALOG_MODE.md#L23 "A good agent asks a clarifying question instead of guessing when the"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/DIALOG_MODE.md#L33 "Dialog mode multiplies cost and"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/DIALOG_MODE.md#L90 "A simulated user would paraphrase them"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/DIALOG_MODE.md#L129 "A turn that still fails after its retries, exhausts"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/DIALOG_MODE.md#L303 "A simulator that could read the reference would leak it into the dialog and the"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L1852 "No LLM plays the user, so the dialog needs no `claude` CLI, no credentials"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L1869 "`run_limits.turn_timeout` bounds each turn."
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L672 "Optional: pin to specific commit"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/TASK_DEFINITION_GUIDE.md#L688 "The framework automatically ignores `.venv`, `.git`, `__pycache__`, `node_modules`"
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/src/coder_eval/sandbox.py#L418 "Clone a git repository into the sandbox."
- https://github.com/UiPath/coder_eval/blob/d8cc7844b3bafccf6166c2daf1be4313de76406e/docs/agents/CLAUDE_CODE.md#L224 "whole session, so a resumed turn books only what changed since the session's"

## Issues and changelog
- https://github.com/UiPath/coder_eval/pull/221 "a resumed CLI restores its session's running totals, so turn 2's `model_usage` and `total_cost_usd` cover turns 1 and 2."
  - Broke: every turn after the first was billed again for all the turns before it, 88 of 89 multi-turn tasks in one published run and an 11% overstatement of the whole run. Fixed: a resumed turn books what Claude Code reports minus what the same session reported on its previous turn.
- https://github.com/UiPath/coder_eval/pull/246 "authored prompts sent verbatim, in order, in one agent session, without an LLM user."
  - Broke: nothing; before it every dialog needed an LLM simulator. Added: a fixed list of authored turns replayed verbatim, with the simulator fields rejected at load time.

## Lessons
- A fixed authored reply inside one resumed session measures "does the agent ask" by the end state, with no model playing the user and no added variance from a paraphrasing simulator (`DIALOG_MODE.md` L90, `TASK_DEFINITION_GUIDE.md` L1852). Touches `traceConflictAsk` in plugin/lib/verified-eval.mjs:146, which reads the final message for a question mark; gap, the kit's stop-and-ask tasks are graded on the first turn's prose; medium cost.
- On a resumed Claude Code session `total_cost_usd` and `modelUsage` are session totals, while the top-level `usage` is the turn's own (PR 221, reproduced on Claude Code 2.1.355 on 2026-12-22: turn 2 `modelUsage` cache reads 263581 = 91091 of turn 1 + 172490 of turn 2). Touches any cost column that sums per-turn results; gap for a two-turn cell; low cost, take the last result as the cell total and the difference as the turn.
- Whoever answers for the user must not hold the reference, or the agent is graded against an answer it was handed (`DIALOG_MODE.md` L303). Touches the design of a scripted reply on a stop-and-ask task, where the reply is the user's decision and therefore is the answer; partial, the reply has to be withheld from a run that already edited the source; low cost.
- A failed turn ends the dialog and later turns are not sent; limits apply per turn (`DIALOG_MODE.md` L129, `TASK_DEFINITION_GUIDE.md` L1869). Touches the 180 s cell limit of `runVerifiedTask`; overlap; none.
- Dialog mode multiplies cost and variance, so single-shot stays the default where extra turns measure nothing (`DIALOG_MODE.md` L33). Touches the fix tasks that never stop; overlap, a reply is sent only to a run that stopped; none.
- A task starts either in a repository pinned to one commit or from copied files that arrive without `.git`, so "is the agent inside a repository" is set by the task source (`TASK_DEFINITION_GUIDE.md` L672 and L688, `sandbox.py` L418). Touches `runVerifiedTask` in plugin/lib/verified-eval.mjs, which wrote inline fixture files into a bare folder; gap, the kit prints a different no-map hint inside a git work tree; low cost, one fixed base commit per run and a void for work left outside the working tree.
