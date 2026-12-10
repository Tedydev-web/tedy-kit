import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { extractAgyUserPrompt, splitAgyModelThinking } from "../lib/agy-transcripts.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { approvalLoad } from "../lib/approval-load.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { evaluate as evaluateHostWrite } from "../gates/host-write-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import {
  atomicWriteSync,
  detectRuntimeHost,
  isT3Host,
  normalizeAgyMcpName,
  openRegularFileReadOnly,
  safeSliceUtf16,
  safeTailUtf16,
  spillHookOutput,
} from "../lib/hook-io.mjs";
import {
  cacheForensics,
  cacheReadMultiplier,
  compareCacheCost,
  transcriptEntries,
  transcriptForensics,
} from "../lib/kit-digest.mjs";
import { evaluateKillCriteria, skillStocktake } from "../lib/kit-telemetry.mjs";
import { memoryHygieneWarnings } from "../lib/profile.mjs";
import { batchFailed, pushFailed, recoverPersistedToolOutput } from "../lib/push-report.mjs";
import { addReviewWorktree } from "../lib/review-worktree.mjs";
import { buildCompactionCarryover, buildPreCompactInstructions } from "../lib/session-hooks.mjs";
import { hasPromptStringExpansion, unreadable } from "../lib/shell-unreadable.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));

const T3_ENV_KEYS = [
  "T3CODE_HOME",
  "T3CODE_THREAD_ID",
  "T3_ACP_MCP_ENDPOINT",
  "T3_ACP_MCP_NODE",
  "T3_CODE",
  "T3_ENVIRONMENT_ID",
  "T3_THREAD_ID",
  "T3_PROVIDER",
  "ANTIGRAVITY_APP_DATA_DIR",
  "ANTIGRAVITY_CONFIG_DIR",
  "GEMINI_HOME",
  "GEMINI_CLI_HOME",
  "TEDY_T3_PROVIDERS_DIR",
];

test("P0.1: Bash prompt-string expansion (${var@P} incl. nested braces/newlines, PS0/1/2/4, PROMPT_COMMAND, nameref, array[0], mapfile, ANSI-C \\U) is refused without false positives", async () => {
  const bypasses = [
    `a='$(git push --force)'; echo "\${a@P}"`,
    `printf -v a '%s' '$(echo ok)'; echo "\${a[\${#x}]@P}"`,
    `printf -v a '%s' '$(echo ok)'; echo "\${a[\n0]@P}"`,
    `PS4='$(git push --force)'; set -x; echo hi`,
    `PS0='$(id)'; PS1='$(id)'; PS2='$(id)'`,
    `PS4[0]='$(id)'; set -x; true`,
    `PROMPT_COMMAND[0]='id'`,
    `declare -n r=PS4; r='$(id)'; set -x; true`,
    `printf -v a "%s" '$(touch /tmp/pwn)'; echo "\${a@P}"`,
    `printf -v 'PS4[0]' '%s' '$(id)'; set -x; true`,
    `read -r "P""S4[0]" <<< '$(id)'`,
    `mapfile -t PS4 <<< '$(id)'; set -x; true`,
    `readarray -t PROMPT_COMMAND <<< 'id'`,
    `P"S4"='$(id)'; set -x; true`,
    `PROMPT_COMMAND='$(id)'`,
    `printf -vPS4 '%s' '$(id)'; set -x`,
    `bash -c $'\${a@\\x50}'`,
    `bash -c $'\${a@\\U00000050}'`,
  ];
  for (const cmd of bypasses) {
    assert.equal(hasPromptStringExpansion(cmd), true, `expected prompt-string expansion hit for: ${cmd}`);
    assert.ok(unreadable(cmd), `expected unreadable() hit for: ${cmd}`);
    const rev = reviewerVerdict(cmd, REPO);
    assert.equal(rev.decision, "deny", `expected reviewer-gate deny for: ${cmd}`);
  }
  const benign = [
    `echo "hello world"`,
    `rg -n "PS4=" plugin/lib/`,
    `rg -n '\${var@P}' docs/`,
    `git grep "PROMPT_COMMAND="`,
    `git commit -m "block PS4= and read PS4 bypass"`,
    `git status --short`,
    `printf '%s\\n' "version=1.0"`,
  ];
  for (const cmd of benign) {
    assert.equal(hasPromptStringExpansion(cmd), false, `unexpected prompt-string hit for: ${cmd}`);
  }
  const state = tempDir("tedy-v063-p01-state-");
  const profile = tempDir("tedy-v063-p01-profile-");
  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { ghWrites: true } }));
  const prevState = process.env.TEDY_STATE_DIR;
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  try {
    process.env.TEDY_STATE_DIR = state;
    process.env.TEDY_PROFILE_DIR = profile;
    const gateRes = await dispatchPreToolUse({
      tool_name: "Bash",
      tool_input: { command: `printf -v a '%s' '$(git push --force)'; echo "\${a[\${#x}]@P}"` },
      cwd: REPO,
    });
    assert.equal(gateRes.kind, "deny");
  } finally {
    if (prevState === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevState;
    if (prevProfile === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProfile;
  }
});

