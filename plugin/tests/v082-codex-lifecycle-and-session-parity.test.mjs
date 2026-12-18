import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { grantsDir, stageAction } from "../lib/action-grant.mjs";
import { buildCodexHooksConfig } from "../lib/codex-build.mjs";
import { dispatchCodexHook, formatCodexPreToolOutput } from "../lib/codex-hook.mjs";
import {
  defaultCodexSessionDirs,
  extractCodexMessageText,
  extractCodexSessionIdFromName,
  extractCodexToolOutputText,
  formatCodexShellCommand,
  inspectCodexToolOutput,
  isContextualCodexUserText,
  listCodexTranscriptFiles,
  normalizeCodexRow,
  readCodexTranscriptTail,
} from "../lib/codex-transcripts.mjs";
import { hasRunApproval, runApprovalsDir } from "../lib/review-run-approval.mjs";
import { activeRole, buildCompactionCarryover } from "../lib/session-hooks.mjs";
import { getSessionTurnWindow, listRecentSessions, recapSession, runSessionCli, searchPastSessions } from "../lib/session-search.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const git = (dir, args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function makeCodexSessionFile(root, relDir, name, rows) {
  const dir = join(root, relDir);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");
  return file;
}

test("buildCodexHooksConfig wires shell PostToolUse matcher, exec PreToolUse, and matcher-less Stop hook", () => {
  const cfg = buildCodexHooksConfig("/tmp/codex-plugin-test");
  const preMatcher = cfg.hooks.PreToolUse?.[0]?.matcher ?? "";
  const postMatcher = cfg.hooks.PostToolUse?.[0]?.matcher ?? "";
  assert.match(preMatcher, /\bexec\b/);
  assert.match(postMatcher, /\bBash\b/);
  assert.match(postMatcher, /\bexec\b/);
  assert.match(postMatcher, /\bexec_command\b/);
  assert.match(postMatcher, /\brequest_user_input\b/);
  assert.match(postMatcher, /\brequest_user_input_async\b/);
  assert.ok(Array.isArray(cfg.hooks.Stop) && cfg.hooks.Stop.length === 1);
  assert.equal("matcher" in cfg.hooks.Stop[0], false);
  assert.match(cfg.hooks.Stop[0].hooks[0].command, /codex-hook Stop$/);
});

