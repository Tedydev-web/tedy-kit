import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { MODEL } from "../skills/devops/evals/harness/eval-options.mjs";
import { failureKind, tallyByMode } from "../skills/devops/evals/harness/score-results.mjs";

const scenario = (id, mode = "build") => ({
  id,
  mode,
  behaviors: [{ id: `${id}.b1`, kind: "expert" }, { id: `${id}.b2`, kind: "expert" }, { id: `${id}.h1`, kind: "house" }],
  mistakes: [{ id: `${id}.m1` }]
});
const doc = { scenarios: ["a-1", "a-2", "a-3", "a-4", "a-5"].map((id) => scenario(id)) };
const meta = (extra = {}) => ({ cost_usd: 0.3, turns: 4, seconds: 60, models: [MODEL], tooling_failure: false, failure_kind: null, ...extra });
const items = (id, passes) => [`${id}.b1`, `${id}.b2`, `${id}.h1`, `${id}.m1`].map((x, n) => ({ id: x, pass: passes[n], quote: "q" }));
const parsed = (extra = {}) => ({ is_error: false, subtype: "success", result: "answer", modelUsage: { [MODEL]: {} }, ...extra });

test("a crash, unreadable output or another model is an infra failure, the CLI's is_error is a run failure", () => {
  assert.equal(failureKind(0, parsed()), null);
  assert.equal(failureKind(1, parsed()), "infra");
  assert.equal(failureKind(null, parsed()), "infra");
  assert.equal(failureKind(0, null), "infra");
  assert.equal(failureKind(0, parsed({ modelUsage: { "claude-other": {} } })), "infra");
  assert.equal(failureKind(0, parsed({ is_error: true, subtype: "error_max_budget_usd" })), "run");
  assert.equal(failureKind(1, parsed({ is_error: true, subtype: "error_max_budget_usd" })), "run");
  assert.equal(failureKind(1, parsed({ is_error: true, modelUsage: {} })), "infra");
});

test("a failed run of either kind counts every behaviour of its scenario as failed in the strict totals only", () => {
  const results = [
    { id: "a-1", meta: meta(), items: items("a-1", [true, true, true, true]) },
    { id: "a-2", meta: meta(), items: items("a-2", [true, false, false, true]) },
    { id: "a-3", meta: meta({ tooling_failure: true, failure_kind: "infra", models: [] }), tooling_failure: true },
    { id: "a-4", meta: meta({ tooling_failure: true, failure_kind: "run" }), tooling_failure: true },
    { id: "a-5", meta: meta(), items: items("a-5", [false, true, true, false]) }
  ];
  const { byMode, graded } = tallyByMode(doc, results);
  assert.deepEqual(byMode.build, {
    scenarios: 5,
    tooling_failures: 2,
    behaviors_pass: 4,
    behaviors_total: 6,
    house_pass: 2,
    house_total: 3,
    mistakes_avoided: 2,
    mistakes_total: 3,
    run_failures: 1,
    strict_behaviors_total: 10,
    strict_house_total: 5
  });
  assert.deepEqual(graded.filter((g) => g.tooling_failure).map((g) => [g.id, g.failure_kind]), [["a-3", "infra"], ["a-4", "run"]]);
});

test("a result written before failure kinds, a missing answer and a judge failure are infra and still count as failed in the strict totals", () => {
  const results = [
    { id: "a-1", meta: { tooling_failure: true, is_error: true }, tooling_failure: true },
    { id: "a-2", meta: meta(), tooling_failure: true },
    { id: "a-3", meta: meta(), judge_failure: true, items: null }
  ];
  const { byMode, graded } = tallyByMode(doc, results);
  assert.equal(byMode.build.tooling_failures, 3);
  assert.equal(byMode.build.run_failures, 0);
  assert.equal(byMode.build.behaviors_total, 0);
  assert.equal(byMode.build.strict_behaviors_total, 6);
  assert.equal(byMode.build.strict_house_total, 3);
  assert.deepEqual(graded.map((g) => g.failure_kind), ["infra", "infra", "infra"]);
});
