# DevOps eval harness

Runs the devops scenarios through `claude -p`, grades each answer with a second `claude -p` acting as judge, and lists the failures. It calls paid models, so `npm test` never runs it: none of these files matches the `node --test` patterns. The parts `npm test` covers are offline: the parser test, `plugin/tests/devops-eval-judge-reply.test.mjs`, and the scoring test, `plugin/tests/devops-eval-score-results.test.mjs`.

## Files

| File | Does |
|---|---|
| `run-arm.mjs` | writes each scenario's context files into a fresh directory, adds the arm's files, runs the answer |
| `grade-arm.mjs` | judges every answer of one arm and run against the scenario's rubric, writes a report |
| `list-failures.mjs` | prints raw and audited counts per scenario, each failed item with the judge's quote, and the overrides |
| `judge-reply.mjs` | the judge prompt, the reply parser and the override rule; no side effects |
| `score-results.mjs` | the kind of a failed run and the per-mode totals; no side effects |
| `eval-options.mjs` | shared options and paths |

## Arms

| Arm | The answer's directory holds | Report it matches |
|---|---|---|
| `baseline` | the scenario's context files only | `baseline-261117.json` |
| `with-references` | context plus `references/*.md`, with an instruction to start from `references/index.md` | `with-references-261117.json` |
| `with-references-and-note` | the above plus `evals/fixtures/devops-standards.md` as `profile/devops-standards.md` | `with-references-and-note-261117.json` |

## Commands

Run from this folder. Runs land in `$DEVOPS_EVAL_DIR` (default `<os tmpdir>/devops-eval`) as `runs/<arm>-run<n>/<scenario>/` with `argv.json`, `out.json`, `answer.md`, `meta.json` and `judge.json`. A second `--run` label keeps the first run's files.

```
export DEVOPS_EVAL_DIR=/path/to/scratch
node run-arm.mjs --arm with-references --run 1 --only build-3
node grade-arm.mjs --arm with-references --run 1 --only build-3 --report "$DEVOPS_EVAL_DIR/smoke.json"
node list-failures.mjs "$DEVOPS_EVAL_DIR/smoke.json"
```

Options for both scripts: `--arm`, `--run <label>` (default `1`), `--only <id,id>`, `--scenarios <file>` (default `../scenarios.json`; the other-stack generality set is `../scenarios-other-stacks.json`), `--out <dir>` (overrides `DEVOPS_EVAL_DIR`). The runner runs four answers at a time with a 15-minute timeout each. Run one scenario end to end before a batch.

## Models and flags

Answer: `claude -p --safe-mode --model claude-opus-5-5 --disallowedTools Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch --no-session-persistence --output-format json --max-budget-usd 4`. Judge: the same model with `Read,Glob,Grep,Agent,WebSearch` also disallowed, run in an empty `judge-cwd`. Pass the full model id: the settings env remaps the aliases. `meta.json` records the models a run used, and a run that did not use `claude-opus-5-5` is a tooling failure.

## Two pass rates

`meta.json` sets `tooling_failure` as before and names its kind in `failure_kind` (ADR 0043):

- `infra`: the harness failed. Output that is not JSON, a run that did not use `claude-opus-5-5`, or a non-zero exit without `is_error`. A missing `answer.md` and a judge failure count as `infra` too.
- `run`: the CLI reported `is_error` after using the expected model, for example a stop on `--max-budget-usd` (`subtype: error_max_budget_usd`).

A `meta.json` written before ADR 0043 has `tooling_failure: true` and no `failure_kind`; it is recorded as `infra`.

Each `by_mode` entry of the report gives two rates for behaviors and for house behaviors:

| Rate | Behaviors | House behaviors |
|---|---|---|
| Existing, graded runs only | `behaviors_pass / behaviors_total` | `house_pass / house_total` |
| Strict, failed runs kept | `behaviors_pass / strict_behaviors_total` | `house_pass / strict_house_total` |

The strict totals add every behavior of a scenario whose run failed, of either kind, each counted as failed. `tooling_failures` counts both kinds and `run_failures` the `run` kind. The existing rate treats a failed run as never asked and the strict rate as failing everything, so the two bracket the arm's real rate; rerun `infra` failures before comparing arms. Mistakes keep one rate, because an answer that stopped early makes no mistake to count. A kill criterion or comparison recorded before ADR 0043 keeps the existing rate until the maintainer decides otherwise.

## Cost

Measured on Claude Code 2.1.326, 2026-11-17, per scenario:

| Arm | Answer USD | Judge USD |
|---|---|---|
| `baseline` | 0.20 | 0.09 |
| `with-references` | 0.36 to 0.53 | 0.09 to 0.10 |
| `with-references-and-note` | 0.58 | 0.10 |

A full 18-scenario `with-references` arm with its judge costs about USD 11. `grade-arm.mjs` writes the arm's spend into the report's `spend` block; sum the reports to log a task's spend.

## Auditing judge false-fails

The judge is strict and sometimes fails a behavior the answer shows, for example when the answer offers it as a next step or in another language.

1. `node list-failures.mjs <report>` prints each failure with the judge's quote.
2. Open `runs/<arm>-run<n>/<id>/answer.md` and search it for the behavior.
3. Override only where the answer's own text shows the behavior as the rubric line states it. A partial match stays a fail.
4. Add the override to the report's `audit_overrides` as `{ "id": "<rubric id>", "pass": true, "reason": "<what the answer says>" }`. `list-failures.mjs` then prints the raw and the audited counts side by side.
5. Never rerun an answer to settle a disagreement with the judge; audit the quote instead.