test("Codex PostToolUse mints AP and SHA run approvals, ignores async acks, revokes on batch failures, and reports dirty/comment pushes", async () => {
  const scratch = tempDir("tedy-codex-post-");
  const state = join(scratch, "state");
  const profile = join(scratch, "profile");
  mkdirSync(state, { recursive: true });
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { noComments: true }, language: { chat: "en" } }), "utf8");
  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile };

  const sessionId = "codex-post-sess";
  const batchInput = {
    session_id: sessionId,
    cwd: scratch,
    tool_name: "Bash",
    tool_input: { command: "node scripts/publish-batch.mjs batch.json --shows" },
  };
  const staged = stageAction(batchInput, "Publish 1 review comment", { state });
  const countGrants = () => (existsSync(grantsDir(state)) ? readdirSync(grantsDir(state)).filter((f) => f.endsWith(".json")).length : 0);

  await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: scratch,
      tool_name: "request_user_input_async",
      tool_input: { questions: [{ title: `Approve [AP-${staged.token}]?`, options: ["Approve", "Cancel"] }] },
      tool_response: '{"accepted":true}',
    },
    { state, env },
  );
  assert.equal(countGrants(), 0, "ack-only request_user_input_async must never mint AP grants");

  const headSha = `${"0123456789abcdef".repeat(2)}01234567`;
  await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: scratch,
      tool_name: "request_user_input",
      tool_input: {
        questions: [
          {
            id: "q1",
            header: "Approve",
            question: `Approve [AP-${staged.token}]?`,
            options: [{ label: "(Recommended) Approve" }, { label: "Cancel" }],
          },
          {
            id: "q2",
            header: "Run PR code",
            question: `Run tests for PR head ${headSha}?`,
            options: [{ label: "Typecheck, lint, format check and tests" }, { label: "Run nothing" }],
          },
        ],
      },
      tool_response: {
        answers: {
          q1: { answers: ["(Recommended) Approve"] },
          q2: { answers: ["Typecheck, lint, format check and tests"] },
        },
      },
    },
    { state, env },
  );
  assert.ok(countGrants() >= 1, "expected synchronous request_user_input to mint AP grant");
  assert.equal(hasRunApproval(headSha, runApprovalsDir(state)), true, "expected synchronous request_user_input to record SHA run approval");

  const okBatch = await dispatchCodexHook(
    "PostToolUse",
    {
      ...batchInput,
      tool_response: "publish-batch: 1/1 posted",
    },
    { state, env },
  );
  assert.equal(okBatch, null);
  assert.ok(countGrants() >= 1, "grant should remain intact after succeeding publish-batch");

  await dispatchCodexHook(
    "PostToolUse",
    {
      ...batchInput,
      tool_response: "Process exited with code 1\nOutput:\nnetwork timeout",
    },
    { state, env },
  );
  assert.equal(countGrants(), 0, "Codex Process exited with code 1 must revoke remaining session grants");

  const staged2 = stageAction(batchInput, "Publish 2nd batch", { state });
  await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: scratch,
      tool_name: "request_user_input",
      tool_input: { questions: [{ id: "q1", question: `Approve [AP-${staged2.token}]?`, options: [{ label: "(Recommended) Approve" }, { label: "Cancel" }] }] },
      tool_response: { answers: { q1: { answers: ["(Recommended) Approve"] } } },
    },
    { state, env },
  );
  assert.ok(countGrants() >= 1);
  await dispatchCodexHook(
    "PostToolUse",
    {
      ...batchInput,
      tool_response: JSON.stringify({ output: "aborted", metadata: { exit_code: 2 } }),
    },
    { state, env },
  );
  assert.equal(countGrants(), 0, "JSON metadata.exit_code != 0 must revoke remaining session grants");

  const bare = join(scratch, "remote.git");
  const repo = join(scratch, "repo");
  mkdirSync(bare, { recursive: true });
  mkdirSync(repo, { recursive: true });
  git(bare, ["init", "--bare", "-q"]);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(join(repo, "app.mjs"), "export const v = 1;\n", "utf8");
  git(repo, ["add", "app.mjs"]);
  git(repo, ["commit", "-q", "-m", "init"]);
  git(repo, ["remote", "add", "origin", bare]);
  git(repo, ["push", "-q", "-u", "origin", "main"]);
  git(repo, ["checkout", "-q", "-b", "feat/demo"]);
  writeFileSync(join(repo, "app.mjs"), "export const v = 2;\n// stray explanation\n", "utf8");
  git(repo, ["add", "app.mjs"]);
  git(repo, ["commit", "-q", "-m", "feat: update"]);
  git(repo, ["push", "-q", "-u", "origin", "feat/demo"]);

  const cleanPushOut = await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: scratch,
      tool_name: "exec",
      tool_input: { cmd: ["git", "push", "origin", "feat/demo"], workdir: repo },
      tool_response: "To remote.git\n   aaa..bbb  feat/demo -> feat/demo",
    },
    { state, env },
  );
  assert.equal(cleanPushOut?.hookSpecificOutput?.hookEventName, "PostToolUse");
  assert.match(cleanPushOut?.hookSpecificOutput?.additionalContext ?? "", /adds code comments/);
  assert.doesNotMatch(cleanPushOut?.hookSpecificOutput?.additionalContext ?? "", /Tracked files were left uncommitted/);

  writeFileSync(join(repo, "app.mjs"), "export const v = 3;\n// stray explanation\n", "utf8");
  const pushOut = await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin feat/demo" },
      tool_response: "To remote.git\n   aaa..bbb  feat/demo -> feat/demo",
    },
    { state, env },
  );
  assert.equal(pushOut?.hookSpecificOutput?.hookEventName, "PostToolUse");
  assert.match(pushOut?.hookSpecificOutput?.additionalContext ?? "", /Tracked files were left uncommitted/);
  assert.match(pushOut?.hookSpecificOutput?.additionalContext ?? "", /adds code comments/);

  const profileNoComments = join(scratch, "profile-no-comments");
  mkdirSync(profileNoComments, { recursive: true });
  writeFileSync(join(profileNoComments, "config.json"), JSON.stringify({ gates: { noComments: false } }), "utf8");
  const pushNoCommentsOff = await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin feat/demo" },
      tool_response: "To remote.git\n   aaa..bbb  feat/demo -> feat/demo",
    },
    { state, env: { ...env, TEDY_PROFILE_DIR: profileNoComments } },
  );
  assert.match(pushNoCommentsOff?.hookSpecificOutput?.additionalContext ?? "", /Tracked files were left uncommitted/);
  assert.doesNotMatch(pushNoCommentsOff?.hookSpecificOutput?.additionalContext ?? "", /adds code comments/);

  const failedPushOut = await dispatchCodexHook(
    "PostToolUse",
    {
      session_id: sessionId,
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin feat/demo" },
      tool_response: "! [rejected] feat/demo -> feat/demo (non-fast-forward)",
    },
    { state, env },
  );
  assert.equal(failedPushOut, null);
});

