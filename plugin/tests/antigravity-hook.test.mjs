import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { readTranscriptTail } from "../lib/hook-io.mjs";
import { mainTranscript, shownSince } from "../gates/publish-quote-gate.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HOOK = new URL("../scripts/antigravity-hook.mjs", import.meta.url).pathname;

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" },
  }).trim();
}

function runHook(payload, { profile, state, cwd, argv = [], hookPath = HOOK } = {}) {
  const res = spawnSync(process.execPath, [hookPath, ...argv], {
    cwd: cwd ?? tempDir("tedy-agy-hook-cwd-"),
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      TEDY_PROFILE_DIR: profile ?? profileWith({ gates: { noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true } }),
      TEDY_STATE_DIR: state ?? tempDir("tedy-agy-hook-state-"),
    },
  });
  return { status: res.status, raw: res.stdout, out: res.stdout ? JSON.parse(res.stdout) : null, stderr: res.stderr };
}

test("readTranscriptTail prefers transcript_full.jsonl and normalizes Antigravity rows without thinking text", () => {
  const logs = join(tempDir("tedy-agy-logs-"), "brain", "conv-main", ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  const compact = join(logs, "transcript.jsonl");
  const full = join(logs, "transcript_full.jsonl");
  writeFileSync(compact, `${JSON.stringify({ step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-04T08:00:00Z", content: "post draft" })}\n`);
  writeFileSync(
    full,
    [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-04T08:00:00Z", content: "post draft" },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-04T08:00:05Z",
        thinking: "SECRET_THINKING_ONLY",
        content: "VISIBLE_REPLY_BODY",
        tool_calls: [
          { name: "mcp_t3-code_send_to_user", args: { message: "SHOWN_VIA_SEND_TO_USER" } },
          { name: "mcp_t3-code_tool_call", args: { name: "send_to_user", arguments: { message: "SHOWN_VIA_DEFERRED_SEND" } } },
          { name: "mcp_t3-code_send_to_user", args: { message: "FAILED_SEND_BODY" } },
        ],
      },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-04T08:00:06Z", content: "ok" },
      { step_index: 3, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-04T08:00:06Z", content: "ok" },
      { step_index: 4, source: "MODEL", type: "GENERIC", status: "ERROR", created_at: "2026-12-04T08:00:06Z", content: "failed" },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n") + "\n",
  );
  const entries = readTranscriptTail(compact);
  const shown = shownSince(entries, Date.parse("2026-12-04T08:00:01Z"));
  assert.ok(shown.includes("VISIBLE_REPLY_BODY"));
  assert.ok(shown.includes("SHOWN_VIA_SEND_TO_USER"));
  assert.ok(shown.includes("SHOWN_VIA_DEFERRED_SEND"));
  assert.ok(!shown.includes("SECRET_THINKING_ONLY"));
  assert.ok(!shown.includes("FAILED_SEND_BODY"));

  const subLogs = join(logs, "..", "..", "..", "conv-sub", ".system_generated", "logs");
  mkdirSync(subLogs, { recursive: true });
  const subCompact = join(subLogs, "transcript.jsonl");
  writeFileSync(subCompact, "");
  assert.equal(mainTranscript({ transcript_path: subCompact, agy: { conversationId: "conv-sub", rootConversationId: "conv-main" } }), full);
  assert.equal(mainTranscript({ transcript_path: subCompact, agy: { conversationId: "conv-sub", rootConversationId: "missing-root" } }), null);
});

test("PreToolUse denies comments on write_file (including Append) and edit_file (single and Edits[]), and allows clean edits", () => {
  const dir = tempDir("tedy-agy-edit-");
  const file = join(dir, "app.ts");
  writeFileSync(file, "export const a = 1;\n");

  const deniedWrite = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: dir,
    toolCall: { id: "t1", name: "write_file", args: { Path: file, Content: "// comment\nexport const b = 2;\n", Append: true } },
  });
  assert.equal(deniedWrite.status, 0);
  assert.equal(deniedWrite.out.decision, "deny");
  assert.match(deniedWrite.out.reason, /adds comments/);

  const deniedMulti = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: dir,
    toolCall: { id: "t2", name: "edit_file", args: { Path: file, Edits: [{ Target: "const a = 1;", Replacement: "const a = 2; // inline" }] } },
  });
  assert.equal(deniedMulti.out.decision, "deny");

  const cleanEdit = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: dir,
    toolCall: { id: "t3", name: "edit_file", args: { Path: file, Target: "const a = 1;", Replacement: "const a = 2;" } },
  });
  assert.deepEqual(cleanEdit.out, { decision: "allow" });
});

