import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approvalLoad, formatLoad } from "../lib/approval-load.mjs";
import { extractGhPrIntent } from "../lib/action-grant.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const line = (value) => JSON.stringify(value);

test("approval load counts hook asks per gate, AskUserQuestion calls once per tool_use id, and typed prompts, per day", () => {
  const state = tempDir("tedy-load-state-");
  writeFileSync(join(state, "gate-log.jsonl"), [
    line({ at: "2026-11-20T08:00:00Z", hook: "git-gate", decision: "ask" }),
    line({ at: "2026-11-20T09:00:00Z", hook: "profile-guard-gate", decision: "ask" }),
    line({ at: "2026-11-20T09:30:00Z", hook: "git-gate", decision: "allow" }),
    line({ at: "2026-11-01T09:30:00Z", hook: "git-gate", decision: "ask" }),
    "not json",
  ].join("\n"));
  const projects = tempDir("tedy-load-projects-");
  mkdirSync(join(projects, "p"));
  const ask = { type: "assistant", timestamp: "2026-11-20T10:00:00Z", message: { content: [{ type: "tool_use", id: "t1", name: "AskUserQuestion", input: { questions: [{}, {}] } }] } };
  const prompt = { type: "user", timestamp: "2026-11-20T09:59:00Z", message: { content: "làm tiếp" } };
  const meta = { type: "user", isMeta: true, timestamp: "2026-11-20T09:59:00Z", message: { content: "<command-name>/x</command-name>" } };
  writeFileSync(join(projects, "p", "a.jsonl"), [line(prompt), line(meta), line(ask)].join("\n"));
  writeFileSync(join(projects, "p", "b.jsonl"), line(ask));
  const load = approvalLoad({ state, projects, since: "2026-11-14" });
  assert.deepEqual(load.days, { "2026-11-20": { hookAsks: 2, questions: 1, asked: 2, prompts: 1 } });
  assert.deepEqual(load.byHook, { "git-gate": 1, "profile-guard-gate": 1 });
  const text = formatLoad(load);
  assert.match(text, /2026-11-20 \| 2 \| 1 \| 2 \| 1/);
  assert.match(text, /git-gate 1, profile-guard-gate 1/);
});

test("approval load also counts the asks in the older gate log", () => {
  const state = tempDir("tedy-load-state-");
  writeFileSync(join(state, "gate-log.1.jsonl"), line({ at: "2026-11-19T08:00:00Z", hook: "git-gate", decision: "ask" }));
  writeFileSync(join(state, "gate-log.jsonl"), line({ at: "2026-11-20T08:00:00Z", hook: "git-gate", decision: "ask" }));
  const load = approvalLoad({ state, projects: tempDir("tedy-load-projects-"), since: "2026-11-14" });
  assert.deepEqual(Object.keys(load.days), ["2026-11-19", "2026-11-20"]);
  assert.deepEqual(load.byHook, { "git-gate": 2 });
});