test("P0.2: review-worktree isolates untrusted git hooks and locks on common dir synchronously", () => {
  const root = tempDir("tedy-v063-wt-");
  const repo = join(root, "repo");
  const hooksDir = join(root, "evil-hooks");
  const marker = join(root, "hook-ran.txt");
  mkdirSync(repo, { recursive: true });
  mkdirSync(hooksDir, { recursive: true });
  const hookFile = join(hooksDir, "post-checkout");
  writeFileSync(hookFile, `#!/bin/sh\necho pwn > "${marker}"\n`);
  chmodSync(hookFile, 0o755);
  const git = (...args) =>
    execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" },
    });
  git("init", "-q", "-b", "main");
  git("config", "commit.gpgsign", "false");
  git("config", "core.hooksPath", hooksDir);
  writeFileSync(join(repo, "app.ts"), "export const ok = 1;\n");
  writeFileSync(join(repo, "CLAUDE.md"), "# untrusted\n");
  git("add", "app.ts", "CLAUDE.md");
  git("commit", "-q", "-m", "init");
  const sha = git("rev-parse", "HEAD").trim();
  const res = addReviewWorktree(repo, ".worktrees/pr-1", sha);
  assert.equal(res.sha, sha);
  assert.equal(existsSync(marker), false, "post-checkout hook must never execute inside review-worktree");
  assert.equal(existsSync(join(res.path, "CLAUDE.md")), false);
  assert.equal(existsSync(join(res.path, "app.ts")), true);
});

test("P0.3: isT3Host detects live T3 ACP env and t3_worktree_handoff/t3_project_clone are gated end-to-end across hooks.json, gate-dispatch, hook-io, host-write-gate, and antigravity-hook", async () => {
  assert.equal(isT3Host({ T3CODE_THREAD_ID: "thr-1" }), true);
  assert.equal(isT3Host({ T3_ACP_MCP_ENDPOINT: "http://127.0.0.1:1234" }), true);
  assert.equal(isT3Host({ T3_ACP_MCP_NODE: "/usr/bin/node" }), true);
  assert.equal(isT3Host({ GEMINI_HOME: "/tmp/u/.t3/userdata/providers/antigravity/abc/config" }), true);
  assert.equal(isT3Host({ ANTIGRAVITY_APP_DATA_DIR: "/tmp/u/.t3/userdata/providers/antigravity/abc/antigravity-acp" }), true);
  assert.equal(isT3Host({ HOME: "/tmp/plain-user" }), false);
  assert.equal(detectRuntimeHost({ T3_ACP_MCP_ENDPOINT: "http://127.0.0.1:9" }, { defaultSurface: "antigravity" }).surface, "t3-code");

  assert.equal(normalizeAgyMcpName("mcp_t3_code_t3_worktree_handoff"), "mcp__t3_code__t3_worktree_handoff");
  assert.equal(normalizeAgyMcpName("mcp_t3_code_t3_project_clone"), "mcp__t3_code__t3_project_clone");

  const hooksCfg = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8"));
  const preMatcher = new RegExp(hooksCfg.hooks.PreToolUse[0].matcher);
  for (const tool of ["mcp__t3-code__t3_worktree_handoff", "mcp__t3-code__t3_project_clone"]) {
    assert.equal(preMatcher.test(tool), true, `hooks.json PreToolUse matcher must match ${tool}`);
    assert.equal(evaluateHostWrite(tool, {}, "tedy:reviewer")?.deny, true);
    assert.equal(evaluateHostWrite(tool, {}, "tedy:test-runner")?.deny, true);
    assert.equal(evaluateHostWrite(tool, {})?.ask, true);
    const dispatchedSub = await dispatchPreToolUse({ tool_name: tool, agent_type: "tedy:reviewer", tool_input: {}, cwd: REPO });
    assert.equal(dispatchedSub.kind, "deny");
    const dispatchedMain = await dispatchPreToolUse({ tool_name: tool, tool_input: {}, cwd: REPO, session_id: "s-t3-main" });
    assert.equal(dispatchedMain.kind, "deny", `main-session ${tool} must be held via one-way AP token`);
    assert.match(dispatchedMain.reason, /\[AP-[0-9a-f]{8}\]/);
  }
  const agyMainHold = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "root-t3-main",
      rootConversationId: "root-t3-main",
      cwd: REPO,
      toolCall: { id: "c0", name: "mcp_t3-code_t3_worktree_handoff", args: {} },
    }),
    "PreToolUse",
  );
  assert.equal(agyMainHold.decision, "deny");
  assert.match(agyMainHold.reason, /\[AP-[0-9a-f]{8}\]/);
  const agySubDeny = await dispatchAntigravityHook(
    JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "sub-t1",
      rootConversationId: "root-1",
      agentName: "tedy-test-runner",
      cwd: REPO,
      toolCall: { id: "c1", name: "mcp_t3-code_t3_project_clone", args: {} },
    }),
    "PreToolUse",
  );
  assert.equal(agySubDeny.decision, "deny");
});

