import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cases, gradeAnswers, responsePrompt } from "../skills/dev/evals/harness/response-eval.mjs";
import { reviewLeads } from "../skills/dev/evals/harness/lead-review.mjs";

const hash = createHash("sha256").update(responsePrompt("B")).digest("hex");
const answers = cases.map(({ id, formats, facts }) => ({ id, format: formats[0], facts, lead: "sample " + id }));
const trial = { arm: "B", model: "claude-a-1", requestedModel: "claude-a-1", answers, scores: gradeAnswers(answers), promptSha256: hash };
const judge = "claude-b-1";
const fake = (rows) => rows.map(({ id, lead }) => ({ id, faithful: !lead.startsWith("Sai"), useful: !lead.startsWith("Sai") }));

test("lead drift cannot become a pass or change the deterministic score", () => {
  const seen = [];
  const result = reviewLeads(trial, judge, { run(rows) {
    seen.push(JSON.stringify(rows));
    const scores = fake(rows);
    if (seen.length === 2) scores.find(r => rows.find(x => x.id === r.id).lead === "sample qa").useful = false;
    return scores;
  } });
  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]);
  assert.doesNotMatch(seen[0], /expected|claude-a-1|sample short/);
  assert.equal(result.review.drift, 1);
  assert.equal(result.review.items.find(i => i.id === "qa").status, "drift");
  assert.equal(result.review.humanAgreement, null);
  assert.equal(result.code.planMatches, 17);
  assert.equal(result.code.deliveryVerified, null);
});

test("independent anchors stay out of prompts and invalid or stale trials have no verdict", () => {
  const anchors = [{ id: "qa", lead: "Sai sample", faithful: false, useful: false }];
  const r = reviewLeads(trial, judge, { anchors, run: fake });
  assert.deepEqual(r.review.humanAgreement, { matches: 2, comparisons: 2 });
  assert.equal(r.review.status, "uncalibrated");
  assert.ok(r.review.items.every(i => i.status === "unscored"));
  assert.throws(() => reviewLeads(trial, judge, { anchors: [...anchors, ...anchors], run: fake }));
  for (const invalid of [{ reason: "bad" }, { promptSha256: "stale" }, { scores: null }, { model: judge }]) {
    assert.throws(() => reviewLeads({ ...trial, ...invalid }, judge, { run: fake }));
  }
  for (const bad of [() => [], rows => rows.map(() => ({ id: 1, faithful: true, useful: true })), rows => fake(rows).map(x => ({ ...x, useful: 1 }))]) {
    assert.throws(() => reviewLeads(trial, judge, { run: bad }));
  }
});
