import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const GATES = ["no-comments-gate", "git-gate", "tracker-token-gate", "profile-guard-gate", "reviewer-gate", "tester-gate", "review-run-gate", "infra-gate", "infra-secrets-gate", "host-write-gate"];

test("all ten PreToolUse gates block the tool call when their hook fails, and README names all ten", () => {
  const pre = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks.PreToolUse;
  assert.equal(pre.length, GATES.length);
  const hooks = pre.flatMap((entry) => entry.hooks);
  const gates = hooks.filter((hook) => GATES.some((gate) => hook.command.includes(`/${gate}.mjs`)));
  assert.deepEqual(gates.map((hook) => GATES.find((gate) => hook.command.includes(`/${gate}.mjs`))).sort(), [...GATES].sort());
  for (const hook of gates) assert.equal(hook.onFailure, "block", hook.command);
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  assert.match(readme, /The ten PreToolUse gates run with `onFailure: "block"`/);
  const matcher = new RegExp(pre.find((item) => item.hooks.some((hook) => hook.command.includes("/host-write-gate.mjs"))).matcher);
  for (const tool of ["mcp__t3-code__pull_request_create", "mcp__t3-code__tool_call", "mcp__github__create_issue"]) assert.ok(matcher.test(tool), tool);
  for (const tool of ["Bash", "mcp__t3-code__send_to_user", "tool_call"]) assert.ok(!matcher.test(tool), tool);
});

test("the infra secrets gate runs on every tool that can read a file, under any context-mode install name", () => {
  const { PreToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const matcher = new RegExp(PreToolUse.find((item) => item.hooks.some((hook) => hook.command.includes("/infra-secrets-gate.mjs"))).matcher);
  for (const tool of ["Bash", "Monitor", "Read", "Grep", "mcp__plugin_context-mode_context-mode__ctx_execute", "mcp__context-mode__ctx_execute_file", "mcp__plugin_context-mode_context-mode__ctx_batch_execute", "mcp__context-mode__ctx_index"]) assert.ok(matcher.test(tool), tool);
  for (const tool of ["BashOutput", "ReadX", "Edit", "mcp__plugin_context-mode_context-mode__ctx_search"]) assert.ok(!matcher.test(tool), tool);
});

for (const [gate, tools] of [["git-gate", ["Bash"]], ["infra-gate", ["Bash"]], ["review-run-gate", ["Bash"]], ["push-report", ["Bash"]], ["profile-guard-gate", ["Edit", "Write", "MultiEdit", "NotebookEdit", "Bash"]]]) {
  test(`${gate} runs on its tools and on context-mode shell tools under any install name`, () => {
    const { PreToolUse, PostToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
    const entry = [...PreToolUse, ...PostToolUse].find((item) => item.hooks.some((hook) => hook.command.includes(`/${gate}.mjs`)));
    const matcher = new RegExp(entry.matcher);
    for (const tool of [...tools, "mcp__plugin_context-mode_context-mode__ctx_execute", "mcp__plugin_context-mode_context-mode__ctx_execute_file", "mcp__plugin_context-mode_context-mode__ctx_batch_execute", "mcp__context-mode__ctx_execute", "mcp__plugin_tedy_context-mode__ctx_batch_execute", "mcp__context_mode__ctx_execute", "mcp__ctx__ctx_execute", "mcp__other__ctx_execute"]) {
      assert.ok(matcher.test(tool), tool);
    }
    for (const tool of ["NotebookBash", "BashOutput", "Read", "EditX", "mcp__plugin_context-mode_context-mode__ctx_search", "mcp__plugin_context-mode_context-mode__ctx_index", "mcp__plugin_context-mode_context-mode__ctx_execute_files", "mcp__x__ctx_execute_extra", "ctx_execute"]) {
      assert.ok(!matcher.test(tool), tool);
    }
  });
}

test("every hook that runs on ctx_batch_execute also runs on the context-mode 2.2 ctx_batch tool, under any install name", () => {
  const { PreToolUse, PostToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const entries = [...PreToolUse, ...PostToolUse].filter((item) => item.matcher && new RegExp(item.matcher).test("mcp__plugin_context-mode_context-mode__ctx_batch_execute"));
  assert.ok(entries.length >= 7, String(entries.length));
  for (const entry of entries) {
    const matcher = new RegExp(entry.matcher);
    for (const tool of ["mcp__plugin_context-mode_context-mode__ctx_batch", "mcp__context-mode__ctx_batch"]) assert.ok(matcher.test(tool), `${entry.hooks[0].command} ${tool}`);
  }
});

test("every PreToolUse gate that reads a Bash command also runs on Monitor, which runs a command as Bash does", () => {
  const { PreToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  for (const gate of ["git-gate", "infra-gate", "profile-guard-gate", "tracker-token-gate", "reviewer-gate", "tester-gate", "review-run-gate", "infra-secrets-gate"]) {
    const entry = PreToolUse.find((item) => item.hooks.some((hook) => hook.command.includes(`/${gate}.mjs`)));
    const matcher = new RegExp(entry.matcher);
    assert.ok(matcher.test("Bash"), `${gate} Bash`);
    assert.ok(matcher.test("Monitor"), `${gate} Monitor`);
    for (const tool of ["MonitorX", "XMonitor", "BashOutput"]) assert.ok(!matcher.test(tool), `${gate} ${tool}`);
  }
});

test("the review run approval hook runs after AskUserQuestion only", () => {
  const { PostToolUse } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
  const entry = PostToolUse.find((item) => item.hooks.some((hook) => hook.command.includes("/review-run-approval.mjs")));
  const matcher = new RegExp(entry.matcher);
  assert.ok(matcher.test("AskUserQuestion"));
  for (const tool of ["Bash", "AskUserQuestionX", "mcp__x__AskUserQuestion"]) assert.ok(!matcher.test(tool), tool);
});

test("hooks run only on tool calls, session start and stop, never on a notification, a subagent stop or every prompt", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(hooks).sort(), ["PostToolUse", "PreToolUse", "SessionStart", "Stop"]);
});

test("no hook runs before AskUserQuestion, and no hook names a publish approval ticket", () => {
  const { hooks } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8"));
  assert.equal(hooks.PreToolUse.some((item) => item.matcher && new RegExp(item.matcher).test("AskUserQuestion")), false);
  assert.doesNotMatch(JSON.stringify(hooks), /publish-approval-(ticket|ask-gate)/);
});