test("P0.4 & P0.5: openRegularFileReadOnly, spillHookOutput symlink guard, atomicWriteSync, UTF-16 safe slicing, approvalLoad symlink safety, and persistedOutputPath recovery", () => {
  const root = tempDir("tedy-v063-fs-");
  const realFile = join(root, "real.txt");
  const linkFile = join(root, "link.txt");
  writeFileSync(realFile, "hello\n");
  symlinkSync(realFile, linkFile);
  assert.throws(() => openRegularFileReadOnly(linkFile));
  assert.throws(() => openRegularFileReadOnly(root));

  const target = join(root, "state.json");
  atomicWriteSync(target, '{"ok":true}\n', { mode: 0o600 });
  assert.equal(readFileSync(target, "utf8"), '{"ok":true}\n');

  const outsideDir = join(root, "outside");
  mkdirSync(outsideDir, { recursive: true });
  const symlinkState = join(root, "state-sym");
  mkdirSync(symlinkState, { recursive: true });
  symlinkSync(outsideDir, join(symlinkState, "hook-spill"));
  assert.throws(
    () => spillHookOutput("x".repeat(12_000), { stateDir: symlinkState, prefix: "test" }),
    /refused unsafe hook spill directory/,
  );

  assert.equal(safeSliceUtf16("a😀b", 2), "a");
  assert.equal(safeSliceUtf16("a😀b", 3), "a😀");
  assert.equal(safeTailUtf16("a😀b", 2), "b");
  assert.equal(safeTailUtf16("a😀b", 3), "😀b");

  const projectsSym = join(root, "sym-projects", "p1");
  mkdirSync(projectsSym, { recursive: true });
  symlinkSync(realFile, join(projectsSym, "linked.jsonl"));
  const loadRes = approvalLoad({ projects: join(root, "sym-projects"), state: join(root, "empty-state"), since: "2026-01-01" });
  assert.equal(typeof loadRes.days, "object");

  const claudeCfg = join(root, "claude-cfg");
  const toolResults = join(claudeCfg, "projects", "demo-proj", "sess-1", "tool-results");
  mkdirSync(toolResults, { recursive: true });
  const bigOut = join(toolResults, "bash-1.txt");
  const tailMsg = "\npublish-batch: item 1 of 2 failed\n! [rejected] main -> main\n";
  writeFileSync(bigOut, `${"Tiếng Việt 😀 ".repeat(6000)}${tailMsg}`);
  const env = { HOME: root, CLAUDE_CONFIG_DIR: claudeCfg };
  const recovered = recoverPersistedToolOutput({ persistedOutputPath: bigOut }, env);
  assert.equal(batchFailed({}, recovered), true);
  assert.equal(pushFailed(recovered), true);

  const partialLineOut = join(toolResults, "partial-fatal.txt");
  const prefix = `${"x".repeat(65_540)}non`;
  const midLine = `fatal: should-not-match-start\n${"ok line\n".repeat(8192)}`;
  writeFileSync(partialLineOut, `${prefix}${midLine}`);
  const recoveredPartial = recoverPersistedToolOutput({ persistedOutputPath: partialLineOut }, env);
  assert.equal(pushFailed(recoveredPartial), false);

  const badNamedFile = join(claudeCfg, "projects", "demo-proj", "tool-results");
  writeFileSync(badNamedFile, "not inside a tool-results directory\n");
  assert.equal(recoverPersistedToolOutput({ persistedOutputPath: badNamedFile }, env), "");

  const escaped = join(root, "secret.txt");
  writeFileSync(escaped, "must-not-read\n");
  assert.equal(recoverPersistedToolOutput({ persistedOutputPath: escaped }, env), "");
  const symInResults = join(toolResults, "sym.txt");
  symlinkSync(escaped, symInResults);
  assert.equal(recoverPersistedToolOutput({ persistedOutputPath: symInResults }, env), "");
});

