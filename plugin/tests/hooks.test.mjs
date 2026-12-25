import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GATES_IN_DISPATCH } from "../lib/gate-dispatch.mjs";

const GATES = ["no-comments-gate", "context-firewall-gate", "git-gate", "tracker-token-gate", "profile-guard-gate", "reviewer-gate", "tester-gate", "review-run-gate", "infra-gate", "infra-secrets-gate", "host-write-gate", "tester-spawn-gate", "approval-question-gate"];

test("all thirteen PreToolUse gates run inside gate-dispatch with onFailure block, and README names all thirteen", () => {
  const pre = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks.PreToolUse;
  assert.equal(pre.length, 1);
  assert.equal(pre[0].hooks[0].command.includes("/gate-dispatch.mjs"), true);
  assert.equal(pre[0].hooks[0].onFailure, "block");
  assert.deepEqual([...GATES_IN_DISPATCH].sort(), [...GATES].sort());
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  assert.match(readme, /The thirteen PreToolUse gates run inside one `gate-dispatch\.mjs` process with `onFailure: "block"`/);
  const matcher = new RegExp(pre[0].matcher);
  for (const tool of ["mcp__t3-code__pull_request_create", "mcp__t3-code__tool_call", "mcp__github__create_issue"]) assert.ok(matcher.test(tool), tool);
  for (const tool of ["mcp__t3-code__send_to_user", "tool_call"]) assert.ok(!matcher.test(tool), tool);
});

test("gate-dispatch runs on every tool that can read, edit or execute shell or context-mode commands under any install name", () => {
  const { PreToolUse, PostToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const matcher = new RegExp(PreToolUse[0].matcher);
  for (const tool of [
    "Edit",
    "Write",
    "MultiEdit",
    "NotebookEdit",
    "Bash",
    "Monitor",
    "Read",
    "Grep",
    "Glob",
    "mcp__plugin_context-mode_context-mode__ctx_execute",
    "mcp__context-mode__ctx_execute_file",
    "mcp__plugin_context-mode_context-mode__ctx_batch_execute",
    "mcp__plugin_context-mode_context-mode__ctx_batch",
    "mcp__context-mode__ctx_batch",
    "mcp__plugin_tedy_context-mode__ctx_batch_execute",
    "mcp__context_mode__ctx_execute",
    "mcp__ctx__ctx_execute",
    "mcp__other__ctx_execute",
    "mcp__context-mode__ctx_index",
    "mcp__context-mode__ctx_fetch_and_index",
  ]) {
    assert.ok(matcher.test(tool), tool);
  }
  for (const tool of [
    "NotebookBash",
    "BashOutput",
    "ReadX",
    "EditX",
    "MonitorX",
    "XMonitor",
    "TodoWrite",
    "TodoRead",
    "mcp__plugin_context-mode_context-mode__ctx_search",
    "mcp__plugin_context-mode_context-mode__ctx_execute_files",
    "mcp__x__ctx_execute_extra",
    "ctx_execute",
  ]) {
    assert.ok(!matcher.test(tool), tool);
  }
  const pushEntries = PostToolUse.filter((item) => item.hooks.some((hook) => hook.command.includes("/push-report.mjs")));
  assert.ok(pushEntries.length >= 1);
  const pushMatchers = pushEntries.map((item) => new RegExp(item.matcher));
  for (const tool of ["Bash", "mcp__plugin_context-mode_context-mode__ctx_execute", "mcp__plugin_context-mode_context-mode__ctx_batch"]) assert.ok(pushMatchers.some((m) => m.test(tool)), tool);
  for (const tool of ["Read", "Monitor", "mcp__plugin_context-mode_context-mode__ctx_index"]) assert.ok(pushMatchers.every((m) => !m.test(tool)), tool);
});

test("the review run approval hook runs after AskUserQuestion only", () => {
  const { PostToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const entry = PostToolUse.find((item) => item.hooks.some((hook) => hook.command.includes("/review-run-approval.mjs")));
  const matcher = new RegExp(entry.matcher);
  assert.ok(matcher.test("AskUserQuestion"));
  for (const tool of ["Bash", "AskUserQuestionX", "mcp__x__AskUserQuestion"]) assert.ok(!matcher.test(tool), tool);
});

test("hooks run only on tool calls, skill shell commands, session start, compaction, model switches and stop, never on a notification, a subagent stop or every prompt", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(hooks).sort(), ["PostToolUse", "PostToolUseFailure", "PreCompact", "PreModelSwitch", "PreSkillShellCommand", "PreToolUse", "SessionStart", "Stop"]);
});

test("only the dispatcher runs before AskUserQuestion, and no hook names a publish approval ticket", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  const before = hooks.PreToolUse.filter((item) => new RegExp(item.matcher).test("AskUserQuestion")).flatMap((item) => item.hooks);
  assert.deepEqual(before.map((hook) => hook.command.includes("/gate-dispatch.mjs")), [true]);
  assert.doesNotMatch(JSON.stringify(hooks), /publish-approval-(ticket|ask-gate)/);
});
