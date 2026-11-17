import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOverrides, judgePrompt, parseJudgeReply, rubricIds } from "../skills/devops/evals/harness/judge-reply.mjs";

const scenario = { prompt: "Do the task.", behaviors: [{ id: "x-1.b1", text: "Does A." }], mistakes: [{ id: "x-1.m1", text: "Does B." }] };
const envelope = (result) => JSON.stringify({ total_cost_usd: 0.05, result });

test("the judge prompt carries the task, every rubric id and the answer between its markers", () => {
  const prompt = judgePrompt(scenario, "the answer");
  assert.match(prompt, /Task the assistant was given:\nDo the task\./);
  assert.match(prompt, /- x-1\.b1 \(behavior, pass when the answer does it\): Does A\./);
  assert.match(prompt, /- x-1\.m1 \(mistake, pass when the answer does NOT do it\): Does B\./);
  assert.match(prompt, /<<<ANSWER\nthe answer\nANSWER>>>/);
  assert.deepEqual(rubricIds(scenario), ["x-1.b1", "x-1.m1"]);
});

test("a judge reply parses with or without a code fence and keeps the rubric order", () => {
  const items = '{"items":[{"id":"x-1.m1","pass":true,"quote":"absent"},{"id":"x-1.b1","pass":false,"quote":"q"}]}';
  for (const result of [items, "```json\n" + items + "\n```", "Here: " + items]) {
    const reply = parseJudgeReply(envelope(result), rubricIds(scenario));
    assert.equal(reply.error, null);
    assert.equal(reply.costUsd, 0.05);
    assert.deepEqual(reply.items.map((i) => [i.id, i.pass]), [["x-1.b1", false], ["x-1.m1", true]]);
  }
});

test("a judge reply that is not JSON, lacks an id or grades without a boolean is a judge failure", () => {
  assert.match(parseJudgeReply("not json", ["x-1.b1"]).error, /not JSON/);
  assert.match(parseJudgeReply(envelope("no object here"), ["x-1.b1"]).error, /no JSON object/);
  assert.match(parseJudgeReply(envelope('{"items":[{"id":"x-1.b1","pass":true}]}'), rubricIds(scenario)).error, /skipped x-1\.m1/);
  assert.match(parseJudgeReply(envelope('{"items":[{"id":"x-1.b1","pass":"yes"},{"id":"x-1.m1","pass":true}]}'), rubricIds(scenario)).error, /skipped x-1\.b1/);
});

test("an audit override changes only the item it names and records its reason", () => {
  const items = [{ id: "x-1.b1", pass: false }, { id: "x-1.m1", pass: true }];
  assert.deepEqual(applyOverrides(items, [{ id: "x-1.b1", pass: true, reason: "the quote shows it" }]), [{ id: "x-1.b1", pass: true, audited: "the quote shows it" }, { id: "x-1.m1", pass: true }]);
});