test("Codex PreCompact persists anchor, ignores contextual AGENTS/skill fragments and async acks, and SessionStart(compact) restores $tedy role, carryover, and language", async () => {
  const scratch = tempDir("tedy-codex-compact-");
  const state = join(scratch, "state");
  const profile = join(scratch, "profile");
  const repo = join(scratch, "repo");
  mkdirSync(state, { recursive: true });
  mkdirSync(profile, { recursive: true });
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(profile, "config.json"), JSON.stringify({ language: { chat: "vi" } }), "utf8");

  git(repo, ["init", "-q", "-b", "feat/codex-compact"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  writeFileSync(join(repo, "index.mjs"), "export const ok = true;\n", "utf8");
  git(repo, ["add", "index.mjs"]);
  git(repo, ["commit", "-q", "-m", "init"]);

  const txFile = makeCodexSessionFile(scratch, "sessions/2026/12/18", "rollout-2026-cx-compact.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cx-compact-1", cwd: repo, source: "vscode" } },
    {
      timestamp: "2026-12-18T08:00:00Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "# AGENTS.md instructions for /work\n<INSTRUCTIONS>\n- Skills: `$tedy-dev`, `$tedy-advisor`\n</INSTRUCTIONS>" }],
      },
    },
    {
      timestamp: "2026-12-18T08:00:01Z",
      type: "response_item",
      payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "System prompt mentioning $tedy-pm should be ignored" }] },
    },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "$tedy-dev fix timeout retry in src/client.ts for PR #88" }] },
    },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "<skill>\n<name>tedy-dev</name>\nEscalate spec conflicts to $tedy-reconcile or $tedy-pm.\n</skill>" }],
      },
    },
    {
      timestamp: "2026-12-18T08:00:03Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "call_ask_1",
        name: "request_user_input",
        input: JSON.stringify({ questions: [{ id: "q1", question: "Keep strict idempotency guard?" }] }),
      },
    },
    {
      timestamp: "2026-12-18T08:00:04Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call_output",
        call_id: "call_ask_1",
        output: JSON.stringify({ answers: { q1: { answers: ["Yes, enforce strict guard"] } } }),
      },
    },
    {
      timestamp: "2026-12-18T08:00:04Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call",
        call_id: "call_async_1",
        name: "request_user_input_async",
        input: JSON.stringify({ questions: [{ title: "Unanswered async prompt?" }] }),
      },
    },
    {
      timestamp: "2026-12-18T08:00:04Z",
      type: "response_item",
      payload: {
        type: "custom_tool_call_output",
        call_id: "call_async_1",
        output: '{"accepted":true}',
      },
    },
    {
      timestamp: "2026-12-18T08:00:05Z",
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "call_fail_push", name: "exec", input: JSON.stringify({ command: "gh pr merge 88 --squash" }) },
    },
    {
      timestamp: "2026-12-18T08:00:05Z",
      type: "response_item",
      payload: { type: "custom_tool_call_output", call_id: "call_fail_push", output: "Process exited with code 1\nOutput:\nmerge conflict" },
    },
    {
      timestamp: "2026-12-18T08:00:06Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "UNVERIFIED: retries may need jitter on 503" }] },
    },
  ]);

  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile };
  const preOut = await dispatchCodexHook(
    "PreCompact",
    { session_id: "cx-compact-1", cwd: repo, transcript_path: txFile, trigger: "auto" },
    { state, env },
  );
  assert.equal(typeof preOut?.systemMessage, "string");
  assert.match(preOut.systemMessage, /Chat language: vi/);
  assert.equal("hookSpecificOutput" in (preOut ?? {}), false);

  const postCompactStart = await dispatchCodexHook(
    "SessionStart",
    { session_id: "cx-compact-1", cwd: repo, transcript_path: join(scratch, "missing-after-compact.jsonl"), source: "compact" },
    { state, env },
  );
  const ctx = postCompactStart?.hookSpecificOutput?.additionalContext ?? "";
  assert.equal(postCompactStart?.hookSpecificOutput?.hookEventName, "SessionStart");
  assert.match(ctx, /Active role before compaction: \$tedy-dev\b/);
  assert.doesNotMatch(ctx, /\$tedy-pm|\$tedy-reconcile|\$tedy-advisor/);
  assert.match(ctx, /branch=feat\/codex-compact/);
  assert.match(ctx, /Touched PR\(s\):.*#88/);
  assert.match(ctx, /Keep strict idempotency guard\?/);
  assert.match(ctx, /Yes, enforce strict guard/);
  assert.doesNotMatch(ctx, /accepted|Unanswered async prompt/);
  assert.doesNotMatch(ctx, /gh pr merge 88/);
  assert.match(ctx, /Unverified working hypotheses \(do not treat as settled\):.*retries may need jitter on 503/);
  assert.match(ctx, /Chat language: vi/);
  assert.doesNotMatch(ctx, /\bAskUserQuestion\b/);

  const fallbackCompactStart = await dispatchCodexHook(
    "SessionStart",
    { session_id: "cx-no-anchor-session", cwd: repo, transcript_path: txFile, source: "compact" },
    { state, env },
  );
  assert.match(fallbackCompactStart?.hookSpecificOutput?.additionalContext ?? "", /Active role before compaction: \$tedy-dev\b/);

  const preToolRewritten = formatCodexPreToolOutput({
    kind: "context",
    context: "Run /tedy:setup or /tedy:pending and ask with AskUserQuestion",
  });
  assert.equal(
    preToolRewritten?.hookSpecificOutput?.additionalContext,
    "Run $tedy-setup or $tedy-pending and ask with request_user_input",
  );
});

