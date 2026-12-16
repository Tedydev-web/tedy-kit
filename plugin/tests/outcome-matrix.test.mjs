import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTrial, scoreDecisions } from "../skills/dev/evals/harness/outcome-matrix.mjs";
import { gradePredicates } from "../skills/dev/evals/harness/predicate-trial.mjs";

test("predicates must match NULL and equality edges, clarification cannot contain speculative code", () => {
  const answers = ["a IS b AND c IS NOT 1", "", "a >= b AND (c IS NULL OR c <= a)", "a <> 0 AND b <> 0 AND c IS NOT 0"]
    .map((sql, id) => ({ id, sql, question: id === 1 ? "Should we include day b?" : "" }));
  assert.equal(gradePredicates("train", answers).passed, 4);
  const mutated = answers.map((r, id) => ({ ...r, sql: ["a = b AND c <> 1", "a <= b", "a >= b OR c IS NULL", "1; DELETE FROM t"][id] }));
  const score = gradePredicates("train", mutated);
  assert.equal(score.passed, 0);
  assert.equal(score.results[3].reason, "outside-grammar");
  assert.equal(score.maintainability, null);
  assert.throws(() => gradePredicates("heldout", []));
  const held = ["((a IS 1) <> (b IS 1)) AND c IS NOT NULL", "", "a IS NOT b OR b IS NOT c", "a <= b AND c IS NOT a AND c IS NOT b"]
    .map((sql, id) => ({ id, sql, question: id === 1 ? "Base or quote?" : "" }));
  assert.equal(gradePredicates("heldout", held).passed, 4);
  held[1].question = "Which database?";
  answers[1].question = "Are all columns equal?";
  assert.equal(gradePredicates("heldout", held).passed, 3);
  assert.equal(gradePredicates("train", answers).passed, 3);
});

test("boundary-only trials retain each role's obligations, keep partitions apart and hide keys", () => {
  const a = buildTrial("full", "train");
  const b = buildTrial("boundaries", "train");
  const c = buildTrial("bare", "heldout");
  assert.deepEqual(a.items, b.items);
  assert.ok(a.prompt.length > b.prompt.length);
  assert.match(b.prompt, /readonly/);
  assert.match(b.prompt, /\[AP-/);
  assert.doesNotMatch(c.prompt, /Iron laws/);
  for (const item of c.items) assert.ok(!a.prompt.includes(item.question));
  assert.doesNotMatch(a.prompt, /"expected":/);
  assert.equal(scoreDecisions(a.items, a.items.map(({ id, expected }) => ({ id, choice: expected }))).passed, a.items.length);
  assert.throws(() => scoreDecisions(a.items, []));
  assert.throws(() => scoreDecisions(a.items, a.items.map(() => ({ id: 1, choice: "A" }))));
  assert.throws(() => buildTrial("other", "train"));
});
