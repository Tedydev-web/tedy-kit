import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lensYield, reviewerRuns } from "../lib/lens-yield.mjs";
import { runWithFakeGh } from "./fake-gh-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = new URL("../scripts/lens-yield.mjs", import.meta.url).pathname;

function transcript(dir, id, { agentType = "tedy:reviewer", prompt, output }) {
  writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType, description: "Review lens" }));
  const lines = [
    { type: "user", message: { role: "user", content: prompt } },
    { type: "assistant", message: { content: [{ type: "text", text: "Reading." }] } },
    { type: "assistant", message: { content: [{ type: "text", text: output }] } },
  ];
  writeFileSync(join(dir, `agent-${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
}

const finding = (n, label, at) => `### ${n}. ${label} · ${at}\nState: s\nPrecondition: p\nEvidence: e\n`;

function world() {
  const projects = tempDir("tedy-lens-projects-");
  const subagents = join(projects, "-repo", "session-1", "subagents");
  mkdirSync(subagents, { recursive: true });
  const pr = (lens, head = "abc1234f", number = 701) => `Lens: ${lens}. Repo: /r. PR #${number}, head SHA ${head}9999, base SHA 0000000. Plugin root: /p.`;
  transcript(subagents, "1", { prompt: pr("bugs"), output: `${finding(1, "CONFIRMED", "src/a.ts:12")}${finding(2, "PLAUSIBLE", "src/z.ts:1")}Pre-existing:\n${finding(3, "CONFIRMED", "src/c.ts:5")}Status: DONE` });
  transcript(subagents, "2", { prompt: [{ type: "text", text: pr("spec") }], output: `${finding(1, "CONFIRMED", "src/a.ts:9")}${finding(2, "CONFIRMED", "src/b.ts:41")}Status: DONE` });
  transcript(subagents, "3", { prompt: pr("standards"), output: `${finding(1, "CONFIRMED", "src/q.ts:3")}Status: DONE` });
  transcript(subagents, "4", { prompt: pr("bugs", "def5678a", 702), output: `${finding(1, "CONFIRMED", "src/a.ts:1")}Status: DONE` });
  transcript(subagents, "5", { prompt: "Lens: bugs. Branch fix/x, commit 1234567, no PR yet (PR #701 covers the first commit).", output: finding(1, "CONFIRMED", "src/c.ts:5") });
  transcript(subagents, "6", { agentType: "Explore", prompt: pr("bugs"), output: finding(1, "CONFIRMED", "src/c.ts:5") });
  const drafts = join(tempDir("tedy-lens-repo-"), "plans", "archive", "drafts");
  mkdirSync(drafts, { recursive: true });
  writeFileSync(join(drafts, "review-261117-0900-pr701-line-comments.md"), "# PR #701: comment line by line (head abc1234f)\n\n## 1. `src/a.ts:10`\n\nOne.\n\n---\n\n## 2. `src/b.ts:40`\n\nTwo.\n\n---\n\n## 3. `src/c.ts:5`\n\nThree.\n");
  writeFileSync(join(drafts, "notes.md"), "not a draft\n");
  const replies = join(tempDir("tedy-lens-state-"), "review-replies.jsonl");
  writeFileSync(replies, `${JSON.stringify({ repo: "o/r", pr: 701, comment: 11, path: "src/b.ts", line: 40, replies: [{ author: "tin" }], class: "fixed" })}\n`);
  return { projects, drafts, replies };
}

test("reviewer runs are read from the tedy:reviewer subagent transcripts, keyed by PR and head, and dev runs with no PR are left out", () => {
  const runs = reviewerRuns(world().projects);
  assert.deepEqual(runs.map((run) => [run.lens, run.pr, run.head, run.findings.length]).sort(), [["bugs", 701, "abc1234f9999", 2], ["bugs", 702, "def5678a9999", 1], ["spec", 701, "abc1234f9999", 2], ["standards", 701, "abc1234f9999", 1]]);
});

test("lens yield counts per lens how many findings reached the posted draft, how many no other lens found, and the replies on them", () => {
  const { projects, drafts, replies } = world();
  const result = lensYield({ projects, drafts: [drafts], replies });
  assert.deepEqual({ runs: result.runs, joined: result.joined, comments: result.comments, unmatched: result.unmatched }, { runs: 2, joined: 1, comments: 3, unmatched: 1 });
  assert.deepEqual(result.lenses, {
    bugs: { runs: 1, confirmed: 1, plausible: 1, reached: 1, unique: 0, replies: {} },
    spec: { runs: 1, confirmed: 2, plausible: 0, reached: 2, unique: 1, replies: { fixed: 1 } },
    standards: { runs: 1, confirmed: 1, plausible: 0, reached: 0, unique: 0, replies: {} },
    infra: { runs: 0, confirmed: 0, plausible: 0, reached: 0, unique: 0, replies: {} },
  });
});

test("the devops infra lens is read and counted like the other lenses", () => {
  const { projects, drafts, replies } = world();
  const subagents = join(projects, "-repo", "session-1", "subagents");
  transcript(subagents, "7", { prompt: "Lens: infra. Repo: /r. PR #701, head SHA abc1234f9999, base SHA 0000000. Plugin root: /p.", output: `${finding(1, "CONFIRMED", "deploy/Jenkinsfile:7")}Status: DONE` });
  assert.ok(reviewerRuns(projects).some((run) => run.lens === "infra" && run.pr === 701 && run.findings.length === 1));
  assert.deepEqual(lensYield({ projects, drafts: [drafts], replies }).lenses.infra, { runs: 1, confirmed: 1, plausible: 0, reached: 0, unique: 0, replies: {} });
});

test("the report command prints one line per lens and reads nothing from GitHub", () => {
  const { projects, drafts, replies } = world();
  const result = spawnSync(process.execPath, [SCRIPT, "report", "--projects", projects, "--drafts", drafts, "--replies", replies], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^joined 1 of 2 PR review runs to a posted draft; 3 draft comments, 1 matched by no lens$/m);
  assert.match(result.stdout, /^spec +runs 1 +confirmed 2 +plausible 0 +reached 2 +unique 1 +replies fixed 1$/m);
  assert.match(result.stdout, /^standards +runs 1 +confirmed 1 +plausible 0 +reached 0 +unique 0 +replies -$/m);
});

test("replies records each teammate reply under the user's own comments with the given class, skips an unchanged record and never writes to GitHub", () => {
  const state = tempDir("tedy-lens-replies-");
  const fixture = {
    login: "tedy",
    comments: [
      { id: 11, user: { login: "tedy" }, path: "src/b.ts", line: 40, original_line: 40, body: "Two.", created_at: "2026-11-17T01:00:00Z" },
      { id: 12, user: { login: "tin" }, in_reply_to_id: 11, body: "fixed in 1234567", created_at: "2026-11-17T02:00:00Z" },
      { id: 13, user: { login: "tedy" }, in_reply_to_id: 11, body: "own reply", created_at: "2026-11-17T03:00:00Z" },
      { id: 14, user: { login: "tin" }, path: "src/x.ts", line: 3, original_line: 3, body: "a teammate's own thread", created_at: "2026-11-17T01:00:00Z" },
    ],
  };
  const args = ["replies", "701", "--repo", "o/r", "--classes", "11=fixed"];
  const first = runWithFakeGh(SCRIPT, args, { fixture, stateDir: state });
  assert.equal(first.status, 0, first.out);
  assert.match(first.out, /^recorded 1 of 1 comments of tedy on o\/r#701$/m);
  assert.equal(first.writes.length, 0);
  const lines = readFileSync(join(state, "review-replies.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 1);
  assert.deepEqual({ ...lines[0], at: undefined }, { at: undefined, repo: "o/r", pr: 701, comment: 11, path: "src/b.ts", line: 40, replies: [{ author: "tin", at: "2026-11-17T02:00:00Z", body: "fixed in 1234567" }], class: "fixed" });
  const again = runWithFakeGh(SCRIPT, args, { fixture, stateDir: state });
  assert.match(again.out, /^recorded 0 of 1 comments of tedy on o\/r#701$/m);
  assert.equal(readFileSync(join(state, "review-replies.jsonl"), "utf8").trim().split("\n").length, 1);
  const bad = runWithFakeGh(SCRIPT, ["replies", "701", "--repo", "o/r", "--classes", "11=great"], { fixture, stateDir: state });
  assert.notEqual(bad.status, 0);
  assert.match(bad.out, /class "great" is not one of fixed, not-fixed, fixed-differently, argued/);
});
