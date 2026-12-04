import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { approvalLoad, formatLoad } from "../lib/approval-load.mjs";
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
