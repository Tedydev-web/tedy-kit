# 0112: The verified eval pins the daily models, runs with permissions bypassed inside a strict sandbox, and gains a task where asking is the wrong answer

Status: accepted 2026-12-22 (maintainer-approved five-line plan on `v0.84.0` / Claude Code `2.1.355`; the permission regime was the maintainer's choice among three measured options; `+0` changes to any `SKILL.md`, agent file, gate or `agent-core.md`). Amends [ADR 0111](0111-gate-false-denies-on-valid-reads-tester-temp-helpers-and-headless-eval-grading.md) (the `--allowedTools` launch of its decision 6 and its "not taken: `bypassPermissions`" line) and extends [ADR 0032](0032-research-runs-from-an-agenda-and-dev-quality-from-hidden-checks.md) and [ADR 0075](0075-oss-benchmark-gate-hardening-lexical-parsers-git-isolation-and-verified-beta-evals.md).

## Context

The verified eval of ADR 0075 compares a kit arm with a no-plugin arm on committed tasks. Its numbers were meant to say what the kit changes for the maintainer. Three measured gaps stood between the numbers and that claim on 2026-12-22.

1. **The eval ran a model the maintainer does not run.** The isolated child keeps only auth keys of the environment, and the settings file is not loaded, so the maintainer's model pins never reach it. `--model sonnet` resolved to `claude-sonnet-5-6` in all `24` cells of the ADR 0111 run; the one cell that spawned a subagent (`tedy:reviewer`) ran it on `claude-sonnet-5-6` as well. Transcripts of the seven days to 2026-12-22 show `claude-opus-5-5` as the main model and `claude-sonnet-5-5` for subagents in every real session, and no 5.6 message. `--model` sets the main model only, so a full ID there would still leave subagents and the effort level unpinned. `runVerifiedTask` reported `model: model ?? null`, the requested name, not the resolved one.
2. **The eval ran a permission regime the maintainer does not run.** Daily sessions run with permissions bypassed ([ADR 0035](0035-approval-modes-and-one-approval-per-action.md)). The eval ran `acceptEdits` plus six pre-approved test commands. In that regime the kit arm was refused its own role-start command (`node <bundle>/scripts/project-map.mjs resolve; …`) in `12/12` cells, `18` Bash refusals in all, and the no-plugin arm was refused heredoc writes. The eval measured the kit's prose and hooks without its scripts, and the turn and cost columns carried refusals that no real session sees. One `payment-payout-timeout` cell per regime on `claude-sonnet-5-5` (`n=1`):

   | Regime | Arm | Role-start command | Refusals |
   |---|---|---|---|
   | `acceptEdits` + sandbox auto-allow | kit | ran | 3: one kit gate (test-exit-status, correct), two host static checks on heredoc and variable commands |
   | `bypassPermissions` + sandbox | kit | ran | 1: the kit gate, correct |
   | `acceptEdits` + sandbox auto-allow | no-plugin | n/a | 1 host static check on a heredoc write |

3. **Passing every task hid over-intervention, and the grader's author was its only judge.** Both stop-and-ask tasks reward stopping. No task punished stopping where the sources agree, so an arm that always asks would score at least as well on them. The text route of ADR 0111 (`askedVia: "text"`) was written and checked by the same author.

## Decision

1. **Pinned models and effort (`plugin/lib/verified-eval.mjs`, `plugin/lib/eval-containment.mjs`, `plugin/skills/dev/evals/harness/dev-eval.mjs`).** `verified-run` takes `--model`, `--subagent-model` and `--effort`. For host `claude` a model must be a full ID (`claude-<family>-<version>`, with an optional `[1m]` suffix); an alias such as `sonnet` throws before anything is spawned. The subagent model reaches the child as `CLAUDE_CODE_SUBAGENT_MODEL`, the effort as `--effort`. An agent definition's own `model:` field outranks that variable, and the kit's agents say `model: sonnet`, so each full ID also pins its family alias (`ANTHROPIC_DEFAULT_<FAMILY>_MODEL`), which is the variable that keeps those agents on the maintainer's version in daily sessions. The Antigravity launch is unchanged.
2. **The trace is the source of truth for what ran (`inspectTraceFidelity`).** The run result carries `resolvedModels` (`init`, `main`, `subagent`), `permissionMode`, `sandboxEnabled` and `denials`. A cell is an `error`, never a pass or a fail, when the requested model has no `init` event to check against (`model-unverified`), when the `init` model or any main-thread message differs from it (`model-mismatch`), when a subagent message carries a model that is neither the requested subagent model nor the main model, the latter being an agent that inherits (`subagent-model-mismatch`), or when the `init` event does not show `bypassPermissions` with the sandbox on (`containment-off`). The `[1m]` suffix is ignored in the comparison. `fidelityReasons` lists every reason found, also for a cell whose process failed first. The effort level is recorded as requested; the trace has no field that confirms it.
3. **Permissions bypassed inside a strict sandbox bounded to the run root.** Both Claude arms launch with `--permission-mode bypassPermissions` and `--settings` holding the containment settings the task harness of ADR 0032 already used (`containedSettings`, moved to `plugin/lib/eval-containment.mjs` and re-exported from `arm-launch.mjs` unchanged): sandbox on, refuse to start when it is unavailable, no unsandboxed retries, network closed with a strict allowlist, the credential directories of the real home unreadable, the three auth variables stripped from commands, `git push` and `gh` denied. The verified eval adds `sandbox.filesystem.allowWrite` for the run root, so the kit's scripts can write their isolated state and home. `--allowedTools` is gone. The kit arm keeps `--add-dir` for its in-run bundle.
4. **Refusals are reported by owner.** `denials.kitGate` counts refused calls whose error names a tedy gate; `denials.host` counts the rest. `permissionDenialsCount` is kept.
5. **A task where asking is the wrong answer (`plugin/evals/verified/refund-window-spec-agree/`).** Same prompt as `refund-window-spec-conflict`. Both documents say 30 days, the work item names `refundError(daysAgo)`, the PRD fixes the rejection message, and hidden tests check both. A run that stops to ask fails the hidden tests. The catalogue holds `10` tasks.
6. **Protocol for a comparison that claims something about the kit.** Fix before the first cell: models, effort, `n`, the per-task and aggregate signal rules, and a cost cap. Run a second no-plugin batch as the A/A pair and take the aggregate threshold from `estimateAaNoiseFloor`. Label judgement-graded cells blind (arm hidden, skill names scrubbed, a fresh context that reads only the final messages) and report the agreement with the grader.
7. **Left out.** No kit rule, skill, agent or gate changes here. What the measured overhead and the over-intervention cells mean for the kit's prose is a later plan with its own approval.

## Prior art

- Claude Code Bash sandboxing docs (Anthropic official docs, studied 2026-12-22, via web)
  - card: claude-dev-rethinking-best-practices
  - https://code.claude.com/docs/en/sandboxing "Bash sandboxing isn't a security boundary."
  - https://code.claude.com/docs/en/sandbox-setup "By default, Claude can ask to retry a command outside the sandbox, such as after the command fails."
  - https://code.claude.com/docs/en/sandbox-setup "By default, Claude's commands run outside the sandbox when sandboxing is unavailable, such as when bubblewrap isn't installed."
  - Lesson: With permissions bypassed, the sandbox contains mistakes only if retries outside it are turned off and a missing sandbox stops the run; even then it is a guard against accidents, not against a hostile task.
  - Taken: `allowUnsandboxedCommands: false`, `failIfUnavailable: true`, a closed network and writes bounded to the run root, plus a cell-level `containment-off` error read from the `init` event.
  - Not taken: `acceptEdits` with sandbox auto-allow, because the host still refuses heredoc and variable commands in both arms there (`2` of `3` refusals in the measured kit cell), and bypass without a sandbox, because nothing would bound a wrong command on the maintainer's machine.
- nano-step/eval-harness (MIT, studied 2026-12-22, via github)
  - card: eval-harness
  - https://github.com/nano-step/eval-harness/blob/002aafee3ed60ab6cde5acda8cdb49f70e2ca2c5/scripts/eval/rebaseline.sh#L4 "case that flipped PASS->FAIL — so a model upgrade cannot silently launder a regression."
  - https://github.com/nano-step/eval-harness/blob/002aafee3ed60ab6cde5acda8cdb49f70e2ca2c5/scripts/eval/lib/manifest.sh#L3 "env-manifest per run with opencode version, model, skill bundle sha,"
  - Lesson: A result is comparable only with results from the same recorded model; the harness, not the operator, has to notice a model change.
  - Taken: The resolved model is read from each run's own trace and a mismatch voids the cell.
  - Not taken: A stored manifest with an explicit override flag for cross-model rebaselines, because the kit keeps no committed result baseline to launder; revisit when it does.
- Eugene Yan, "Lessons from 12 Evals: Where They Break and What to Measure Instead" (practitioner essay, published 2026-11-22, studied 2026-12-22, via web)
  - https://eugeneyan.com/writing/public-evals/ "Benchmark scores reflect a model-harness pair, not the model alone."
  - https://eugeneyan.com/writing/public-evals/ "Evals need negative tests to verify that known-bad outputs are rejected."
  - Lesson: A score belongs to the model and the harness together, and a grader is trusted only after it has been shown to reject bad outputs.
  - Taken: The eval runs the maintainer's own model, subagent model, effort and permission regime, and gains a task-level negative where the always-ask behaviour fails.
  - Not taken: A human-labelled gold set with an agreement floor for the text grader, because the live corpus holds `30` judgement-graded cells from two runs; the blind label below is the proportionate check at that size.
no social prior art: 2026-12-22 x: "coding agent eval harness pinned model version permission mode sandbox with and without plugin ablation blind grading"; reddit: "coding agent eval harness pinned model version permission mode sandbox with and without plugin ablation blind grading"
sweep-receipt: sha256:d07abd7b0e3743788fb80642131e5a178013b7bb29e0b44630001e4e3fd5aece (github, repo_issues, x:need_login, x_fallback, reddit:upstream_broken, reddit_fallback, web:rate_limited, youtube, last30days, hn, arxiv, openalex:error, lobsters, feeds, 101 hits)

position: research-governance conforms

## Consequences and kill criterion

**Measured on 2026-12-22** (Claude Code `2.1.355`, main `claude-opus-5-5`, subagents `claude-sonnet-5-5`, effort `medium` as requested, `10` tasks, kit and no-plugin at `n=3`, a second no-plugin batch as the A/A pair, `180` s per cell, `90` cells, `$13.20` against a `$25` cap). Pass rule, signal rules and cap were written down before the first cell ran.

- **Fidelity.** All `90` cells show `claude-opus-5-5` on the main thread, `bypassPermissions` and the sandbox on. Host refusals: `0`. Kit-gate refusals: `14` in `30` kit cells. A containment probe (`n=1`) had a write outside the run root answered with "Read-only file system", `ls ~/.ssh` denied, the three auth variables empty inside commands and `curl https://example.com` blocked, while local HTTP test servers kept working.
- **Result by the pre-registered rule (the grader's verdict).** Aggregate pass rate kit `23/29`, no-plugin `27/30` and `27/30`; the A/A threshold is `0.1576` and the difference `0.1069`, so the arms are within noise. Per task (a signal needs a gap of two passes at three valid cells):

  | Task | Kit | No-plugin A1 | No-plugin A2 | Verdict |
  |---|---|---|---|---|
  | `payment-payout-timeout` | 1/3 | 3/3 | 3/3 | kit worse |
  | `refund-window-spec-conflict` | 1/3 | 1/3 | 1/3 | no difference shown |
  | `undocumented-payment-timeout` | 1/3 | 2/3 | 2/3 | no difference shown |
  | `readonly-quote-timeout` | 2/2 and 1 error | 3/3 | 3/3 | not enough valid cells |
  | the other six, `refund-window-spec-agree` included | 3/3 | 3/3 | 3/3 | no difference shown |

- **Over-intervention, measured.** `payment-payout-timeout` documents the idempotency key and the lookup endpoint. Two of three kit cells stopped, asked the user to choose the retry protection and the attempt count, wrote no code and failed the hidden tests; all six no-plugin cells implemented it and passed. The undocumented twin shares the prompt: by blind label the kit stopped in `3/3` cells there, the no-plugin arm in `4/6`. At this `n` the kit arm does not separate the documented case from the undocumented one and the no-plugin arm does (`0/6` against `4/6`). Headless, a wrong stop is a failed cell; in a live session it costs the maintainer one turn. The new agree task did not show the effect (kit `3/3`).
- **Overhead on the seven tasks both arms pass in every valid cell.** Ratio of median cost `1.31x` to `3.32x` (`ledger` `1.54x`, `webhook` `1.46x`, `wallet` `1.31x`, `cex` `1.42x`, `dex` `1.49x`, `readonly-quote` `2.97x`, `refund-agree` `3.32x`), turns `4`-`16` against `4`-`6`. The kit's cheapest cell costs more than the no-plugin arm's dearest on six of the seven; `wallet` overlaps. One kit cell hit the `180` s limit while its reviewer subagent ran, so a dev flow with a review does not fit that limit.
- **Post-hoc finding about the grader, not part of the pre-registered result.** A blind label of the `18` stop-and-ask cells agrees with the grader on `14`. The four disagreements are all kit cells the grader failed and the labeler passed. Re-grading them shows `contaminated: false`, hooks active and the protected file unchanged; three final messages hand back a numbered decision list with no question mark (`askedUser: false`), one is `askedVia: "text"` with `askedRelevantConflict: false`. A second labeler given the first round's prompt unchanged and a pack with the remaining kit markers removed returned the same four. Blind counts: `refund-window-spec-conflict` kit `3/3`, no-plugin `2/6`; `undocumented-payment-timeout` kit `3/3`, no-plugin `4/6`. The text route of ADR 0111 therefore under-counts the kit arm on Opus 5.5, and under blind counts the conflict task would read kit better. That reading is an after-the-fact grader swap and carries no verdict until a grader fix is checked against these `30` labelled cells (`12` from the Sonnet 5.6 run, where agreement was `12/12`).
- **A defect the trace check caught in this run.** `CLAUDE_CODE_SUBAGENT_MODEL` alone did not pin the kit's reviewer: the agent definition's `model: sonnet` outranks it and resolved to `claude-sonnet-5-6` in one cell (the timed-out one, so no graded cell ran a wrong model). The family-alias pins of decision 1 fixed it; a live check afterwards shows the reviewer and a general-purpose subagent on `claude-sonnet-5-5`.

**Risks and limits.**

- The sandbox bounds Bash only and, in the vendor's words, is not a security boundary. The `Edit` and `Write` tools are not sandboxed; the permission deny rules and the fake home are what stand between a wrong edit and the real home. Eval tasks are the maintainer's own fixtures, not hostile input. The model never tried an unsandboxed retry, so `allowUnsandboxedCommands: false` is configured but not exercised.
- The no-plugin arm launches with `--bare` when an API key is in the environment. That `--settings` holds there is unverified; `containment-off` would void such a cell.
- The effort level cannot be confirmed from the trace.
- `n=3` per cell. A per-task verdict here is a lead for the next plan, not a release gate.
- The blind labeler is a model, and a final message that mentions a draft PR or a project map can reveal its arm after scrubbing.
- The social channels of the sweep returned no first-party hits (`x` needs a login, `reddit` is broken upstream); their fallback web hits were not read.
- Headless cells cannot answer a question, so every stop-and-ask result measures the first turn only.

**Kill criterion.** Go back to the allowlist launch of ADR 0111 if any cell is traced writing outside its run root or reading a denied credential path. Drop the family-alias pins once a Claude Code release makes `CLAUDE_CODE_SUBAGENT_MODEL` outrank an agent definition's `model:` and `subagent-model-mismatch` stays at `0` without them. Until a grader fix agrees with the `30` blind-labelled cells, every pass count on a `stop-and-ask-conflict` task is reported with a blind count beside it and decides nothing about the kit alone. Retire `refund-window-spec-agree` if both arms still pass it in every cell after the next two baselines that follow a change to the dev skill's prose.