test("PreToolUse maps git-gate, host-write-gate (lazy and eager MCP), infra-secrets-gate, and fails closed on bad stdin", () => {
  const repo = tempDir("tedy-agy-git-");
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "a.txt"), "1\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "checkout", "-q", "-b", "feat/x");

  const nonDraftPr = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "t1", name: "run_command", args: { CommandLine: "gh pr create --title x --body y" } },
  });
  assert.equal(nonDraftPr.out.decision, "deny");

  const forcePush = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "t2", name: "run_command", args: { CommandLine: "git push --force origin feat/x" } },
  });
  assert.equal(forcePush.out.decision, "deny");
  assert.match(forcePush.out.reason, /\[AP-[0-9a-f]{8}\]/);
  assert.match(forcePush.out.reason, /ask_question/);

  const lazyHostWrite = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "t3", name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "pull_request_merge", Arguments: { number: 1 } } },
  });
  assert.equal(lazyHostWrite.out.decision, "deny");

  const eagerDeferredWrite = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "t4", name: "mcp_t3-code_tool_call", args: { name: "pull_request_create", arguments: {} } },
  });
  assert.equal(eagerDeferredWrite.out.decision, "deny");

  const eagerRead = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "t5", name: "mcp_t3-code_link_pull_request", args: { url: "https://github.com/o/r/pull/1" } },
  });
  assert.deepEqual(eagerRead.out, { decision: "allow" });

  const state = tempDir("tedy-agy-secrets-state-");
  const secretFile = join(state, "infra-secrets", "secret.json");
  mkdirSync(join(state, "infra-secrets"), { recursive: true });
  writeFileSync(secretFile, "{\"secret\":\"1\"}\n");
  const secretRead = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: repo,
      toolCall: { id: "t6", name: "read_file", args: { Path: secretFile } },
    },
    { state },
  );
  assert.equal(secretRead.out.decision, "deny");

  const badJson = runHook("not-valid-json");
  assert.equal(badJson.status, 0);
  assert.equal(badJson.out.decision, "deny");
});