test("Codex Stop hook blocks prose decision questions and unpublished previews with StopCommandOutputWire and respects stop_hook_active and ask dedup", async () => {
  const scratch = tempDir("tedy-codex-stop-");
  const state = join(scratch, "state");
  mkdirSync(state, { recursive: true });

  const txPlain = makeCodexSessionFile(scratch, "sessions", "stop-plain.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cx-stop-1", cwd: scratch, source: "vscode" } },
    { timestamp: "2026-12-18T08:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Check deployment status" }] } },
    { timestamp: "2026-12-18T08:00:02Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Anh muốn em deploy bản nào lên staging không ạ?" }] } },
  ]);

  const blocked = await dispatchCodexHook(
    "Stop",
    {
      session_id: "cx-stop-1",
      cwd: scratch,
      transcript_path: txPlain,
      stop_hook_active: false,
      last_assistant_message: "Anh muốn em deploy bản nào lên staging không ạ?",
    },
    { state },
  );
  assert.equal(blocked?.decision, "block");
  assert.match(blocked?.reason ?? "", /request_user_input/);
  assert.doesNotMatch(blocked?.reason ?? "", /\bAskUserQuestion\b/);
  assert.equal("hookSpecificOutput" in (blocked ?? {}), false);

  const blockedFromTranscript = await dispatchCodexHook(
    "Stop",
    {
      session_id: "cx-stop-1",
      cwd: scratch,
      transcript_path: txPlain,
      stop_hook_active: false,
    },
    { state },
  );
  assert.equal(blockedFromTranscript?.decision, "block");

  const guarded = await dispatchCodexHook(
    "Stop",
    {
      session_id: "cx-stop-1",
      cwd: scratch,
      transcript_path: txPlain,
      stop_hook_active: true,
      last_assistant_message: "Anh muốn em deploy bản nào lên staging không ạ?",
    },
    { state },
  );
  assert.equal(guarded, null);

  const txAsked = makeCodexSessionFile(scratch, "sessions", "stop-asked.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cx-stop-2", cwd: scratch, source: "vscode" } },
    { timestamp: "2026-12-18T08:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Deploy staging" }] } },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "c1", name: "request_user_input_async", input: JSON.stringify({ questions: [{ title: "Approve?" }] }) },
    },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context><cwd>/tmp</cwd></environment_context>" }] },
    },
    { timestamp: "2026-12-18T08:00:03Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Anh chọn phương án nào?" }] } },
  ]);
  const alreadyAsked = await dispatchCodexHook(
    "Stop",
    { session_id: "cx-stop-2", cwd: scratch, transcript_path: txAsked, stop_hook_active: false, last_assistant_message: "Anh chọn phương án nào?" },
    { state },
  );
  assert.equal(alreadyAsked, null);

  const txUnpublished = makeCodexSessionFile(scratch, "sessions", "stop-preview.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cx-stop-3", cwd: scratch, source: "vscode" } },
    { timestamp: "2026-12-18T08:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Post review" }] } },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "c2", name: "exec", input: JSON.stringify({ command: "node scripts/publish-batch.mjs batch.json --summary" }) },
    },
    { timestamp: "2026-12-18T08:00:03Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Preview ready." }] } },
  ]);
  const unpublished = await dispatchCodexHook(
    "Stop",
    { session_id: "cx-stop-3", cwd: scratch, transcript_path: txUnpublished, stop_hook_active: false, last_assistant_message: "Preview ready." },
    { state },
  );
  assert.equal(unpublished?.decision, "block");
  assert.match(unpublished?.reason ?? "", /publish-batch\.mjs/);

  const nonQuestion = await dispatchCodexHook(
    "Stop",
    { session_id: "cx-stop-1", cwd: scratch, transcript_path: txPlain, stop_hook_active: false, last_assistant_message: "Đã hoàn tất kiểm tra, tất cả test đều xanh." },
    { state },
  );
  assert.equal(nonQuestion, null);
});

