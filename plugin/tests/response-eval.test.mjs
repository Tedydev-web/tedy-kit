import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readerHtml, readerItems } from "../skills/dev/evals/harness/response-reader.mjs";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { cases, gradeAnswers, responsePrompt, scoreTrial } from "../skills/dev/evals/harness/response-eval.mjs";

const answers = cases.map(({ id, formats, facts }) => ({ id, format: formats[0], facts, lead: id === "short" ? "blue" : id === "sha" ? "72fda09" : id === "rename" ? "function drawChart() {}" : "Kết luận để đọc đối chiếu." }));
const result = (rows) => ({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(rows), modelUsage: { sonnet: {} } });

test("reply guidance reaches each role and only the candidate gets the extra instructions", () => {
  for (const role of ["advisor", "dev", "review-pr", "tester", "devops", "pm", "pending", "setup"]) {
    const skill = readFileSync(new URL("../skills/" + role + "/SKILL.md", import.meta.url), "utf8");
    assert.match(skill, /shared\/decision-points.md/);
  }
  assert.equal(responsePrompt("A1"), responsePrompt("A2"));
  assert.doesNotMatch(responsePrompt("A1"), /html_preview/);
  assert.match(responsePrompt("B"), /html_preview[\s\S]*html_render/);
  assert.throws(() => responsePrompt("other"));
  assert.doesNotMatch(responsePrompt("B"), /"formats"|approvedAnswers/);
});

test("score exact facts apart from visual selection, including unnecessary visuals and unavailable tools", () => {
  assert.equal(gradeAnswers(answers).planMatches, cases.length);
  const bad = structuredClone(answers);
  bad.find(r => r.id === "latency").facts.release = "0.45";
  bad.find(r => r.id === "sha").format = "bar";
  bad.find(r => r.id === "blocked").format = "line";
  const scores = gradeAnswers(bad);
  assert.equal(scores.planMatches, cases.length - 3);
  assert.equal(scores.facts, cases.length - 1);
  assert.equal(scores.format, cases.length - 2);
  assert.equal(scores.extraVisuals, 2);
  for (const invalid of [[], [...answers, answers[0]], [answers[1], ...answers.slice(1)], null, [{ id: "unknown" }]]) {
    assert.throws(() => gradeAnswers(invalid));
  }
});

test("process and model failures cannot earn points, measured zero and missing usage remain distinct", () => {
  const row = result(answers);
  const proc = { status: 0, stdout: JSON.stringify(row) };
  const good = scoreTrial(proc);
  assert.equal(good.scores.planMatches, cases.length);
  assert.deepEqual(good.scores.leadReview, { status: "pending", required: 17 });
  const usage = { input_tokens: 10, output_tokens: 8, cache_read_input_tokens: 7, cache_creation_input_tokens: 6 };
  assert.equal(scoreTrial({ ...proc, stdout: JSON.stringify({ ...row, usage, stop_reason: "end_turn" }) }).tokens, 31);
  assert.equal(good.costUsd, null);
  assert.equal(good.tokens, null);
  assert.equal(scoreTrial({ ...proc, stdout: JSON.stringify({ ...row, total_cost_usd: 0 }) }).costUsd, 0);
  for (const invalid of [{ status: 1 }, { signal: "SIGTERM" }, { stdout: "{}" }, { stdout: "oops" },
    ...[{ is_error: true }, { stop_reason: "max_tokens" }, { permission_denials: [{}] }, { modelUsage: { sonnet: null } }, { subtype: "error" }, { result: "[]" }, { modelUsage: {} }].map(change => ({ stdout: JSON.stringify({ ...row, ...change }) }))]) {
    assert.equal(scoreTrial({ ...proc, ...invalid }).scores, null);
  }
});

test("reader exercise balances arms, rejects mixed trials and treats model prose as text", () => {
  const trials = ["A1", "A2", "B"].map(arm => ({
    arm, requestedModel: "sonnet", model: "sonnet", scores: gradeAnswers(answers),
    promptSha256: createHash("sha256").update(responsePrompt(arm)).digest("hex"),
    answers: answers.map(a => ({ ...a, lead: "</script><b>untrusted</b>" })),
  }));
  const items = readerItems(trials);
  assert.equal(new Set(items.map(i => i.id)).size, 6);
  for (const trial of trials) assert.equal(items.filter(i => i.arm === trial.arm).length, 2);
  assert.ok(items.every(i => i.options.includes(i.answer)));
  assert.doesNotMatch(readerHtml(trials), /<b>untrusted/);
  for (const change of [{ arm: "B" }, { scores: null }, { model: "other" }, { promptSha256: "old" }]) {
    assert.throws(() => readerItems([{ ...trials[0], ...change }, ...trials.slice(1)]));
  }
});

test("plan scores leave delivery unverified even if the lead contradicts correct data", () => {
  const bad = structuredClone(answers);
  bad.find(row => row.id === "qa").lead = "Both screenshots were verified.";
  const result = gradeAnswers(bad);
  assert.equal(result.planMatches, cases.length);
  assert.equal(result.deliveryVerified, null);
  assert.equal(result.results.find(row => row.id === "qa").leadReview, "required");
  assert.equal(result.correct, undefined);
  const expanded = new Set(cases.flatMap(c => c.formats));
  for (const type of ["checklist", "details", "status", "cards", "metrics", "list", "score"]) assert.ok(expanded.has(type));
  bad.find(row => row.id === "short").format = "cards";
  assert.equal(gradeAnswers(bad).extraVisuals, 1);
});

test("complete view exercise balances independent tasks and renders the production charts", async () => {
  const { viewItems, viewReaderHtml } = await import("../skills/dev/evals/harness/response-views.mjs");
  const items = viewItems();
  assert.equal(new Set(items.map(x => x.id)).size, 6);
  assert.equal(items.filter(x => x.visual).length, 3);
  for (const item of items) {
    assert.equal(item.options.filter(o => o === item.answer).length, 1);
    assert.ok(item.options.includes("Chưa rõ"));
    assert.match(item.content, item.visual ? /<section>/ : /<pre>/);
  }
  const page = viewReaderHtml();
  assert.match(page, /class="track"/);
  assert.doesNotMatch(page, /<iframe|localStorage|fetch\(/);
});