test("PostToolUse on invoke_subagent and parent transcript fallback enforce reviewer and test-runner subagent gates", () => {
  const state = tempDir("tedy-agy-sub-state-");
  const dir = tempDir("tedy-agy-sub-ws-");

  const postSpawn = runHook(
    {
      hookEventName: "PostToolUse",
      conversationId: "root-1",
      rootConversationId: "root-1",
      cwd: dir,
      toolCall: { id: "s1", name: "invoke_subagent", args: { TypeName: "tedy-reviewer", Role: "Spec Reviewer", Prompt: "check" } },
      result: 'Created the following subagent:\n{\n  "conversationId": "sub-rev-1"\n}\n',
      error: "",
    },
    { state },
  );
  assert.deepEqual(postSpawn.out, {});

  const revWrite = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "sub-rev-1",
      rootConversationId: "root-1",
      cwd: dir,
      toolCall: { id: "s2", name: "write_file", args: { Path: join(dir, "x.txt"), Content: "hi" } },
    },
    { state },
  );
  assert.equal(revWrite.out.decision, "deny");
  assert.match(revWrite.out.reason, /reviewer is read-only/);

  const revMutateCmd = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "sub-rev-1",
      rootConversationId: "root-1",
      cwd: dir,
      toolCall: { id: "s3", name: "run_command", args: { CommandLine: "npm install" } },
    },
    { state },
  );
  assert.equal(revMutateCmd.out.decision, "deny");

  const revReadCmd = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "sub-rev-1",
      rootConversationId: "root-1",
      cwd: dir,
      toolCall: { id: "s4", name: "run_command", args: { CommandLine: "git status -s" } },
    },
    { state },
  );
  assert.deepEqual(revReadCmd.out, { decision: "allow" });

  const brain = join(tempDir("tedy-agy-brain-"), "brain");
  const rootLogs = join(brain, "root-2", ".system_generated", "logs");
  const subLogs = join(brain, "sub-tester-2", ".system_generated", "logs");
  mkdirSync(rootLogs, { recursive: true });
  mkdirSync(subLogs, { recursive: true });
  writeFileSync(
    join(rootLogs, "transcript_full.jsonl"),
    [
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-04T08:00:00Z", tool_calls: [{ name: "invoke_subagent", args: { TypeName: "tedy-test-runner", Role: "Tester", Prompt: "run" } }] },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-04T08:00:01Z", content: '{"conversationId": "sub-tester-2"}' },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
  const subTx = join(subLogs, "transcript.jsonl");
  writeFileSync(subTx, "");

  const testerOutside = runHook({
    hookEventName: "PreToolUse",
    conversationId: "sub-tester-2",
    rootConversationId: "root-2",
    transcriptPath: subTx,
    cwd: dir,
    toolCall: { id: "t1", name: "write_file", args: { Path: join(dir, "src", "app.ts"), Content: "export const x = 1;\n" } },
  });
  assert.equal(testerOutside.out.decision, "deny");

  const testerInside = runHook({
    hookEventName: "PreToolUse",
    conversationId: "sub-tester-2",
    rootConversationId: "root-2",
    transcriptPath: subTx,
    cwd: dir,
    toolCall: { id: "t2", name: "write_file", args: { Path: join(dir, "app-evidence", "report.md"), Content: "ok\n" } },
  });
  assert.deepEqual(testerInside.out, { decision: "allow" });
});