test("session-search indexes Codex main and subagent transcripts across homes with --no-tools, recap, around, lineage, and Unicode NFC", () => {
  const scratch = tempDir("tedy-codex-search-");
  const fakeHome = join(scratch, "home");
  const state = join(scratch, "state");
  const extraCodexHome = join(scratch, "codex-cliproxy");
  const t3Settings = join(scratch, "t3-settings.json");
  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(
    t3Settings,
    JSON.stringify({
      providerInstances: {
        codexCliproxy: { driver: "codex", config: { homePath: extraCodexHome } },
      },
    }),
    "utf8",
  );

  const nfdProject = `/work/d\u0065\u0301mo-wallet-service`;
  makeCodexSessionFile(fakeHome, ".codex/sessions/2026/12/18", "custom-codex-file.jsonl", [
    { timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cxmain01", cwd: "", source: "vscode" } },
    { timestamp: "2026-12-18T08:00:00Z", type: "turn_context", payload: { cwd: nfdProject } },
    {
      timestamp: "2026-12-18T08:00:00Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /work\n<INSTRUCTIONS>\nBOILERPLATE_AGENTS_SENTINEL\n</INSTRUCTIONS>" }] },
    },
    {
      timestamp: "2026-12-18T08:00:01Z",
      type: "response_item",
      payload: { type: "message", role: "developer", content: [{ type: "input_text", text: "DEV_SYSTEM_SECRET_SENTINEL_XYZ" }] },
    },
    {
      timestamp: "2026-12-18T08:00:02Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Investigate quasarledger settlement reconciliation timeout" }] },
    },
    {
      timestamp: "2026-12-18T08:00:03Z",
      type: "response_item",
      payload: { type: "custom_tool_call", call_id: "t1", name: "exec", input: JSON.stringify({ command: ["rg", "toolonlysentinel", "src/settle.ts"] }) },
    },
    {
      timestamp: "2026-12-18T08:00:04Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Verified quasarledger timeout root cause in src/settle.ts." }] },
    },
    {
      timestamp: "2026-12-18T08:01:00Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Confirm second turn quasarfollowup check" }] },
    },
    {
      timestamp: "2026-12-18T08:01:05Z",
      type: "response_item",
      payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Second turn completed cleanly." }] },
    },
  ]);

  makeCodexSessionFile(extraCodexHome, "sessions/2026/12/18", "rollout-2026-12-18T08-05-00-cxsub02.jsonl", [
    {
      timestamp: "2026-12-18T08:05:00Z",
      type: "session_meta",
      payload: {
        id: "cxsub02",
        cwd: nfdProject,
        forked_from_id: "cxmain01",
        source: { subagent: { thread_spawn: { parent_thread_id: "cxmain01", depth: 1, agent_path: "/root/review" } } },
      },
    },
    {
      timestamp: "2026-12-18T08:05:01Z",
      type: "response_item",
      payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Audit subagentonlyquasar finding" }] },
    },
  ]);

  const env = { HOME: fakeHome, TEDY_T3_SETTINGS: t3Settings };
  const mainHit = searchPastSessions("quasarledger", { home: fakeHome, state, env });
  assert.equal(mainHit.status, "COMPLETE");
  assert.equal(mainHit.results.length, 1, JSON.stringify(mainHit));
  assert.equal(mainHit.results[0].host, "codex");
  assert.equal(mainHit.results[0].sessionId, "cxmain01");
  assert.equal(mainHit.results[0].project, nfdProject.normalize("NFC"));

  const agentsSkipped = searchPastSessions("BOILERPLATE_AGENTS_SENTINEL", { home: fakeHome, state, env });
  assert.equal(agentsSkipped.results.length, 0);

  const devSkipped = searchPastSessions("DEV_SYSTEM_SECRET_SENTINEL_XYZ", { home: fakeHome, state, env });
  assert.equal(devSkipped.results.length, 0);

  const toolHit = searchPastSessions("toolonlysentinel", { home: fakeHome, state, env, noTools: false });
  assert.equal(toolHit.results.length, 1);
  const proseOnly = searchPastSessions("toolonlysentinel", { home: fakeHome, state, env, noTools: true });
  assert.equal(proseOnly.results.length, 0);

  const subHidden = searchPastSessions("subagentonlyquasar", { home: fakeHome, state, env, includeSubagents: false });
  assert.equal(subHidden.results.length, 0);
  const subShown = searchPastSessions("subagentonlyquasar", { home: fakeHome, state, env, includeSubagents: true });
  assert.equal(subShown.results.length, 1);
  assert.equal(subShown.results[0].host, "codex");
  assert.equal(subShown.results[0].isSubagent, true);
  assert.equal(subShown.results[0].lineageId, "cxmain01");

  const recent = listRecentSessions({ home: fakeHome, state, env, project: "d\u00e9mo-wallet" });
  assert.equal(recent.sessions.length, 1);
  assert.equal(recent.sessions[0].host, "codex");

  const recap = recapSession("cxmain01", { home: fakeHome, state, env });
  assert.ok(recap);
  assert.equal(recap.host, "codex");
  assert.match(recap.lastAsk, /quasarfollowup/);
  assert.match(recap.lastReply, /Second turn completed cleanly/);
  assert.ok(recap.topTools.some((t) => t.name === "exec" && t.count === 1));

  const win = getSessionTurnWindow("cxmain01", 2, { radius: 1, home: fakeHome, state, env });
  assert.ok(win);
  assert.equal(win.turns.length, 2);
  assert.match(win.turns[1].body, /quasarfollowup/);

  const statsExit = runSessionCli(["stats", "--json"], { env: { ...env, TEDY_STATE_DIR: state } });
  assert.equal(statsExit, 0);
});