test("approval load counts Antigravity held-one-way asks, ask_question calls, and T3/AGY user prompts while skipping subagents and compactions", () => {
  const state = tempDir("tedy-load-agy-state-");
  writeFileSync(join(state, "gate-log.jsonl"), line({ at: "2026-12-04T08:00:00Z", hook: "git-gate", decision: "held-one-way" }));
  const brain = join(tempDir("tedy-load-agy-brain-"), "brain");
  mkdirSync(join(brain, "main-1", ".system_generated", "logs"), { recursive: true });
  mkdirSync(join(brain, "main-1", ".system_generated", "subagents"), { recursive: true });
  writeFileSync(join(brain, "main-1", ".system_generated", "subagents", "sub-1.json"), "{}");
  mkdirSync(join(brain, "sub-1", ".system_generated", "logs"), { recursive: true });

  writeFileSync(
    join(brain, "main-1", ".system_generated", "logs", "transcript.jsonl"),
    [
      line({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-12-04T08:01:00Z", content: "<USER_REQUEST><t3_code_instructions>mode</t3_code_instructions><user_request>kiểm tra PR</user_request></USER_REQUEST>" }),
      line({ step_index: 1, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-12-04T08:02:00Z", content: "<CONTEXT_SUMMARY>compacted</CONTEXT_SUMMARY>" }),
      line({ step_index: 2, source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-04T08:03:00Z", tool_calls: [{ name: "ask_question", args: { questions: [{ question: "Q1?", options: ["A", "B"] }, { question: "Q2?", options: ["C", "D"] }] } }] }),
    ].join("\n") + "\n",
  );
  writeFileSync(
    join(brain, "sub-1", ".system_generated", "logs", "transcript.jsonl"),
    line({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", created_at: "2026-12-04T08:04:00Z", content: "subagent delegated prompt" }) + "\n",
  );

  const load = approvalLoad({ state, projects: tempDir("tedy-load-empty-claude-"), agyBrains: [brain], since: "2026-12-01" });
  assert.deepEqual(load.days, { "2026-12-04": { hookAsks: 1, questions: 1, asked: 2, prompts: 1 } });
  assert.deepEqual(load.byHook, { "git-gate": 1 });
});

const HOST = { version: "2.1.358", entrypoint: "t3-code" };
const typed = (at, session, content) => ({ type: "user", timestamp: at, sessionId: session, ...HOST, promptSource: "sdk", message: { content } });
const asks = (at, session, id, questions) => ({ type: "assistant", timestamp: at, sessionId: session, message: { content: [{ type: "tool_use", id, name: "AskUserQuestion", input: { questions } }] } });
const answered = (at, session, id, answers) => ({ type: "user", timestamp: at, sessionId: session, ...HOST, toolUseResult: { answers }, message: { content: [{ type: "tool_result", tool_use_id: id, content: "Your questions have been answered" }] } });
const card = (question) => ({ question, options: [{ label: "Merge (Recommended)" }, { label: "Hold" }] });
function folder(files) {
  const projects = tempDir("tedy-load-projects-");
  mkdirSync(join(projects, "p"));
  for (const [name, rows] of Object.entries(files)) writeFileSync(join(projects, "p", `${name}.jsonl`), rows.map(line).join("\n"));
  return projects;
}

test("approval load reads questions sent as a string, and leaves out rows the host wrote and copies in a forked chat", () => {
  const rows = [
    typed("2026-12-24T08:00:00Z", "s1", "xem PR này"),
    { type: "user", timestamp: "2026-12-24T08:01:00Z", sessionId: "s1", ...HOST, isCompactSummary: true, message: { content: "This session is being continued" } },
    { type: "user", timestamp: "2026-12-24T08:02:00Z", sessionId: "s1", ...HOST, promptSource: "system", origin: { kind: "task-notification" }, message: { content: "<task-notification>done</task-notification>" } },
    asks("2026-12-24T08:03:00Z", "s1", "t1", JSON.stringify([card("A?"), card("B?")])),
  ];
  const projects = folder({ s1: rows, s2: [...rows.map((row) => ({ ...row, sessionId: "s2" })), typed("2026-12-24T09:00:00Z", "s2", [{ type: "text", text: "tiếp đi" }])] });
  const load = approvalLoad({ state: tempDir("tedy-load-state-"), projects, since: "2026-12-20" });
  assert.deepEqual(load.days, { "2026-12-24": { hookAsks: 0, questions: 1, asked: 2, prompts: 2 } });
});

test("approval load says which approvals did not count, which doors opened without words of the user, and which named requests still cost a question", () => {
  const state = tempDir("tedy-load-state-");
  const door = (at, session, command) => ({ at, session, hook: "gate-dispatch", decision: "granted-one-way", via: "user-intent", command });
  writeFileSync(join(state, "gate-log.jsonl"), [
    { at: "2026-12-24T08:05:00Z", hook: "action-grant", decision: "approved", grants: ["aaaaaaaa"], tool_use_id: "counted" },
    door("2026-12-24T08:20:00Z", "s1", "gh pr ready 7 && gh pr merge 7 --squash"),
    door("2026-12-24T09:10:00Z", "s2", "gh pr merge 9 --squash"),
    door("2026-12-24T09:20:00Z", "gone", "gh pr merge 10 --squash"),
    door("2026-12-24T10:10:00Z", "s3", "gh pr merge 97 --squash"),
    door("2026-12-24T10:20:00Z", "s3", "node plugin/scripts/release.mjs v0.88.0"),
    door("2026-12-24T11:03:00Z", "s4", "gh pr merge 11 --squash"),
    door("2026-12-24T11:13:00Z", "s4", "gh pr merge 12 --squash"),
  ].map(line).join("\n"));
  const projects = folder({
    s1: [
      typed("2026-12-24T08:00:00Z", "s1", "xem giúp tôi"),
      asks("2026-12-24T08:01:00Z", "s1", "counted", [card("[AP-aaaaaaaa] Merge PR #5?")]),
      answered("2026-12-24T08:04:00Z", "s1", "counted", { "[AP-aaaaaaaa] Merge PR #5?": "Merge (Recommended)" }),
      asks("2026-12-24T08:06:00Z", "s1", "lost", [card("[AP-bbbbbbbb] Merge PR #6?")]),
      answered("2026-12-24T08:07:00Z", "s1", "lost", { "[AP-bbbbbbbb] Merge PR #6?": "Merge (Recommended)" }),
      asks("2026-12-24T08:08:00Z", "s1", "held", [card("[AP-cccccccc] Merge PR #6?")]),
      answered("2026-12-24T08:09:00Z", "s1", "held", { "[AP-cccccccc] Merge PR #6?": "Hold" }),
      asks("2026-12-24T08:10:00Z", "s1", "plain", [card("Which date?")]),
      answered("2026-12-24T08:11:00Z", "s1", "plain", { "Which date?": "Merge (Recommended)" }),
      typed("2026-12-24T08:19:00Z", "s1", "merge #7 đi"),
      typed("2026-12-24T08:30:00Z", "s1", "merge #8 đi"),
      asks("2026-12-24T08:31:00Z", "s1", "again", [card("[AP-dddddddd] Merge PR #8?")]),
    ],
    s3: [typed("2026-12-24T10:00:00Z", "s3", "merge #197 rồi release v0.88.0")],
    s4: [
      asks("2026-12-24T11:01:00Z", "s4", "message", [card("Next: merge #11.")]),
      typed("2026-12-24T11:02:00Z", "s4", "Next: merge #11.\nHold"),
      typed("2026-12-24T11:11:00Z", "s4", "merge #12 đi"),
      { type: "user", timestamp: "2026-12-24T11:12:00Z", sessionId: "s4", ...HOST, message: { content: "[Request interrupted by user]" } },
      asks("2026-12-24T11:14:00Z", "s4", "marked", [{ question: "Merge PR #12?", options: [{ label: "Hold (Recommended)" }, { label: "Merge [AP-eeeeeeee]" }] }]),
      answered("2026-12-24T11:15:00Z", "s4", "marked", { "Merge PR #12?": "Merge [AP-eeeeeeee]" }),
    ],
    s2: [
      typed("2026-12-24T09:00:00Z", "s2", "xem PR này"),
      { type: "user", timestamp: "2026-12-24T09:05:00Z", sessionId: "s2", ...HOST, isCompactSummary: true, message: { content: "Pending: merge #9" } },
    ],
  });
  assert.equal(extractGhPrIntent("merge #7 đi").merge.has("7"), true);
  const load = approvalLoad({ state, projects, since: "2026-12-20" });
  assert.deepEqual(load.answers, { approved: 3, counted: 1 });
  assert.deepEqual(load.typedDoors, { opened: 7, noTranscript: 1, withoutWords: ["2026-12-24T09:10 s2", "2026-12-24T10:10 s3", "2026-12-24T11:03 s4", "2026-12-24T11:13 s4"] });
  assert.deepEqual(load.namedRequests, { typed: 4, asked: 2 });
  const text = formatLoad(load);
  assert.match(text, /approvals on a question with a code: 3, counted 1, not counted 2/);
  assert.match(text, /one-way doors opened by typed words: 7, without words of the user that name them 4 \(2026-12-24T09:10 s2, 2026-12-24T10:10 s3, 2026-12-24T11:03 s4, 2026-12-24T11:13 s4\), 1 with no transcript here/);
  assert.match(text, /typed requests that name a pull request: 4, of them 2 still cost a question/);
});