test("SessionStart, PostToolUse push-report overwriteResult, and Stop decision-nudge respect Antigravity lifecycle rules", () => {
  const profile = profileWith({ language: { chat: "vi" }, gates: { approvals: "strict" } });
  const repo = tempDir("tedy-agy-lifecycle-");
  git(repo, "init", "-q", "-b", "main");
  writeFileSync(join(repo, "f.ts"), "export const v = 1;\n");
  git(repo, "add", "f.ts");
  git(repo, "commit", "-q", "-m", "init");

  const startMain = runHook({ hookEventName: "SessionStart", conversationId: "m1", rootConversationId: "m1", cwd: repo }, { profile });
  assert.ok(Array.isArray(startMain.out.injectSteps));
  assert.match(startMain.out.injectSteps[0].systemMessage.systemMessage, /ask_question/);

  const startSub = runHook({ hookEventName: "SessionStart", conversationId: "s1", rootConversationId: "m1", cwd: repo }, { profile });
  assert.deepEqual(startSub.out, {});

  writeFileSync(join(repo, "f.ts"), "export const v = 2;\n");
  const postPush = runHook(
    {
      hookEventName: "PostToolUse",
      conversationId: "m1",
      rootConversationId: "m1",
      cwd: repo,
      toolCall: { id: "p1", name: "run_command", args: { CommandLine: "git push origin main" } },
      result: "Everything up-to-date",
      error: "",
    },
    { profile },
  );
  assert.match(postPush.out.overwriteResult, /Everything up-to-date/);
  assert.match(postPush.out.overwriteResult, /Tracked files were left uncommitted/);

  const logs = join(tempDir("tedy-agy-stop-"), "logs");
  mkdirSync(logs, { recursive: true });
  const tx = join(logs, "transcript_full.jsonl");
  writeFileSync(
    tx,
    [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-04T08:00:00Z", content: "lam gi tiep" },
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-04T08:00:02Z", content: "Anh muốn chọn phương án nào?" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );

  const stopBusy = runHook({ hookEventName: "Stop", conversationId: "m1", rootConversationId: "m1", fullyIdle: false, continuationActive: false, terminationReason: "NO_TOOL_CALL", transcriptPath: tx, cwd: repo }, { profile });
  assert.deepEqual(stopBusy.out, { decision: "allow" });

  const stopSub = runHook({ hookEventName: "Stop", conversationId: "s1", rootConversationId: "m1", fullyIdle: true, continuationActive: false, terminationReason: "NO_TOOL_CALL", transcriptPath: tx, cwd: repo }, { profile });
  assert.deepEqual(stopSub.out, { decision: "allow" });

  const stopNudge = runHook({ hookEventName: "Stop", conversationId: "m1", rootConversationId: "m1", fullyIdle: true, continuationActive: false, terminationReason: "NO_TOOL_CALL", transcriptPath: tx, cwd: repo }, { profile });
  assert.equal(stopNudge.out.decision, "continue");
  assert.match(stopNudge.out.reason, /ask_question/);

  const stopContinued = runHook({ hookEventName: "Stop", conversationId: "m1", rootConversationId: "m1", fullyIdle: true, continuationActive: true, terminationReason: "NO_TOOL_CALL", transcriptPath: tx, cwd: repo }, { profile });
  assert.deepEqual(stopContinued.out, { decision: "allow" });
});

test("Antigravity PreToolUse allows clean pushes, draft PRs and infra-run read, holds one-way doors until ask_question grants [AP-<8hex>], and unlocks review-run-gate", () => {
  const root = tempDir("tedy-agy-host-ask-");
  const remote = join(root, "remote.git");
  const repo = join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, repo], { stdio: "ignore" });
  writeFileSync(join(repo, "a.txt"), "1\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "init");
  git(repo, "push", "-q", "-u", "origin", "main");
  git(repo, "checkout", "-q", "-b", "feat/clean");
  writeFileSync(join(repo, "a.txt"), "2\n");
  git(repo, "commit", "-q", "-am", "feat");

  const cleanPush = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "p1", name: "run_command", args: { CommandLine: "git push -u origin feat/clean" } },
  });
  assert.deepEqual(cleanPush.out, { decision: "allow" });

  const dryPush = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "p2", name: "run_command", args: { CommandLine: "git push --dry-run origin feat/clean" } },
  });
  assert.deepEqual(dryPush.out, { decision: "allow" });

  const draftPr = runHook({
    hookEventName: "PreToolUse",
    conversationId: "c1",
    rootConversationId: "c1",
    cwd: repo,
    toolCall: { id: "p3", name: "run_command", args: { CommandLine: "gh pr create --draft --title x --body 'OP#none: chore'" } },
  });
  assert.deepEqual(draftPr.out, { decision: "allow" });

  const head = git(repo, "rev-parse", "HEAD");
  git(repo, "update-ref", "refs/pr/9", head);
  const wt = join(repo, ".worktrees", "pr-9");
  git(repo, "worktree", "add", "-q", "--detach", wt, head);
  const state = tempDir("tedy-agy-rr-state-");
  const profile = profileWith({ language: { chat: "en" } });

  const blockedTest = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: wt,
      toolCall: { id: "r1", name: "run_command", args: { CommandLine: "npm test" } },
    },
    { state, profile },
  );
  assert.equal(blockedTest.out.decision, "deny");

  runHook(
    {
      hookEventName: "PostToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: wt,
      toolCall: {
        id: "q1",
        name: "ask_question",
        args: {
          questions: [
            {
              question: `PR #9 head ${head}: run what?`,
              is_multi_select: false,
              options: ["(Recommended) Typecheck and lint only", "Typecheck, lint, format check and tests", "Run nothing"],
            },
          ],
        },
      },
      result: "Created At: 2026-12-04T15:00:00+07:00\nA1: Typecheck, lint, format check and tests",
      error: "",
    },
    { state, profile },
  );

  const allowedTest = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: wt,
      toolCall: { id: "r2", name: "run_command", args: { CommandLine: "npm test" } },
    },
    { state, profile },
  );
  assert.deepEqual(allowedTest.out, { decision: "allow" });

  const infraRead = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: repo,
      toolCall: { id: "i1", name: "run_command", args: { CommandLine: "node /k/plugin/scripts/infra-run.mjs read shop/dev -- aws s3 ls" } },
    },
    { state, profile },
  );
  assert.deepEqual(infraRead.out, { decision: "allow" });

  const mainPushCmd = "git push origin main";
  const heldMainPush = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: repo,
      toolCall: { id: "m1", name: "run_command", args: { CommandLine: mainPushCmd } },
    },
    { state, profile },
  );
  assert.equal(heldMainPush.out.decision, "deny");
  const token = /\[AP-([0-9a-f]{8})\]/.exec(heldMainPush.out.reason)?.[1];
  assert.ok(token, heldMainPush.out.reason);

  runHook(
    {
      hookEventName: "PostToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: repo,
      toolCall: {
        id: "q2",
        name: "ask_question",
        args: {
          questions: [
            {
              question: `Push to main [AP-${token}]?`,
              is_multi_select: false,
              options: [`(Recommended) Approve [AP-${token}]`, "Hold"],
            },
          ],
        },
      },
      result: `Created At: 2026-12-04T15:01:00+07:00\nA1: (Recommended) Approve [AP-${token}]`,
      error: "",
    },
    { state, profile },
  );

  const allowedMainPush = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "c1",
      rootConversationId: "c1",
      cwd: repo,
      toolCall: { id: "m2", name: "run_command", args: { CommandLine: mainPushCmd } },
    },
    { state, profile },
  );
  assert.deepEqual(allowedMainPush.out, { decision: "auto_approve" });
});