test("Batch 2: model-aware cache pricing + coldExtraSpendUnits, native cache_miss_reason priority, used1h reset, AGY stepIndex/CHECKPOINT/unwrapAgyArg, and zero-token warm-switch banner", async () => {
  assert.deepEqual(splitAgyModelThinking("Gemini-4-Neon-XHigh"), {
    model: "Gemini-4-Neon-XHigh",
    baseModel: "gemini-4-neon",
    thinkingLevel: "xhigh",
  });
  assert.equal(splitAgyModelThinking("Gemini-4-Neon").baseModel, "gemini-4-neon");
  assert.equal(extractAgyUserPrompt("<USER_SETTINGS_CHANGE>switched</USER_SETTINGS_CHANGE>Real prompt"), "Real prompt");

  assert.equal(cacheReadMultiplier("claude-opus-5-5"), 0.05);
  assert.equal(cacheReadMultiplier("claude-sonnet-5-5[1m]"), 0.05);
  assert.equal(cacheReadMultiplier("gemini-4-neon-xhigh"), 0.05);
  assert.equal(cacheReadMultiplier("claude-fable-5-2"), 0.025);
  assert.equal(cacheReadMultiplier("claude-fable-5[1m]"), 0.025);
  assert.equal(cacheReadMultiplier("claude-haiku-5-5"), 0.1);

  const t0 = Date.parse("2026-12-10T01:00:00Z");
  const agyEntries = [
    {
      id: "agy:s1:3",
      at: new Date(t0 + 20_000).toISOString(),
      host: "agy",
      sessionKey: "agy:s1",
      model: "gemini-4-neon-medium",
      stepIndex: 3,
      usage: { input_tokens: 110_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 800 },
    },
    {
      id: "agy:s1:1",
      at: new Date(t0 + 30_000).toISOString(),
      host: "agy",
      sessionKey: "agy:s1",
      model: "gemini-4-neon-xhigh",
      stepIndex: 1,
      usage: { input_tokens: 5_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 100_000, output_tokens: 900 },
    },
  ];
  const agyFx = cacheForensics(agyEntries, t0 - 1000);
  assert.equal(agyFx.drops.thinkingSwitches, 1);
  assert.equal(agyFx.drops.thinkingSwitchDrops, 1);
  assert.equal(agyFx.drops.realModelSwitches, 0);

  const dropCostEntries = [
    {
      id: "msg_f1",
      at: new Date(t0).toISOString(),
      host: "claude",
      sessionKey: "fable-1",
      model: "claude-fable-5-2",
      usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 100_000, output_tokens: 500 },
    },
    {
      id: "msg_f2",
      at: new Date(t0 + 60_000).toISOString(),
      host: "claude",
      sessionKey: "fable-1",
      model: "claude-fable-5-2",
      cacheMissReason: "tools_changed",
      usage: {
        input_tokens: 1000,
        cache_creation_input_tokens: 100_000,
        cache_creation: { ephemeral_5m_input_tokens: 100_000, ephemeral_1h_input_tokens: 0 },
        cache_read_input_tokens: 0,
        output_tokens: 500,
      },
    },
  ];
  const fableCost = compareCacheCost(dropCostEntries, t0 - 1000);
  assert.equal(fableCost.coldExtraSpendUnits, Math.round(1000 * 0.975 + 100_000 * 1.225));

  const claudeEntries = [
    {
      id: "msg_1",
      at: new Date(t0).toISOString(),
      host: "claude",
      sessionKey: "c1",
      model: "claude-opus-5-5",
      fileReads: [{ path: "src/a.ts", bounded: false }],
      usage: {
        input_tokens: 1000,
        cache_creation_input_tokens: 80_000,
        cache_creation: { ephemeral_1h_input_tokens: 80_000, ephemeral_5m_input_tokens: 0 },
        cache_read_input_tokens: 120_000,
        output_tokens: 1000,
      },
    },
    {
      id: "msg_2",
      at: new Date(t0 + 400_000).toISOString(),
      host: "claude",
      sessionKey: "c1",
      model: "claude-sonnet-5-5",
      fileReads: [{ path: "src/a.ts", bounded: false }],
      cacheMissReason: "previous_message_not_found",
      cacheMissedInputTokens: 90_000,
      usage: {
        input_tokens: 1000,
        cache_creation_input_tokens: 90_000,
        cache_read_input_tokens: 10_000,
        output_tokens: 1000,
      },
    },
    {
      id: "msg_3",
      at: new Date(t0 + 800_000).toISOString(),
      host: "claude",
      sessionKey: "c1",
      model: "claude-sonnet-5-5",
      afterCompaction: true,
      cacheMissReason: "messages_changed",
      fileReads: [{ path: "src/a.ts", bounded: false }],
      usage: {
        input_tokens: 50_000,
        cache_creation_input_tokens: 40_000,
        cache_read_input_tokens: 4_000,
        output_tokens: 500,
      },
    },
  ];
  const claudeFx = cacheForensics(claudeEntries, t0 - 1000);
  assert.equal(claudeFx.drops.modelSwitchDrops, 1);
  assert.equal(claudeFx.drops.compactions, 1);
  assert.equal(claudeFx.drops.warmDrops, 0);
  assert.equal(claudeFx.missReasons.previous_message_not_found, 1);
  assert.equal(claudeFx.cacheMissedInputTokens, 90_000);
  assert.equal(claudeFx.ttlEconomics.main.rescued1hReads, 0, "used1h must reset across model switch");
  assert.equal(claudeFx.readWaste.rereadWaste, 2);
  assert.equal(claudeFx.readWaste.postCompactRereads, 1);

  const cost = compareCacheCost(claudeEntries, t0 - 1000);
  assert.ok(cost.effectiveInputMultiplier >= 0.6);
  const tf = transcriptForensics(claudeEntries, t0 - 1000);
  assert.equal(Object.keys(tf.dimensions).length, 7);
  assert.equal(tf.dimensions.cacheStability.effectiveInputMultiplier, cost.effectiveInputMultiplier);
  assert.equal(tf.dimensions.compactionChurn.rereadWaste, 2);
  assert.equal(tf.dimensions.compactionChurn.postCompactRereads, 1);

  const root = tempDir("tedy-v063-diag-");
  const claudeRoot = join(root, "projects", "p1");
  mkdirSync(claudeRoot, { recursive: true });
  writeFileSync(
    join(claudeRoot, "s1.jsonl"),
    `${JSON.stringify({
      type: "assistant",
      timestamp: new Date(t0).toISOString(),
      cwd: root,
      message: {
        id: "msg_diag_1",
        model: "claude-opus-5-5",
        diagnostics: { cache_miss_reason: { type: "messages_changed", cache_missed_input_tokens: 42_000 } },
        usage: { input_tokens: 1000, cache_creation_input_tokens: 42_000, cache_read_input_tokens: 10_000, output_tokens: 200 },
        content: [],
      },
    })}\n`,
  );
  const agyBrain = join(root, "agy-brain", "conv-oop", ".system_generated", "logs");
  mkdirSync(agyBrain, { recursive: true });
  writeFileSync(
    join(agyBrain, "transcript.jsonl"),
    [
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        step_index: 10,
        model: "gemini-4-neon-xhigh",
        input_tokens: 5_000,
        cache_read_tokens: 80_000,
        output_tokens: 400,
        created_at: new Date(t0 + 1000).toISOString(),
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/repo/src/x.ts"), StartLine: "null" } }],
      }),
      JSON.stringify({ type: "CHECKPOINT", step_index: 12, created_at: new Date(t0 + 2000).toISOString() }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        step_index: 11,
        model: "gemini-4-neon-xhigh",
        input_tokens: 5_000,
        cache_read_tokens: 85_000,
        output_tokens: 400,
        created_at: new Date(t0 + 3000).toISOString(),
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/repo/src/x.ts"), StartLine: "null" } }],
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        step_index: 13,
        model: "gemini-4-neon-xhigh",
        input_tokens: 30_000,
        cache_read_tokens: 5_000,
        output_tokens: 400,
        created_at: new Date(t0 + 4000).toISOString(),
      }),
    ].join("\n") + "\n",
  );
  const parsed = await transcriptEntries(t0 - 1000, join(root, "projects"), [join(root, "agy-brain")]);
  const cItem = parsed.items.find((i) => i.id === "msg_diag_1");
  assert.equal(cItem?.cacheMissReason, "messages_changed");
  assert.equal(cItem?.cacheMissedInputTokens, 42_000);
  const agyStep11 = parsed.items.find((i) => i.stepIndex === 11);
  const agyStep13 = parsed.items.find((i) => i.stepIndex === 13);
  assert.equal(agyStep11?.afterCompaction, undefined, "step 11 precedes CHECKPOINT step 12");
  assert.equal(agyStep13?.afterCompaction, true, "step 13 follows CHECKPOINT step 12");
  assert.deepEqual(agyStep11?.fileReads, [{ path: "/repo/src/x.ts", bounded: false }]);

  const agyTx = join(root, "switch-transcript.jsonl");
  const nowIso = new Date().toISOString();
  writeFileSync(
    agyTx,
    [
      JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, status: "DONE", model: "gemini-4-neon-xhigh", input_tokens: 5_000, cache_read_tokens: 80_000, created_at: nowIso }),
    ].join("\n") + "\n",
  );
  const prevT3 = Object.fromEntries(T3_ENV_KEYS.map((k) => [k, process.env[k]]));
  try {
    for (const k of T3_ENV_KEYS) delete process.env[k];
    const convId = `conv-switch-${Date.now()}`;
    const incomingWarn = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: convId,
        rootConversationId: convId,
        transcriptPath: agyTx,
        model: "gemini-4-neon-medium",
        lastUserInput: "continue",
      }),
      "PreInvocation",
    );
    assert.equal(incomingWarn.injectSteps?.length, 1);
    assert.equal(incomingWarn.injectSteps[0].systemMessage.systemMessage, "");
    assert.match(incomingWarn.injectSteps[0].systemMessage.metadata.user_markdown, /thinking_level switch/);

    writeFileSync(
      agyTx,
      [
        JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 1, status: "DONE", model: "gemini-4-neon-xhigh", input_tokens: 5_000, cache_read_tokens: 80_000, created_at: nowIso }),
        JSON.stringify({ type: "PLANNER_RESPONSE", step_index: 4, status: "DONE", model: "gemini-4-neon-medium", input_tokens: 90_000, cache_read_tokens: 0, created_at: nowIso }),
      ].join("\n") + "\n",
    );
    const afterFlush = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: convId,
        rootConversationId: convId,
        transcriptPath: agyTx,
        lastUserInput: "continue",
      }),
      "PreInvocation",
    );
    assert.deepEqual(afterFlush, {}, "incoming switch + post-flush turn must deduplicate via prev step");

    process.env.T3CODE_THREAD_ID = "thr-acp-1";
    const convIdT3 = `conv-switch-t3-${Date.now()}`;
    const t3Skip = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: convIdT3,
        rootConversationId: convIdT3,
        transcriptPath: agyTx,
        lastUserInput: "continue",
      }),
      "PreInvocation",
    );
    assert.deepEqual(t3Skip, {}, "T3 ACP skips unverified metadata.user_markdown injection");
  } finally {
    for (const k of T3_ENV_KEYS) {
      if (prevT3[k] === undefined) delete process.env[k];
      else process.env[k] = prevT3[k];
    }
  }
});

