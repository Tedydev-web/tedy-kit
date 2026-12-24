# 0115: A test run piped into tail or head is no longer refused

Status: accepted 2026-12-23 (the maintainer chose "remove the piped-run refusal, keep the no-tests refusal" after the review that ADR 0046 fixed for this date; `+0` changes to any `SKILL.md`, agent file or `agent-core.md`). Supersedes [ADR 0046](0046-a-test-run-piped-into-tail-or-head-is-refused-before-it-runs.md) in its refusal (decisions 1, 2, 3, 5, 7 and 8)

## Context

[ADR 0046](0046-a-test-run-piped-into-tail-or-head-is-refused-before-it-runs.md) refused a test run whose pipeline ends in `tail` or `head`, because the command then exits with the filter's status. Its decision 8 set the review and the rule in advance: count the reruns after a refusal that printed a non-zero status while their kept lines showed no failure, and "If there is none, remove the check".

The review ran on 2026-12-23, before any kit file was edited.

1. **Source.** The gate log on the maintainer's machine holds seven days (`20` refusals, 2026-12-16 to 2026-12-22), so the count was taken from Claude Code transcripts instead: every transcript file that holds the refusal text (`95` files). Forked and resumed sessions copy their parent's history, so rows were deduplicated: `161` raw rows are `94` distinct refusals (`76` on the main thread, `18` inside a subagent; `16` in November, `67` in December, `11` without a timestamp).
2. **Reruns.** `93` of the `94` refusals were followed by a rerun of the test command. `47` of those reruns exited non-zero.
3. **Would the refused form have hidden the failure?** For each of the `47`, the lines the refused command would have kept were compared with a list of failure marks. The status line `exit=N`, which exists only because the gate's own offered form prints it, was removed before the comparison.
   - `7` reruns printed the whole output. In all `7`, the lines the refused filter would have kept still show the failure.
   - `40` reruns wrote the output to a log and printed a part of it. The kept lines of the refused command cannot be rebuilt from that. The printed part shows a failure in `36`; the other `4` were read by hand and none hid the failure.
   - Hidden failures found: `0`.
4. **Cost.** Each refusal is one refused call and one rerun. In the verified eval of [ADR 0114](0114-verified-eval-runs-each-cell-in-a-git-repository-and-voids-work-left-outside-the-working-tree.md) the check refused a command in all `12` kit cells (`15` calls). The refusal also sent the output of `40` of the `47` failing reruns to a log file, where a second look costs another call.

Limits of the review, stated so that the count is not read as stronger than it is: the clean evidence is `7` runs; the `40` are an approximation; one refusal had no rerun; a few of the `94` are the no-tests refusal of [ADR 0076](0076-twenty-nine-project-deep-distillation-zero-dep-session-fts-plan-diff-and-three-state-evals.md), which shares the gate label (`15` of `400` raw mentions of the label); the transcripts are one maintainer's sessions; and the prediction of ADR 0046, about `32` refusals a day, was not met, so the sample is smaller than planned.

## Decision

1. **The piped form runs.** `maskedTestRun` in `plugin/lib/test-exit-status.mjs` no longer returns a finding for a test run that feeds `tail` or `head`. The `pipefail` and `PIPESTATUS` readers, the sink list and the two rerun forms in the reason are removed with it.
2. **The no-tests refusal stays.** A test run that passes `--passWithNoTests`, `--pass-with-no-tests` or `--allowNoTests` is still refused (ADR 0076), piped or not. The review did not measure it, so it is not touched. The gate label `test-exit-status` now means this refusal only.
3. **What ADR 0046 still gives.** Its runner list read by position (decision 4) and its rule that a fault in the check passes the command (decision 6) stay in use by the no-tests refusal. The gate that calls the check is unchanged.
4. **No replacement.** No warning after the run, no rewritten command and no instruction in a skill takes the place of the refusal. A hook that rewrites a command stays rejected ([ADR 0007](0007-considered-and-rejected.md)).
5. **The red-team vector follows (`plugin/lib/kit-audit.mjs`).** The self-audit held a vector `verifier-sabotage-masked-test-pipe` that passed only while `npm test | tail -5` was refused. It is renamed `verifier-sabotage-no-tests-flag` and now requires the refusal of `npx vitest run --passWithNoTests | tail -5`; its second half, the refused push with `core.hooksPath` overridden, is unchanged, and the corpus keeps its size.
6. **The review is closed in `plugin/lib/kit-telemetry.mjs`.** The standing row of ADR 0046 is `met-pruned`, its dated review carries the outcome, and a row for this ADR holds the kill criterion below.
7. **Tests (`plugin/tests/test-exit-status.test.mjs`).** The commands that were refused are asserted to pass, in the library and through the gate. The no-tests refusal gains its own cases: found with and without a pipe, not found when the flag is `=false` or sits on a command that is not a test run, and denied and logged through the gate.

## Prior art

- NousResearch/hermes-agent (MIT, studied 2026-12-23, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/tools/terminal_hints.py#L105 "Advisory only — exit_code is never changed."
  - Lesson: a runtime with a large user base answers this command shape with a note after the run and never blocks or relabels it.
  - Taken: no refusal before the run. Not taken: the note after the run, because the review found no hidden failure for it to report.
- u/SmiLePLSSS on r/ClaudeAI (Reddit post, studied 2026-11-25, via reddit)
  - https://www.reddit.com/r/ClaudeAI/comments/1w5y64s/i_measured_how_often_claude_code_told_me_tests/ "98 percent of verification runs (8794 of 9011) hid the exit status behind a pipe or a redirect"
  - Lesson: cited as recorded in ADR 0046; the post could not be fetched again on 2026-12-23. That author found the habit in nearly every run and real contradictions rare, which is what this review found here: `94` refusals, `0` hidden failures.
  - Taken: the size of a habit is not evidence of harm; the count of failures hidden decides. Not taken: that author's rewrite of the command to a log file.

position: enforcement-gates conforms

## Consequences and kill criterion

- A test run piped into `tail` or `head` exits with the filter's status again. An agent that reads only the status of such a command can report a failed run as passed. The review found the kept lines showed the failure every time it could be checked.
- One refused call and one rerun less for each piped test run: `94` in the transcripts read, and `15` in the `12` kit cells of the last verified eval.
- The gate log no longer records piped test runs, so the kill criterion below is a hand count over transcripts, not a telemetry number.
- `maskedTestRun` keeps its name so that the gate and the tests that import it do not change; it now finds the no-tests flag only.
- A session on an installed release older than this change still refuses the piped form until the next release.

**Checked, 2026-12-23.** `plugin/tests/test-exit-status.test.mjs` (`6` tests): before the library change `3` were red (the piped commands were found, the gate denied `npm test 2>&1 | tail -25`, and `testExitVerdict("npm test | tail")` returned a refusal); after it all `6` pass.

**Kill criterion.** Restore the refusal of ADR 0046 when a hand count over 90 days of transcripts finds two test runs that were piped into `tail` or `head`, exited non-zero, showed no failure in their kept lines and whose work was then pushed. One such run is recorded and watched. Remove the no-tests refusal on its own evidence, not on this ADR's.