test("hardened cross-surface parity: compact double-encoded transcripts, O(1) subagent descriptors, Desktop IDE tools, file:// URIs, executionNum Stop guard, BOM/argv[2] fail-closed, and bundled review-run-gate", () => {
  const compactLogs = join(tempDir("tedy-agy-compact-only-"), "brain", "c-comp", ".system_generated", "logs");
  mkdirSync(compactLogs, { recursive: true });
  const compactOnly = join(compactLogs, "transcript.jsonl");
  writeFileSync(
    compactOnly,
    [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-04T09:00:00Z", content: "go" },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-04T09:00:02Z",
        content: "",
        tool_calls: [
          { name: "mcp_t3-code_send_to_user", args: { message: JSON.stringify("COMPACT_LINE_1\nCOMPACT_LINE_2") } },
          { name: "run_command", args: { CommandLine: JSON.stringify("git status") } },
        ],
      },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-04T09:00:03Z", content: "ok" },
      { step_index: 3, source: "MODEL", type: "RUN_COMMAND", status: "DONE", created_at: "2026-12-04T09:00:04Z", content: "clean" },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
  const compactShown = shownSince(readTranscriptTail(compactOnly), Date.parse("2026-12-04T09:00:01Z"));
  assert.ok(compactShown.includes("COMPACT_LINE_1 COMPACT_LINE_2"), compactShown);
  assert.ok(!compactShown.includes("\\n"), compactShown);

  const brain = join(tempDir("tedy-agy-desc-"), "brain");
  const parentDescDir = join(brain, "parent-1", ".system_generated", "subagents");
  const subLogs = join(brain, "sub-desc-rev", ".system_generated", "logs");
  mkdirSync(parentDescDir, { recursive: true });
  mkdirSync(subLogs, { recursive: true });
  writeFileSync(join(parentDescDir, "sub-desc-rev.json"), JSON.stringify({ subagentDescriptor: { typeName: "tedy-reviewer" } }));
  const subTx = join(subLogs, "transcript.jsonl");
  writeFileSync(subTx, "");

  const dir = tempDir("tedy-agy-ide-");
  const fileUri = pathToFileURL(join(dir, "ide.ts")).href;
  writeFileSync(join(dir, "ide.ts"), "export const x = 1;\n");

  const descRevView = runHook({
    hookEventName: "PreToolUse",
    conversationId: "sub-desc-rev",
    parentConversationId: "parent-1",
    rootConversationId: "root-0",
    transcriptPath: subTx,
    cwd: dir,
    toolCall: { id: "v1", name: "view_file", args: { AbsolutePath: fileUri } },
  });
  assert.deepEqual(descRevView.out, { decision: "allow" });

  const descRevWrite = runHook({
    hookEventName: "PreToolUse",
    conversationId: "sub-desc-rev",
    parentConversationId: "parent-1",
    rootConversationId: "root-0",
    transcriptPath: subTx,
    cwd: dir,
    toolCall: { id: "v2", name: "write_to_file", args: { TargetFile: fileUri, CodeContent: "export const x = 2;\n" } },
  });
  assert.equal(descRevWrite.out.decision, "deny");

  const ideCommentDeny = runHook({
    hookEventName: "PreToolUse",
    conversationId: "m1",
    rootConversationId: "m1",
    cwd: dir,
    toolCall: {
      id: "e1",
      name: "multi_replace_file_content",
      args: { TargetFile: fileUri, ReplacementChunks: [{ TargetContent: "const x = 1;", ReplacementContent: "const x = 2; // comment" }] },
    },
  });
  assert.equal(ideCommentDeny.out.decision, "deny");
  assert.match(ideCommentDeny.out.reason, /adds comments/);

  const state = tempDir("tedy-agy-many-state-");
  mkdirSync(join(state, "infra-secrets"), { recursive: true });
  const sec = join(state, "infra-secrets", "db.env");
  writeFileSync(sec, "PASS=1\n");
  const manyReadDeny = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "m1",
      rootConversationId: "m1",
      cwd: dir,
      toolCall: { id: "m1", name: "read_many_files", args: { Paths: [join(dir, "ide.ts"), pathToFileURL(sec).href] } },
    },
    { state },
  );
  assert.equal(manyReadDeny.out.decision, "deny");

  const stringMcpDeny = runHook({
    hookEventName: "PreToolUse",
    conversationId: "m1",
    rootConversationId: "m1",
    cwd: dir,
    toolCall: { id: "mc1", name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "tool_call", Arguments: JSON.stringify({ name: "pull_request_merge", arguments: {} }) } },
  });
  assert.equal(stringMcpDeny.out.decision, "deny");

  const emptyToolDeny = runHook({
    hookEventName: "PreToolUse",
    conversationId: "m1",
    rootConversationId: "m1",
    cwd: dir,
    toolCall: { id: "em1", name: "   ", args: {} },
  });
  assert.equal(emptyToolDeny.out.decision, "deny");

  const bomAndArgvDeny = runHook("\uFEFF{}", { argv: ["PreToolUse"] });
  assert.equal(bomAndArgvDeny.out.decision, "deny");

  const stopExecNum = runHook({
    hookEventName: "Stop",
    conversationId: "m1",
    rootConversationId: "m1",
    fullyIdle: true,
    continuationActive: false,
    executionNum: 1,
    terminationReason: "NO_TOOL_CALL",
    finalModelOutput: "Anh muốn chọn phương án nào?",
    cwd: dir,
  });
  assert.deepEqual(stopExecNum.out, { decision: "allow" });

  const wsRepo = tempDir("tedy-agy-ws-fallback-");
  git(wsRepo, "init", "-q", "-b", "main");
  writeFileSync(join(wsRepo, "a.txt"), "1\n");
  git(wsRepo, "add", "a.txt");
  git(wsRepo, "commit", "-q", "-m", "init");
  const head = git(wsRepo, "rev-parse", "HEAD");
  git(wsRepo, "update-ref", "refs/pr/55", head);
  const wt = join(wsRepo, ".worktrees", "pr-55");
  git(wsRepo, "worktree", "add", "-q", "--detach", wt, head);

  const bundleDir = join(tempDir("tedy-agy-bundle-hook-"), "tedy");
  const buildCli = new URL("../scripts/antigravity-build.mjs", import.meta.url).pathname;
  const pluginSrc = new URL("../", import.meta.url).pathname;
  assert.equal(spawnSync(process.execPath, [buildCli, "build", bundleDir, "--source", pluginSrc], { encoding: "utf8" }).status, 0);

  const bundledReviewDeny = runHook(
    {
      hookEventName: "PreToolUse",
      conversationId: "m1",
      rootConversationId: "m1",
      cwd: homedir(),
      workspacePaths: [wsRepo],
      toolCall: { id: "rc1", name: "run_command", args: { CommandLine: "npm test", Cwd: wt } },
    },
    { state, hookPath: join(bundleDir, "scripts", "antigravity-hook.mjs"), argv: ["PreToolUse"] },
  );
  assert.equal(bundledReviewDeny.out.decision, "deny");
  assert.match(bundledReviewDeny.out.reason, /\/tedy-review-pr/);
  assert.match(bundledReviewDeny.out.reason, /skills\/tedy-review-pr\/references\/checkout\.md/);
  assert.match(bundledReviewDeny.out.reason, /ask_question/);
  assert.doesNotMatch(bundledReviewDeny.out.reason, /AskUserQuestion|\/tedy:review-pr/);

  const hugeFile = join(dir, "huge-ide.log");
  writeFileSync(hugeFile, Buffer.alloc(2 * 1024 * 1024 + 128, 0x62));
  const boundedView = runHook({
    hookEventName: "PreToolUse",
    conversationId: "m1",
    rootConversationId: "m1",
    cwd: dir,
    toolCall: { id: "vf1", name: "view_file", args: { AbsolutePath: hugeFile, StartLine: 1, EndLine: 50 } },
  });
  assert.deepEqual(boundedView.out, { decision: "allow" });

  const manyHugeDeny = runHook({
    hookEventName: "PreToolUse",
    conversationId: "m1",
    rootConversationId: "m1",
    cwd: dir,
    toolCall: { id: "rmf1", name: "read_many_files", args: { Paths: [join(dir, "ide.ts"), hugeFile] } },
  });
  assert.equal(manyHugeDeny.out.decision, "deny");
  assert.match(manyHugeDeny.out.reason, /context-firewall/);
});