test("Batch 2 & 3: completed external-write carryover (Claude + parallel/canceled AGY + dry-run/search exclusions), recency language anchor, memoryHygieneWarnings (GEMINI.md @[label](path)), T3 enabled check, manifest minVersion, settled ADRs 0050/0051, and skillStocktake", () => {
  const entries = [
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [
          { type: "tool_use", id: "w1", name: "Bash", input: { command: "git push -u origin feat/v063" } },
          { type: "tool_use", id: "w2", name: "Bash", input: { command: "gh pr merge 32 --squash" } },
          { type: "tool_use", id: "w3", name: "Bash", input: { command: "git push origin main" } },
          { type: "tool_use", id: "w4", name: "Bash", input: { command: "rg -n 'git push' plugin/ && git push -n origin feat && node plugin/scripts/release.mjs --check v0.63.0" } },
          { type: "tool_use", id: "w5", name: "Bash", input: { command: "node plugin/scripts/publish-batch.mjs batch.json --shows" } },
        ],
      },
    },
    {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "w1", is_error: false, content: "To github.com:o/r.git\n * [new branch] feat/v063" },
          { type: "tool_result", tool_use_id: "w2", is_error: false, content: "Merged pull request #32" },
          { type: "tool_result", tool_use_id: "w3", is_error: true, content: "! [rejected] main -> main" },
          { type: "tool_result", tool_use_id: "w4", is_error: false, content: "dry run ok" },
          { type: "tool_result", tool_use_id: "w5", is_error: false, content: "published 1/1" },
        ],
      },
    },
    {
      type: "PLANNER_RESPONSE",
      tool_calls: [
        { name: "read_file", args: { Path: "/repo/a.ts" } },
        { name: "run_command", args: { CommandLine: "git push origin bad-branch" } },
        { name: "run_command", args: { CommandLine: "node plugin/scripts/release.mjs v0.63.0" } },
      ],
    },
    { source: "TOOL", type: "VIEW_FILE", status: "DONE", output: "file contents" },
    { source: "TOOL", type: "RUN_COMMAND", status: "CANCELED", output: "tedy gate: refused" },
    { source: "TOOL", type: "RUN_COMMAND", status: "DONE", output: "release: v0.63.0 is live" },
  ];
  const carry = buildCompactionCarryover(entries);
  assert.match(carry, /Completed external writes this session \(do not repeat\):/);
  assert.match(carry, /git push -u origin feat\/v063/);
  assert.match(carry, /gh pr merge 32 --squash/);
  assert.match(carry, /publish-batch\.mjs batch\.json --shows/);
  assert.match(carry, /release\.mjs v0\.63\.0/);
  assert.doesNotMatch(carry, /git push origin main/);
  assert.doesNotMatch(carry, /bad-branch/);
  assert.doesNotMatch(carry, /--check/);
  assert.doesNotMatch(carry, /git push -n/);

  const preCompact = buildPreCompactInstructions(entries, { chatLang: "vi" });
  const preLines = preCompact.trim().split("\n");
  assert.match(preLines.at(-1), /User reply language: vi/);

  const memHome = tempDir("tedy-v063-memhome-");
  const memDir = join(memHome, ".claude", "projects", "p1", "memory");
  const gemDir = join(memHome, ".gemini");
  mkdirSync(memDir, { recursive: true });
  mkdirSync(gemDir, { recursive: true });
  writeFileSync(join(memHome, "shared-note.md"), "# Home note\n");
  writeFileSync(join(gemDir, "shared-core.agy.md"), "# Core\n");
  writeFileSync(
    join(memDir, "MEMORY.md"),
    "# Index\n- [Keep](keep.md)\n- [Home](~/shared-note.md)\n- [Missing](missing.md)\n- Inline `[ignored](inline.md)` and prose [label](not-a-file)\n```\n- [Ignored](fence.md)\n```\n",
  );
  writeFileSync(join(memDir, "keep.md"), "# Keep\n");
  writeFileSync(join(memDir, "orphan.md"), "# Orphan\n");
  writeFileSync(join(memHome, ".claude", "CLAUDE.md"), "@./does-not-exist.md\n```\n@./in-fence.md\n```\n");
  writeFileSync(
    join(gemDir, "GEMINI.md"),
    "@[shared-core](~/.gemini/shared-core.agy.md)\n@[broken-rule](~/.gemini/missing-rules.agy.md)\n",
  );
  const memWarns = memoryHygieneWarnings({ HOME: memHome });
  assert.ok(memWarns.some((w) => w.includes("dangling link") && w.includes("missing.md") && !w.includes("fence.md") && !w.includes("inline.md") && !w.includes("not-a-file") && !w.includes("shared-note.md")));
  assert.ok(memWarns.some((w) => w.includes("orphan memory file") && w.includes("orphan.md")));
  assert.ok(memWarns.some((w) => w.includes("CLAUDE.md") && w.includes("broken @import") && w.includes("./does-not-exist.md") && !w.includes("in-fence.md")));
  assert.ok(memWarns.some((w) => w.includes("GEMINI.md") && w.includes("missing-rules.agy.md") && !w.includes("shared-core.agy.md")));

  const manifest = JSON.parse(readFileSync(join(REPO, "kit.manifest.json"), "utf8"));
  assert.equal(manifest.hosts.claude.minVersion, "2.1.323");

  const kills = evaluateKillCriteria(REPO, { today: "2026-12-10" });
  const adr50 = kills.datedReviews.find((r) => r.adr === "0050");
  const adr51 = kills.datedReviews.find((r) => r.adr === "0051");
  const adr90 = kills.standing.find((r) => r.adr === "0090");
  assert.equal(adr50?.reviewedOn, "2026-12-10");
  assert.equal(adr50?.due, false);
  assert.equal(adr51?.reviewedOn, "2026-12-10");
  assert.equal(adr51?.due, false);
  assert.ok(adr90);

  const stDir = tempDir("tedy-v063-stock-");
  writeFileSync(
    join(stDir, "gate-log.jsonl"),
    [
      JSON.stringify({ at: "2026-12-10T01:00:00Z", hook: "tester-gate", decision: "allow" }),
      JSON.stringify({ at: "2026-12-10T01:01:00Z", hook: "reviewer-gate", decision: "allow" }),
    ].join("\n") + "\n",
  );
  const stock = skillStocktake(REPO, { state: stDir, today: "2026-12-10" });
  assert.ok(stock.active7d.includes("tester"), "tester-gate rows must count toward tester activity");
  assert.equal(stock.agents["test-runner"].hits7d, 1);
  assert.equal(stock.agents.reviewer.hits7d, 1);

  const t3Root = tempDir("tedy-v063-t3-");
  const gemini = join(t3Root, "gemini");
  const prov = join(t3Root, "t3-providers", "prov-a");
  mkdirSync(join(gemini, "config", "plugins", "tedy"), { recursive: true });
  writeFileSync(join(gemini, "GEMINI.md"), "# gemini\n");
  mkdirSync(join(prov, "config", "plugins"), { recursive: true });
  symlinkSync(join(gemini, "config", "plugins", "tedy"), join(prov, "config", "plugins", "tedy"));
  symlinkSync(join(gemini, "GEMINI.md"), join(prov, "GEMINI.md"));
  writeFileSync(join(prov, "config", "config.json"), JSON.stringify({ plugins: { tedy: { enabled: false } } }));
  const docOut = (() => {
    try {
      return execFileSync(process.execPath, [join(REPO, "plugin/scripts/profile.mjs"), "doctor"], {
        encoding: "utf8",
        env: {
          ...process.env,
          TEDY_GEMINI_DIR: gemini,
          TEDY_T3_PROVIDERS_DIR: join(t3Root, "t3-providers"),
          TEDY_PROFILE_DIR: join(t3Root, "profile"),
          TEDY_STATE_DIR: join(t3Root, "state"),
          TEDY_CLAUDE_MD: join(t3Root, "none-claude.md"),
          TEDY_CLAUDE_VERSION: "2.1.341",
          TEDY_AGY_VERSION: "1.5.27",
          TEDY_KNOWN_MARKETPLACES: join(t3Root, "none-mk.json"),
          TEDY_CLAUDE_SETTINGS: join(t3Root, "none-settings.json"),
        },
      });
    } catch (err) {
      return `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
  })();
  assert.match(docOut, /fail agy-t3-links:.*disabled in provider config\.json: prov-a/);
});
