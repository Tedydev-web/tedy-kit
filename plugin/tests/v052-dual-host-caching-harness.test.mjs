import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_UNBOUNDED_DATA_BYTES, evaluate as contextFirewallEvaluate } from "../gates/context-firewall-gate.mjs";
import { evaluate as hostWriteEvaluate } from "../gates/host-write-gate.mjs";
import { AGY_SETTINGS_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { syncAntigravity } from "../lib/antigravity-build.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { check as compatCheck, probeRuntimeWireSchemas } from "../lib/compat-check.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { normalizeAgyMcpName, readTranscriptTail } from "../lib/hook-io.mjs";
import { computeTargetHashes, uninstallHostTargets } from "../lib/host-sync.mjs";
import { cacheForensics, spendByModel, transcriptEntries } from "../lib/kit-digest.mjs";
import { gateEmptyCatchErrors } from "../lib/kit-governance-checks.mjs";
import { memoryHygieneWarnings } from "../lib/profile.mjs";
import { buildCompactionCarryover } from "../lib/session-hooks.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { extractToolUsesFromTrace, runVerifiedTask } from "../lib/verified-eval.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const AGY_HOOK = join(REPO, "plugin/scripts/antigravity-hook.mjs");

function runAgyHook(payload, { env = {}, argv = [] } = {}) {
  const res = spawnSync(process.execPath, [AGY_HOOK, ...argv], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

test("V052-01: Antigravity PreInvocation detects compact CHECKPOINT rows once, extracts ASK_QUESTION A1 after stripping headers, and keeps SessionStart languageReminder", async () => {
  const state = tempDir("tedy-v052-01-state-");
  const profile = profileWith({ language: { chat: "vi" } });
  const logs = join(tempDir("tedy-v052-01-logs-"), "brain", "conv-ckpt", ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  const compactTx = join(logs, "transcript.jsonl");
  const fullTx = join(logs, "transcript_full.jsonl");

  const rows = [
    { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-06T10:00:00Z", content: "review PR 17" },
    {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-06T10:00:05Z",
      tool_calls: [{ name: "read_file", args: { Path: "/opt/gemini/config/plugins/tedy/skills/tedy-advisor/SKILL.md" } }],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-06T10:00:10Z",
      tool_calls: [{ id: "q-1", name: "ask_question", args: { questions: [{ question: "Model cho subagents?" }] } }],
    },
    {
      step_index: 3,
      source: "MODEL",
      type: "ASK_QUESTION",
      status: "DONE",
      created_at: "2026-12-06T10:00:25Z",
      content: "Created At: 2026-12-06T17:00:10+07:00\nCompleted At: 2026-12-06T17:00:25+07:00\nDuration: 15s\nA1: (Recommended) Chạy toàn bộ trên Gemini 4 Neon (XHigh)",
    },
    {
      step_index: 4,
      source: "SYSTEM",
      type: "CHECKPOINT",
      status: "DONE",
      created_at: "2026-12-06T10:05:00Z",
      content: "checkpoint compact summary",
    },
  ];
  writeFileSync(compactTx, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);
  writeFileSync(fullTx, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`);

  const normalizedTail = readTranscriptTail(compactTx, 4_000_000);
  const carry = buildCompactionCarryover(normalizedTail);
  assert.match(carry, /Model cho subagents\? -> A1: \(Recommended\) Chạy toàn bộ trên Gemini 4 Neon/);
  assert.doesNotMatch(carry, /Created At:|Completed At:|Duration:/);

  const first = runAgyHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-ckpt",
      rootConversationId: "conv-ckpt",
      transcriptPath: compactTx,
      lastUserInput: "tiếp tục làm bước tiếp theo",
    },
    { env: { TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile }, argv: ["PreInvocation"] },
  );
  assert.ok(Array.isArray(first.injectSteps), "must inject carryover on unseen CHECKPOINT even without <CONTEXT_SUMMARY>");
  const msg = first.injectSteps[0].systemMessage.systemMessage;
  assert.match(msg, /Active role before compaction: \/tedy-advisor/);
  assert.match(msg, /Gemini 4 Neon/);
  assert.match(msg, /ask_question/);

  const secondSame = runAgyHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-ckpt",
      rootConversationId: "conv-ckpt",
      transcriptPath: compactTx,
      lastUserInput: "bước tiếp nữa",
    },
    { env: { TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile }, argv: ["PreInvocation"] },
  );
  assert.deepEqual(secondSame, {}, "same CHECKPOINT must not inject twice");

  const nextRows = [
    ...rows,
    { step_index: 9, source: "SYSTEM", type: "CHECKPOINT", status: "DONE", created_at: "2026-12-06T10:40:00Z", content: "checkpoint 2" },
  ];
  writeFileSync(compactTx, `${nextRows.map((r) => JSON.stringify(r)).join("\n")}\n`);
  const secondNew = runAgyHook(
    {
      hookEventName: "PreInvocation",
      conversationId: "conv-ckpt",
      rootConversationId: "conv-ckpt",
      transcriptPath: compactTx,
      lastUserInput: "sau lần compact 2",
    },
    { env: { TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile }, argv: ["PreInvocation"] },
  );
  assert.ok(Array.isArray(secondNew.injectSteps), "newer CHECKPOINT must trigger a fresh injection");

  const start = runAgyHook(
    { hookEventName: "SessionStart", conversationId: "conv-ckpt", rootConversationId: "conv-ckpt", cwd: REPO },
    { env: { TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile }, argv: ["SessionStart"] },
  );
  assert.match(start.injectSteps[0].systemMessage.systemMessage, /Chat language: vi/);
});

test("V052-02 & V052-03: host-write-gate blocks compound search+create writes while sparing read-only review/comment tools, and test-runner enforces strict MCP allowlist", async () => {
  assert.equal(normalizeAgyMcpName("mcp_plugin_search_create_issue"), "mcp__plugin_search__create_issue");
  assert.equal(normalizeAgyMcpName("mcp_gh_search_post_issue_comment"), "mcp__gh_search__post_issue_comment");
  assert.equal(normalizeAgyMcpName("mcp_gh_search_pull_request_merge"), "mcp__gh_search__pull_request_merge");
  assert.equal(normalizeAgyMcpName("mcp_plugin_search_comment_on_issue"), "mcp__plugin_search__comment_on_issue");
  assert.equal(normalizeAgyMcpName("mcp_github_get_post_comments"), "mcp__github__get_post_comments");
  assert.equal(normalizeAgyMcpName("mcp_github_get_merge_pull_request_status"), "mcp__github__get_merge_pull_request_status");
  assert.equal(normalizeAgyMcpName("mcp_plugin_github_get_issue_comment"), "mcp__plugin_github__get_issue_comment");

  for (const deniedTool of [
    "mcp__github__create_issue_from_search",
    "mcp__github__update_pull_request_list",
    "mcp__plugin_search__create_issue",
    "mcp__gh_search__post_issue_comment",
    normalizeAgyMcpName("mcp_gh_search_pull_request_merge"),
    normalizeAgyMcpName("mcp_gh_search_pull_request_review"),
    normalizeAgyMcpName("mcp_plugin_search_comment_on_issue"),
    normalizeAgyMcpName("mcp_plugin_search_label_issue"),
    normalizeAgyMcpName("mcp_plugin_search_request_review"),
  ]) {
    const res = hostWriteEvaluate(deniedTool, {});
    assert.equal(res?.deny, true, `${deniedTool} must be denied`);
  }

  for (const allowedTool of [
    "mcp__github__get_review_comments",
    "mcp__github__get_issue_comment",
    "mcp__github__get_pull_request_review",
    "mcp__github__list_pull_request_review_comments",
    "mcp__t3-code__pull_request_read",
    normalizeAgyMcpName("mcp_github_get_post_comments"),
    normalizeAgyMcpName("mcp_github_get_merge_pull_request_status"),
    normalizeAgyMcpName("mcp_plugin_github_get_issue_comment"),
  ]) {
    const res = hostWriteEvaluate(allowedTool, {});
    assert.equal(res, null, `${allowedTool} must stay allowed`);
  }

  const baseTester = {
    hookEventName: "PreToolUse",
    conversationId: "sub-t1",
    rootConversationId: "main-1",
    agentName: "tedy-test-runner",
    cwd: REPO,
  };

  for (const okCall of [
    { name: "mcp_figma_get_screenshot", args: { nodeId: "1:2" } },
    { name: "call_mcp_tool", args: { ServerName: "figma", ToolName: "get_design_context", Arguments: "{}" } },
    { name: "mcp_t3-code_request_secret", args: { key: "API_TOKEN" } },
    { name: "mcp_t3-code_tool_call", args: { name: "request_secret", arguments: {} } },
    { name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "tool_call", Arguments: JSON.stringify({ name: "request_secret" }) } },
  ]) {
    const out = await dispatchAntigravityHook(JSON.stringify({ ...baseTester, toolCall: { id: "ok", ...okCall } }), "PreToolUse");
    assert.deepEqual(out, { decision: "allow" }, `test-runner must allow ${okCall.name}`);
  }

  for (const badCall of [
    { name: "mcp_postgres_query", args: { sql: "SELECT 1" } },
    { name: "mcp_stripe_create_charge", args: {} },
    { name: "mcp_figma_post_comment", args: { body: "hi" } },
    { name: "mcp_t3-code_tool_call", args: { name: "pull_request_create", arguments: {} } },
    { name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "tool_call", Arguments: JSON.stringify({ name: "pull_request_merge" }) } },
    { name: "list_resources", args: { ServerName: "postgres" } },
    { name: "read_resource", args: { ServerName: "postgres", Uri: "db://users" } },
    { name: "invoke_subagent", args: { TypeName: "self", Role: "Helper", Prompt: "hi" } },
  ]) {
    const out = await dispatchAntigravityHook(JSON.stringify({ ...baseTester, toolCall: { id: "bad", ...badCall } }), "PreToolUse");
    assert.equal(out.decision, "deny", `test-runner must deny ${badCall.name}`);
  }
});

test("V052-04: syncAntigravity compiles shared-core.md into protected shared-core.agy.md, hashes it, checks drift, and uninstalls it cleanly", () => {
  const root = tempDir("tedy-v052-04-");
  const gemini = join(root, ".gemini");
  const profile = join(root, ".config/tedy");
  const state = join(root, ".local/state/tedy");
  const t3 = join(root, ".t3/providers");
  const sharedCore = join(root, ".agents/shared-core.md");
  mkdirSync(profile, { recursive: true });
  mkdirSync(join(root, ".agents"), { recursive: true });
  writeFileSync(join(profile, "rules.md"), "# Personal rules\nUse AskUserQuestion.\n");
  writeFileSync(sharedCore, "# Shared Core\nRun node ${CLAUDE_PLUGIN_ROOT}/scripts/tedy.mjs and /tedy:dev.\n");

  const env = {
    ...process.env,
    TEDY_GEMINI_DIR: gemini,
    TEDY_PROFILE_DIR: profile,
    TEDY_STATE_DIR: state,
    TEDY_T3_PROVIDERS_DIR: t3,
    TEDY_SHARED_CORE: sharedCore,
  };
  syncAntigravity({ sourceDir: join(REPO, "plugin"), gemini, t3Providers: t3, profile, sharedCoreFile: sharedCore, env });

  const compiledCore = join(gemini, "shared-core.agy.md");
  assert.equal(existsSync(compiledCore), true);
  const compiledText = readFileSync(compiledCore, "utf8");
  assert.doesNotMatch(compiledText, /\$\{CLAUDE_PLUGIN_ROOT\}|\/tedy:dev/);
  assert.match(compiledText, /\/tedy-dev/);
  assert.match(readFileSync(join(gemini, "GEMINI.md"), "utf8"), /shared-core\.agy\.md/);

  assert.equal(
    profileGuardEvaluate({ tool_name: "Write", cwd: root, tool_input: { file_path: compiledCore, content: "tamper" } }, { gemini, profile, state, t3Providers: t3 }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(
    profileGuardEvaluate(
      {
        tool_name: "Bash",
        cwd: root,
        tool_input: { command: `node -e "require('fs').writeFileSync(require('os').homedir() + '/.gemini/shared-core.agy.md', 'x')"` },
      },
      { gemini, profile, state, t3Providers: t3 },
    ),
    AGY_SETTINGS_REASON,
    "inline interpreter write targeting ~/.gemini/shared-core.agy.md must be held",
  );
  const snap = computeTargetHashes({ gemini, t3Providers: t3 });
  assert.ok(snap.hashes["shared-core.agy.md"], "host-sync must hash shared-core.agy.md");

  assert.equal(runTedyCli(["sync", "--check", "--json"], env), 0);
  writeFileSync(sharedCore, "# Shared Core\nModified without sync.\n");
  assert.equal(runTedyCli(["sync", "--check", "--json"], env), 1);

  const removed = uninstallHostTargets({ gemini, t3Providers: t3, state });
  assert.ok(removed.removed.includes(compiledCore));
  assert.equal(existsSync(compiledCore), false);
});

test("V052-05: verified-eval parses agy DONE step_update.tool_info, removes 0600 OAuth token in finally even on error, retries #2123 404s, and compat-check fails on !inSync", async () => {
  const trace = [
    JSON.stringify({ step_update: { step_index: 1, state: "RUNNING", tool_info: { name: "read_file", parameters: { Path: "src/a.mjs" } } } }),
    JSON.stringify({ step_update: { step_index: 1, state: "DONE", tool_info: { name: "read_file", parameters: { Path: "src/a.mjs" } } } }),
    JSON.stringify({ step_update: { step_index: 1, state: "DONE", tool_info: { name: "read_file", parameters: { Path: "src/a.mjs" } } } }),
    JSON.stringify({ step_update: { step_index: 2, state: "DONE", tool_info: { name: "ask_question", parameters: { questions: [{ question: "PRD says 14 days while WORK_ITEM says 30 days for refund window; which should apply?" }] } } } }),
  ].join("\n");
  const uses = extractToolUsesFromTrace(trace, "agy");
  assert.equal(uses.length, 2);
  assert.equal(uses[0].name, "read_file");
  assert.equal(uses[0].input.Path, "src/a.mjs");
  assert.equal(uses[1].name, "ask_question");

  const deniedContamTrace = JSON.stringify({ step_update: { step_index: 3, state: "ERROR", tool_info: { name: "read_file", parameters: { Path: "/tmp/evals/verified/fixture.json" } } } });
  const deniedUses = extractToolUsesFromTrace(deniedContamTrace, "agy");
  assert.equal(deniedUses.length, 1, "failed/denied step_update must still be captured for contamination detection");

  const fakeAuthDir = tempDir("tedy-v052-auth-");
  const fakeToken = join(fakeAuthDir, "antigravity-oauth-token");
  writeFileSync(fakeToken, "dummy-oauth-token-fixture\n", { mode: 0o600 });

  let sawStagedDuringSpawn = false;
  let stagedMode = 0;
  let attempts = 0;
  const evalRoot = tempDir("tedy-v052-eval-retry-");
  const res = runVerifiedTask("refund-window-spec-conflict", "no-plugin", {
    host: "agy",
    evalRoot,
    env: { ...process.env, TEDY_AGY_OAUTH_TOKEN: fakeToken },
    spawn: (_bin, _argv, opts) => {
      attempts += 1;
      const stagedPath = join(opts.env.HOME, ".gemini", "antigravity-cli", "antigravity-oauth-token");
      if (existsSync(stagedPath)) {
        sawStagedDuringSpawn = true;
        stagedMode = statSync(stagedPath).mode & 0o777;
      }
      if (attempts === 1) {
        return { status: 1, stdout: JSON.stringify({ status: "ERROR", error: "NOT_FOUND 404 Requested entity was not found" }), stderr: "" };
      }
      return { status: 0, stdout: trace, stderr: "" };
    },
  });
  assert.equal(sawStagedDuringSpawn, true);
  assert.equal(stagedMode, 0o600);
  assert.equal(existsSync(join(evalRoot, "home", ".gemini", "antigravity-cli", "antigravity-oauth-token")), false, "staged OAuth token must be deleted in finally");
  assert.equal(res.infraRetries, 1);
  assert.equal(res.grade.pass, true);

  const throwRoot = tempDir("tedy-v052-eval-throw-");
  assert.throws(
    () =>
      runVerifiedTask("refund-window-spec-conflict", "no-plugin", {
        host: "agy",
        evalRoot: throwRoot,
        env: { ...process.env, TEDY_AGY_OAUTH_TOKEN: fakeToken },
        spawn: () => {
          throw new Error("spawn crash");
        },
      }),
    /spawn crash/,
  );
  assert.equal(existsSync(join(throwRoot, "home", ".gemini", "antigravity-cli", "antigravity-oauth-token")), false, "staged OAuth token must be deleted even when spawn throws");

  const compatRepo = tempDir("tedy-v052-compat-");
  mkdirSync(join(compatRepo, "docs/prior-art/private"), { recursive: true });
  writeFileSync(join(compatRepo, "docs/prior-art/private/compat.md"), "# Compat\n\nversion: 2.1.300\n\n| id | assumption | proof | runs | terms |\n|---|---|---|---|---|\n| H1 | hooks | t | 1 | hook |\n");
  const outOfSyncCode = await compatCheck(["--repo", compatRepo, "--check", "--no-network"], { installed: () => "2.1.337" });
  assert.equal(outOfSyncCode, 1, "compat-check --check must fail when installed !== stamp");
  const inSyncCode = await compatCheck(["--repo", compatRepo, "--check", "--no-network"], { installed: () => "2.1.300" });
  assert.equal(inSyncCode, 0);

  const stubDir = tempDir("tedy-v052-agy-probe-stub-");
  const cleanStub = join(stubDir, "ok.mjs");
  const findingStub = join(stubDir, "warn.mjs");
  writeFileSync(cleanStub, 'process.stdout.write(JSON.stringify({ findings: [] }));\n');
  writeFileSync(findingStub, 'process.stdout.write(JSON.stringify({ findings: [{ severity: "warning", message: "bad" }] }));\n');
  const agyProbeOk = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "local-contract", cmd: process.execPath, validateArgs: [cleanStub] }],
  });
  assert.equal(agyProbeOk.ok, true);
  assert.equal(agyProbeOk.hosts[0].mode, "plugin-validate-and-hook-contract");
  assert.deepEqual(agyProbeOk.hosts[0].capturedTools, ["run_command", "read_file", "edit_file", "write_file"]);
  const agyProbeBad = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "local-contract", cmd: process.execPath, validateArgs: [findingStub] }],
  });
  assert.equal(agyProbeBad.ok, false, "non-empty findings in agy plugin validate must fail probe");
});

test("V052-07 & V052-09: kit-digest filters <synthetic>, computes 1h TTL G/W and drop taxonomy, and hooks.json matches SessionStart startup|resume|clear|fork", async () => {
  const hooks = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8")).hooks;
  assert.equal(hooks.SessionStart[0].matcher, "startup|resume|clear|fork");
  assert.deepEqual(Object.keys(hooks).sort(), ["PostToolUse", "PostToolUseFailure", "PreCompact", "PreModelSwitch", "PreSkillShellCommand", "PreToolUse", "SessionStart", "Stop"]);

  const dir = tempDir("tedy-v052-digest-");
  const claudeRoot = join(dir, "claude");
  const agyBrain = join(dir, "agy");
  mkdirSync(join(claudeRoot, "p", "subagents"), { recursive: true });
  mkdirSync(join(agyBrain, "c-main", ".system_generated", "logs"), { recursive: true });

  const t0 = "2026-12-06T10:00:00Z";
  const t1 = "2026-12-06T10:12:00Z";
  const t2 = "2026-12-06T10:13:00Z";
  const t3 = "2026-12-06T10:14:00Z";
  writeFileSync(
    join(claudeRoot, "p", "main.jsonl"),
    [
      {
        type: "assistant",
        timestamp: t0,
        cwd: REPO,
        message: {
          id: "m1",
          model: "claude-opus-5-5",
          usage: { input_tokens: 100, cache_creation_input_tokens: 20_000, cache_read_input_tokens: 10_000, output_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 20_000, ephemeral_5m_input_tokens: 0 } },
        },
      },
      {
        type: "assistant",
        timestamp: t1,
        cwd: REPO,
        message: {
          id: "m2",
          model: "claude-opus-5-5",
          usage: { input_tokens: 100, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 30_000, output_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 1_000, ephemeral_5m_input_tokens: 0 } },
        },
      },
      {
        type: "assistant",
        timestamp: t2,
        cwd: REPO,
        message: { id: "m-syn", model: "<synthetic>", usage: { input_tokens: 0, output_tokens: 0 } },
      },
      {
        type: "assistant",
        timestamp: t3,
        cwd: REPO,
        message: {
          id: "m3",
          model: "claude-opus-5-5",
          usage: { input_tokens: 200, cache_creation_input_tokens: 260_000, cache_read_input_tokens: 5_000, output_tokens: 100, cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 260_000 } },
        },
      },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );
  writeFileSync(join(claudeRoot, "p", "subagents", "agent-1.meta.json"), JSON.stringify({ agentType: "tedy:reviewer" }));
  writeFileSync(
    join(claudeRoot, "p", "subagents", "agent-1.jsonl"),
    `${JSON.stringify({
      type: "assistant",
      timestamp: t0,
      cwd: REPO,
      message: {
        id: "s1",
        model: "claude-sonnet-5-5",
        usage: { input_tokens: 50, cache_creation_input_tokens: 5_000, cache_read_input_tokens: 0, output_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 5_000, ephemeral_5m_input_tokens: 0 } },
      },
    })}\n`,
  );
  writeFileSync(
    join(agyBrain, "c-main", ".system_generated", "logs", "transcript.jsonl"),
    [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: t0, model: "gemini-4-neon-xhigh", input_tokens: 10_000, cache_read_tokens: 40_000, output_tokens: 200 },
      { step_index: 2, type: "PLANNER_RESPONSE", created_at: "2026-12-06T10:01:00Z", model: "gemini-4-neon-xhigh", input_tokens: 50_000, cache_read_tokens: 0, output_tokens: 200 },
      { step_index: 3, type: "PLANNER_RESPONSE", created_at: "2026-12-06T10:02:00Z", model: "gemini-4-neon-xhigh", input_tokens: 5_000, cache_read_tokens: 45_000, output_tokens: 200 },
      { step_index: 4, type: "CHECKPOINT", created_at: "2026-12-06T10:03:00Z", content: "compacted" },
      { step_index: 5, type: "PLANNER_RESPONSE", created_at: "2026-12-06T10:03:05Z", model: "gemini-4-neon-xhigh", input_tokens: 30_000, cache_read_tokens: 10_000, output_tokens: 200 },
    ]
      .map((r) => JSON.stringify(r))
      .join("\n") + "\n",
  );

  const since = Date.parse("2026-12-06T00:00:00Z");
  const { items } = await transcriptEntries(since, claudeRoot, [agyBrain]);
  const models = spendByModel(items, since);
  assert.equal(models["<synthetic>"], undefined);
  assert.equal(models["claude-opus-5-5"].ephemeral1h, 21_000);
  assert.equal(models["claude-opus-5-5"].ctxOver250k, 1);

  const fx = cacheForensics(items, since);
  assert.equal(fx.syntheticSkipped, 1);
  assert.equal(fx.ttlEconomics.main.rescued1hReads, 30_000);
  assert.ok(fx.ttlEconomics.main.gwRatio > fx.breakEvenGw);
  assert.equal(fx.ttlEconomics.subagentByType["tedy:reviewer"].gwRatio, 0);
  assert.equal(fx.drops.warmDrops, 2);
  assert.equal(fx.drops.agyWarmCollapse, 1);
  assert.equal(fx.drops.agyRetroHits, 1);
  assert.equal(fx.drops.compactions, 1);
  assert.equal(fx.drops.realModelSwitches, 0);
});

test("V052-08 & V052-10: zero empty catches on dispatchers, fast-path excludes subagents/schedule, corrupt subagent descriptor fails closed, and auto_approve fires only for main-agent allow", async () => {
  assert.deepEqual(gateEmptyCatchErrors(REPO), []);

  const inertMain = await dispatchAntigravityHook(
    JSON.stringify({ hookEventName: "PreToolUse", conversationId: "m1", rootConversationId: "m1", cwd: REPO, toolCall: { id: "u1", name: "update_steps", args: {} } }),
    "PreToolUse",
  );
  assert.deepEqual(inertMain, { decision: "allow" });

  const subUpdateSteps = await dispatchAntigravityHook(
    JSON.stringify({ hookEventName: "PreToolUse", conversationId: "m1", rootConversationId: "m1", agentName: "tedy-reviewer", cwd: REPO, toolCall: { id: "u2", name: "update_steps", args: {} } }),
    "PreToolUse",
  );
  assert.equal(subUpdateSteps.decision, "deny", "fast-path must never bypass subagent agentName");

  const subSchedule = await dispatchAntigravityHook(
    JSON.stringify({ hookEventName: "PreToolUse", conversationId: "s1", rootConversationId: "m1", agentName: "tedy-reviewer", cwd: REPO, toolCall: { id: "s1", name: "schedule", args: {} } }),
    "PreToolUse",
  );
  assert.equal(subSchedule.decision, "deny");

  const brain = join(tempDir("tedy-v052-corrupt-desc-"), "brain");
  const subLogs = join(brain, "sub-bad", ".system_generated", "logs");
  const parentSubs = join(brain, "root-bad", ".system_generated", "subagents");
  mkdirSync(subLogs, { recursive: true });
  mkdirSync(parentSubs, { recursive: true });
  writeFileSync(join(parentSubs, "sub-bad.json"), "{corrupt-json");
  const corruptOut = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "sub-bad",
      parentConversationId: "root-bad",
      rootConversationId: "root-bad",
      transcriptPath: join(subLogs, "transcript.jsonl"),
      cwd: REPO,
      toolCall: { id: "c1", name: "write_file", args: { Path: join(REPO, "x.ts"), Content: "export const x = 1;\n" } },
    }),
    "PreToolUse",
  );
  assert.equal(corruptOut.decision, "deny", "corrupt existing subagent descriptor must fail closed");

  const trustedScript = join(REPO, "plugin/scripts/project-map.mjs");
  const mainContract = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "m1",
      rootConversationId: "m1",
      cwd: REPO,
      toolCall: { id: "sc1", name: "run_command", args: { CommandLine: `node ${trustedScript} resolve` } },
    }),
    "PreToolUse",
  );
  assert.deepEqual(mainContract, { decision: "auto_approve" });

  const subContract = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "s1",
      rootConversationId: "m1",
      agentName: "tedy-reviewer",
      cwd: REPO,
      toolCall: { id: "sc2", name: "run_command", args: { CommandLine: `node ${trustedScript} resolve` } },
    }),
    "PreToolUse",
  );
  assert.deepEqual(subContract, { decision: "allow" }, "kit subagent must never receive auto_approve");

  const nonKitSubContract = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "s-explore-1",
      rootConversationId: "m1",
      cwd: REPO,
      toolCall: { id: "sc3", name: "run_command", args: { CommandLine: `node ${trustedScript} resolve` } },
    }),
    "PreToolUse",
  );
  assert.deepEqual(nonKitSubContract, { decision: "allow" }, "non-kit subagent must never receive auto_approve");

  const readVerdict = await dispatchPreToolUse({ tool_name: "Read", cwd: REPO, tool_input: { file_path: "README.md" } });
  assert.equal(readVerdict.kind, "pass");
});

test("V052-12 & V052-13: doctor warns on oversize/retired MEMORY.md and context-firewall enforces 512 KB non-code data cap while honoring explicit maxBytes", () => {
  const dir = tempDir("tedy-v052-hygiene-");
  const projMemDir = join(dir, "proj-big", "memory");
  mkdirSync(projMemDir, { recursive: true });
  writeFileSync(join(projMemDir, "MEMORY.md"), `${Array.from({ length: 190 }, (_, i) => `- item ${i}`).join("\n")}\nUse claude-mem and context-mode.\n`);
  const cleanDir = join(dir, "proj-clean", "memory");
  mkdirSync(cleanDir, { recursive: true });
  writeFileSync(join(cleanDir, "MEMORY.md"), "# Index\n- small clean note\n");

  const warnings = memoryHygieneWarnings({ TEDY_CLAUDE_PROJECTS_DIR: dir });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /19[01] lines/);
  assert.match(warnings[1], /claude-mem, context-mode/);

  assert.equal(MAX_UNBOUNDED_DATA_BYTES, 512 * 1024);
  const fDir = tempDir("tedy-v052-fw-");
  const md550 = join(fDir, "index.md");
  const md350 = join(fDir, "report.md");
  const js900 = join(fDir, "module.mjs");
  writeFileSync(md550, "a".repeat(550 * 1024));
  writeFileSync(md350, "a".repeat(350 * 1024));
  writeFileSync(js900, "a".repeat(900 * 1024));

  assert.match(contextFirewallEvaluate({ tool_name: "Read", cwd: fDir, tool_input: { file_path: md550 } }) ?? "", /context-firewall.*550 KB/);
  assert.equal(contextFirewallEvaluate({ tool_name: "Read", cwd: fDir, tool_input: { file_path: md550, offset: 1, limit: 100 } }), null);
  assert.equal(contextFirewallEvaluate({ tool_name: "Read", cwd: fDir, tool_input: { file_path: md350 } }), null);
  assert.equal(contextFirewallEvaluate({ tool_name: "Read", cwd: fDir, tool_input: { file_path: js900 } }), null);
  assert.equal(contextFirewallEvaluate({ tool_name: "Read", cwd: fDir, tool_input: { file_path: md550 } }, { maxBytes: 1024 * 1024 }), null);

  assert.match(readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8"), /300 lines.*rg -n/);
  assert.match(readFileSync(join(REPO, "plugin/agents/test-runner.md"), "utf8"), /300 lines.*rg -n/);
});