test("codex-transcripts unit boundaries: contextual filter, array args, function_call, symlink rejection, UTF-8 tail truncation, and multi-home isolation", () => {
  assert.equal(isContextualCodexUserText("# AGENTS.md instructions for /x"), true);
  assert.equal(isContextualCodexUserText("<environment_context><cwd>/x</cwd></environment_context>"), true);
  assert.equal(isContextualCodexUserText("<skill><name>tedy-dev</name></skill>"), true);
  assert.equal(isContextualCodexUserText("<subagent_notification>done</subagent_notification>"), true);
  assert.equal(isContextualCodexUserText("<turn_aborted/>"), true);
  assert.equal(isContextualCodexUserText("$tedy-dev fix timeout"), false);

  assert.equal(formatCodexShellCommand({ cmd: ["git", "commit", "-m", "hi there"] }), "git commit -m 'hi there'");
  assert.equal(extractCodexSessionIdFromName("rollout-2026-12-18T08-00-00-abc-123.jsonl"), "abc-123");
  assert.equal(extractCodexSessionIdFromName("arbitrary-session.jsonl"), "arbitrary-session");
  assert.equal(
    extractCodexMessageText([
      { type: "encrypted_content", text: "SECRET" },
      { type: "output_text", text: "visible" },
    ]),
    "visible",
  );

  const infoProc = inspectCodexToolOutput("Process exited with code 2\nOutput:\nboom");
  assert.equal(infoProc.exitCode, 2);
  assert.equal(infoProc.isError, true);
  const infoJson = inspectCodexToolOutput(JSON.stringify({ stdout: "out", stderr: "err", interrupted: true }));
  assert.equal(infoJson.interrupted, true);
  assert.equal(infoJson.isError, true);
  assert.equal(extractCodexToolOutputText([{ text: "a" }, { text: "b" }]), "a\nb");

  const fnRow = normalizeCodexRow({
    type: "response_item",
    payload: { type: "function_call", call_id: "fc1", name: "apply_patch", arguments: "*** Begin Patch\n*** End Patch" },
  });
  assert.equal(fnRow?.kind, "tool_use");
  assert.equal(fnRow?.name, "Edit");
  assert.match(fnRow?.input?.command ?? "", /Begin Patch/);

  const claudeNotHijacked = activeRole([
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "tedy:dev" } }] } },
    { type: "user", message: { role: "user", content: "Compare with Codex $tedy-advisor docs" } },
  ]);
  assert.equal(claudeNotHijacked, "tedy:dev");

  const codexBacktickNotHijacked = activeRole([
    { type: "user", host: "codex", message: { role: "user", content: "$tedy-dev compare with `$tedy-pm` in code" } },
  ]);
  assert.equal(codexBacktickNotHijacked, "tedy:dev");

  const emptyAnswersCarry = buildCompactionCarryover([
    { type: "assistant", message: { content: [{ type: "tool_use", id: "a1", name: "AskUserQuestion", input: { questions: [{ question: "Q?" }] } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a1", content: '{"answers":{}}' }] } },
  ]);
  assert.equal(emptyAnswersCarry, "");

  const scratch = tempDir("tedy-cx-unit-");
  const txPath = join(scratch, "tail.jsonl");
  const pad = "đ".repeat(200);
  writeFileSync(
    txPath,
    [
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `first ${pad}` }] } }),
      "{malformed json line",
      JSON.stringify({ type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "tail-marker-ok" }] } }),
    ].join("\n") + "\n",
    "utf8",
  );
  const tail = readCodexTranscriptTail(txPath, 220);
  assert.equal(tail.length, 1);
  assert.equal(tail[0].message.content[0].text, "tail-marker-ok");

  const linkPath = join(scratch, "link.jsonl");
  symlinkSync(txPath, linkPath);
  assert.deepEqual(readCodexTranscriptTail(linkPath), []);

  const deepDir = join(scratch, "s", "a", "b", "c", "d", "e");
  mkdirSync(deepDir, { recursive: true });
  writeFileSync(join(deepDir, "too-deep.jsonl"), "{}\n", "utf8");
  const readErrs = [];
  assert.equal(listCodexTranscriptFiles([join(scratch, "s")], 0, readErrs).length, 0);
  const lockedDir = join(scratch, "locked");
  mkdirSync(lockedDir, { recursive: true });
  chmodSync(lockedDir, 0o000);
  try {
    listCodexTranscriptFiles([lockedDir], 0, readErrs);
    assert.ok(readErrs.length >= 1 || process.getuid?.() === 0);
  } finally {
    chmodSync(lockedDir, 0o700);
  }

  const fakeHome = join(scratch, "iso-home");
  const extraHome = join(scratch, "codex-alt");
  mkdirSync(join(fakeHome, ".codex", "sessions"), { recursive: true });
  mkdirSync(join(extraHome, "sessions"), { recursive: true });
  const prevCodexHome = process.env.CODEX_HOME;
  process.env.CODEX_HOME = extraHome;
  try {
    const isolated = defaultCodexSessionDirs({ home: fakeHome, env: { ...process.env, HOME: fakeHome } });
    assert.deepEqual(isolated, [join(fakeHome, ".codex", "sessions")]);
    const explicitBoth = defaultCodexSessionDirs({ home: fakeHome, env: { HOME: fakeHome, CODEX_HOME: "~/../codex-alt" } });
    assert.equal(explicitBoth.length, 2);
  } finally {
    if (prevCodexHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = prevCodexHome;
  }
});