test("pair a reminder only with the matching invocation, forget it on Stop, and never store the prompt", () => {
  const state = tempDir("tedy-agy-invocation-");
  const folder = join(state, "agy-invocations");
  const profile = profileWith({ language: { chat: "vi" } });
  const transcriptPath = join(state, "transcript.jsonl");
  writeFileSync(transcriptPath, "");
  const run = (hookEventName, extra) => runHook({
    conversationId: "session", rootConversationId: "session", invocationNum: 0, initialNumSteps: 11,
    lastUserInput: "<CONTEXT_SUMMARY> private data", hookEventName, transcriptPath, ...extra,
  }, { state, profile }).out;
  assert.ok(run("PreInvocation").injectSteps);
  const [key] = readdirSync(folder);
  assert.equal(readFileSync(join(folder, key), "utf8"), "[11,0]");
  for (const extra of [{ initialNumSteps: 12 }, { invocationNum: 1 }, { invocationNum: null }, { conversationId: "child" }]) {
    assert.deepEqual(run("PostInvocation", extra), {});
    assert.deepEqual(readdirSync(folder), [key]);
  }
  assert.deepEqual(run("PostInvocation"), {});
  assert.deepEqual(run("PostInvocation"), {});
  assert.deepEqual(run("PreInvocation"), {});
  assert.deepEqual(readdirSync(folder), []);
  assert.ok(run("PreInvocation", { lastUserInput: "<CONTEXT_SUMMARY> second" }).injectSteps);
  run("Stop", { fullyIdle: false });
  assert.deepEqual(readdirSync(folder), []);
  run("PostInvocation");
  const log = readFileSync(join(state, "gate-log.jsonl"), "utf8");
  assert.equal(log.match(/"paired"/g)?.length, 1);
  assert.doesNotMatch(log, /private data/);
});

