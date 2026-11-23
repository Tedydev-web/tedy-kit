# 0043: The devops eval reports its pass rate on two denominators

Status: accepted 2026-11-23 (user decision: the five-line plan approved, with the existing rate kept unchanged next to a strict one).

## Context

`run-arm.mjs` marked a run as a tooling failure when the CLI exited non-zero, its output was not JSON, the CLI reported `is_error`, or the run did not use the expected model. `grade-arm.mjs` counted those runs apart and added none of their behaviors to the totals, so every one of them left the pass rate.

Two different things shared that flag:

- A crash, unreadable output or another model is the harness's fault. Scoring it would measure the harness, not the arm.
- A stop on `--max-budget-usd` is the run's own behavior. If one arm stops on its budget more often, leaving those runs out tilts the comparison in its favour.

No ADR recorded the exclusion as a choice. No recorded kill criterion uses the devops rate: ADR 0009 sets the eval method and ADR 0032 fixes kill criteria for the agenda, compat-check and the dev eval only.

## Decision

1. `run-arm.mjs` writes `failure_kind` next to `tooling_failure`, which keeps its old value:
   - `infra`: output that is not JSON, a run without the expected model in `modelUsage`, or a non-zero exit without `is_error`;
   - `run`: `is_error` after the expected model ran, which includes a budget stop.
   `is_error` is checked before the exit code, because the exit code of a budget stop was not observed: none of the 129 local run records holds an errored run. A budget stop is `run` whether it exits 0 or not. That a budget stop's result lists the expected model in `modelUsage` was not observed either; if it does not, the stop is `infra` and the strict rate equals the existing one until a real stop is checked.
2. `grade-arm.mjs` keeps the existing totals and adds `run_failures`, `strict_behaviors_total` and `strict_house_total` to each `by_mode` entry. A failure of kind `run` adds every behavior of its scenario to the strict totals as failed. The strict rate is `behaviors_pass / strict_behaviors_total`, and the same for house behaviors.
3. A run record written before this ADR has `tooling_failure: true` and no kind; it counts as `infra`, the old behavior. A missing `answer.md` and a judge failure count as `infra` too, since the harness caused them.
4. Mistakes keep one rate: an answer that stopped early makes no mistake, so counting it would raise the mistakes avoided.
5. Comparisons and any criterion recorded before this ADR keep the existing rate until the maintainer decides which rate decides; reports show both.

## Consequences

- An arm that stops on its budget more often now shows a lower strict rate, while the existing rate still matches the committed reports.
- The committed reports under `plugin/skills/devops/evals/` were written before this ADR and hold no strict totals. No eval was rerun.
- A run that fails as `infra` still leaves both rates; it is counted in `tooling_failures` and needs a rerun.
- If the CLI ever reports `is_error` for a failure of its own, such as an API outage after the model ran, that run counts as `run` and lowers the strict rate.

## Prior art

- NousResearch/hermes-agent (MIT, studied 2026-11-23, via github)
  - card: nousresearch-hermes-agent
  - https://github.com/NousResearch/hermes-agent/blob/31a161a6d2b9169dddf6633c096fe038e6925d0f/evals/core_tool_deferral/README.md#L67 "Same-denominator rule: errored runs score 0 and STAY in the accuracy"
  - Lesson: an errored run that leaves the denominator flatters the arm that errs more.
  - Taken: a `run` failure scores 0 in the strict rate. Not taken: scoring `infra` failures, which measure the harness rather than the arm.

no social prior art: 2026-11-23 x: "eval harness errored runs stay in denominator score zero"; youtube: "LLM agent eval errored runs count as failure denominator"

position: eval-gating deviates: the page grades every non-zero exit and API error as FAIL; the kit scores only the CLI's own error as FAIL in the strict rate and keeps harness failures out of both rates, because they measure the harness
