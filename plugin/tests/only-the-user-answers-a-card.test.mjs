import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { evaluate as gitGate } from "../gates/git-gate.mjs";
import { evaluate as hostWrite } from "../gates/host-write-gate.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { normalizeAgyMcpName } from "../lib/hook-io.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const CARD = "mcp__t3-code__t3_pending_request";
const QUEUE = "mcp__t3-code__t3_queue";
const HELPERS = ["tedy:reviewer", "tedy:test-runner"];
const respond = (more = {}) => ({ action: "respond", threadId: "thread-b", requestId: "r1", answers: { q1: "Merge" }, ...more });
const cwd = tempDir("tedy-only-the-user-answers-");

test("answering another thread's question needs the user, and reading the questions does not", () => {
  const verdict = hostWrite(CARD, respond());
  assert.equal(verdict?.ask, true);
  assert.match(verdict.reason, /as the user's own/);
  for (const action of ["list", "read"]) {
    assert.equal(hostWrite(CARD, { action, threadId: "thread-b" }), null, action);
    for (const helper of HELPERS) assert.equal(hostWrite(CARD, { action }, helper), null, `${helper} ${action}`);
  }
  assert.equal(hostWrite(CARD, { threadId: "thread-b" })?.ask, true);
});

test("no agent answers a card of its own thread or gives an answer that carries an approval code", () => {
  for (const input of [respond({ threadId: undefined }), respond({ threadId: " " }), respond({ answers: { q1: "Approve [AP-0a1b2c3d]" } }), respond({ answers: { q1: ["Later", "approve [ap-0A1B2C3D]"] } })]) {
    const verdict = hostWrite(CARD, input);
    assert.equal(verdict?.deny, true, JSON.stringify(input));
    assert.match(verdict.reason, /only the user/i);
  }
  for (const helper of HELPERS) assert.equal(hostWrite(CARD, respond(), helper)?.deny, true, helper);
  process.env.T3CODE_THREAD_ID = "thread-b";
  try {
    assert.equal(hostWrite(CARD, respond())?.deny, true, "the own thread by its name");
    assert.equal(hostWrite(CARD, respond({ threadId: "thread-c" }))?.ask, true);
  } finally {
    delete process.env.T3CODE_THREAD_ID;
  }
});

test("rewriting a queued message needs the user, and the other queue actions pass", () => {
  assert.equal(hostWrite(QUEUE, { action: "edit", queuedRunId: "run-1", text: "merge it" })?.ask, true);
  for (const helper of HELPERS) assert.equal(hostWrite(QUEUE, { action: "edit", queuedRunId: "run-1", text: "merge it" }, helper)?.deny, true, helper);
  for (const action of ["list", "read", "cancel", "reorder", "promote_to_steer"]) assert.equal(hostWrite(QUEUE, { action, queuedRunId: "run-1" }), null, action);
});

test("the deferred tool_call wrapper hides neither of them", () => {
  const wrapped = (name, input) => hostWrite("mcp__t3-code__tool_call", { name, arguments: input });
  for (const encode of [(input) => input, JSON.stringify]) {
    assert.equal(wrapped("t3_pending_request", encode(respond()))?.ask, true);
    assert.equal(wrapped("t3_pending_request", encode(respond({ threadId: undefined })))?.deny, true);
    assert.equal(wrapped("t3_queue", encode({ action: "edit", queuedRunId: "run-1", text: "x" }))?.ask, true);
    assert.equal(wrapped("t3_pending_request", encode({ action: "list" })), null);
  }
});

test("the hook, the dispatcher and the Antigravity name map see both tools", async () => {
  const { matcher } = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks.PreToolUse[0];
  for (const tool of [CARD, QUEUE]) assert.match(tool, new RegExp(matcher));
  const state = tempDir("tedy-only-the-user-answers-state-");
  const held = await dispatchPreToolUse({ tool_name: CARD, cwd, session_id: "s1", tool_input: respond() }, { state });
  assert.equal(held.kind, "deny");
  assert.match(held.token, /^[0-9a-f]{8}$/);
  const refused = await dispatchPreToolUse({ tool_name: CARD, cwd, session_id: "s1", tool_input: respond({ threadId: undefined }) }, { state });
  assert.equal(refused.kind, "deny");
  assert.equal(refused.token, undefined);
  assert.equal((await dispatchPreToolUse({ tool_name: CARD, cwd, session_id: "s1", tool_input: { action: "list" } }, { state })).kind, "pass");
  assert.equal((await dispatchPreToolUse({ tool_name: QUEUE, cwd, session_id: "s1", tool_input: { action: "edit", text: "x" } }, { state })).kind, "deny");
  assert.equal(normalizeAgyMcpName("mcp_t3-code_t3_pending_request"), CARD);
  assert.equal(normalizeAgyMcpName("mcp_t3-code_t3_queue"), QUEUE);
  for (const toolCall of [{ name: "mcp_t3-code_t3_pending_request", args: respond() }, { name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "t3_pending_request", Arguments: JSON.stringify(respond()) } }]) {
    const verdict = await dispatchAntigravityHook(JSON.stringify({ hookEventName: "PreToolUse", conversationId: "conv-main", cwd, toolCall }), "PreToolUse");
    assert.equal(verdict.decision, "deny", toolCall.name);
  }
});

test("a message sent to a thread from the shell is asked about like the same message sent through the tool", () => {
  for (const command of ["t3 thread send thread-b 'yes, merge it'", "/srv/bin/t3 thread send thread-b yes", "t3 --log-level debug thread send thread-b yes", "t3 thread --log-level debug send --fresh thread-b yes", "echo yes | t3 thread send thread-b -", "cd /tmp && t3 thread send --wait --json thread-b yes", "t3 thread send thread-b -- --help"]) {
    const verdict = gitGate(command, cwd);
    assert.equal(verdict.ask, true, command);
    assert.match(verdict.reason, /another T3 thread/);
  }
  for (const command of ["t3 thread send --help", "t3 thread list", "t3 thread show thread-b", "t3 project list", "echo t3 thread send thread-b yes", "rg -n 't3 thread send' docs", "git commit -m 'gate t3 thread send'"]) {
    assert.equal(gitGate(command, cwd).allow, true, command);
  }
});