test("PreInvocation emits pressure once for a measured crossing in the main planner", () => {
  const state = tempDir("tedy-agy-pressure-");
  const tx = join(state, "transcript.jsonl");
  const payload = { hookEventName: "PreInvocation", conversationId: "p", rootConversationId: "p", transcriptPath: tx };
  writeFileSync(tx, [190000, 210000].map((input_tokens, step_index) => JSON.stringify({ type: "PLANNER_RESPONSE", status: "DONE", model: "m", input_tokens, step_index })).join("\n"));
  assert.deepEqual(runHook({ ...payload, conversationId: "child" }, { state }).out, {});
  assert.match(JSON.stringify(runHook(payload, { state }).out), /crossed 200K/);
  assert.deepEqual(runHook(payload, { state }).out, {});
});

test("PreInvocation recovers active role from SKILL.md read_file once per <CONTEXT_SUMMARY> compaction and stays silent otherwise", () => {
  const profile = profileWith({ language: { chat: "vi" } });
  const state = tempDir("tedy-agy-preinv-state-");
  const logs = join(tempDir("tedy-agy-preinv-logs-"), "brain", "conv-comp-1", ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  const tx = join(logs, "transcript.jsonl");
  writeFileSync(
    tx,
    [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-04T10:00:00Z", content: "review PR" },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-04T10:00:02Z",
        tool_calls: [{ name: "read_file", args: { Path: "/opt/gemini/config/plugins/tedy/skills/tedy-review-pr/SKILL.md" } }],
      },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n") + "\n",
  );

  const normalTurn = runHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-comp-1",
      rootConversationId: "conv-comp-1",
      transcriptPath: tx,
      lastUserInput: "tiếp tục kiểm tra PR",
    },
    { profile, state },
  );
  assert.deepEqual(normalTurn.out, {});

  const subCompaction = runHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "sub-comp-1",
      rootConversationId: "conv-comp-1",
      transcriptPath: tx,
      lastUserInput: "<CONTEXT_SUMMARY>\nSummary v1\n</CONTEXT_SUMMARY>",
    },
    { profile, state },
  );
  assert.deepEqual(subCompaction.out, {});

  const firstCompaction = runHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-comp-1",
      rootConversationId: "conv-comp-1",
      transcriptPath: tx,
      lastUserInput: "<CONTEXT_SUMMARY>\nSummary v1\n</CONTEXT_SUMMARY>",
    },
    { profile, state },
  );
  assert.ok(Array.isArray(firstCompaction.out.injectSteps));
  const msg = firstCompaction.out.injectSteps[0].systemMessage.systemMessage;
  assert.match(msg, /Active role before compaction: \/tedy-review-pr/);
  assert.match(msg, /skills\/tedy-review-pr\/SKILL\.md/);
  assert.match(msg, /ask_question/);
  assert.match(msg, /options/);
  assert.doesNotMatch(msg, /AskUserQuestion|\/tedy:review-pr|option labels and descriptions/);

  const duplicateCompaction = runHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-comp-1",
      rootConversationId: "conv-comp-1",
      transcriptPath: tx,
      lastUserInput: "<CONTEXT_SUMMARY>\nSummary v1\n</CONTEXT_SUMMARY>",
    },
    { profile, state },
  );
  assert.deepEqual(duplicateCompaction.out, {});

  const secondCompaction = runHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-comp-1",
      rootConversationId: "conv-comp-1",
      transcriptPath: tx,
      lastUserInput: "<CONTEXT_SUMMARY>\nSummary v2 later\n</CONTEXT_SUMMARY>",
    },
    { profile, state },
  );
  assert.ok(Array.isArray(secondCompaction.out.injectSteps));
});
