import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AGY_SETTINGS_REASON, codexSettingsDirs, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { activeCodexDirs, buildCodexPlugin, discoverCodexDirs, mergeCodexUserHooks, rewriteMarkdownBodyForCodex, syncCodex } from "../lib/codex-build.mjs";
import { dispatchCodexHook, formatCodexPreToolOutput, normalizeCodexPreToolInputs, normalizeCodexToolName, parseApplyPatchEntries } from "../lib/codex-hook.mjs";
import { collectEffectiveConfig, effectiveMapLanguage, formatEffectiveConfigText } from "../lib/config-explain.mjs";
import * as evalRubric from "../lib/eval-rubric-harness.mjs";
import { uninstallHostTargets } from "../lib/host-sync.mjs";
import { labels } from "../lib/labels.mjs";
import { loadConfig } from "../lib/profile-config.mjs";
import { codeChanges } from "../lib/profile-guard-code.mjs";
import { setConfig } from "../lib/profile-settings.mjs";
import { validatePoolsConfig } from "../lib/runtime-broker.mjs";
import { languageReminder } from "../lib/session-hooks.mjs";
import { runVerifiedTask } from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = new URL("../..", import.meta.url).pathname;
const PLUGIN_SRC = join(REPO, "plugin");
const TEDY_CLI = join(PLUGIN_SRC, "scripts", "tedy.mjs");
const PROFILE_CLI = join(PLUGIN_SRC, "scripts", "profile.mjs");

test("Codex builder compiles plugin bundle, preserves user hooks, refuses corrupt hooks.json, and cleanly uninstalls", () => {
  const root = tempDir("tedy-codex-sync-");
  const codexHome = join(root, "codex");
  const geminiHome = join(root, "gemini");
  const state = join(root, "state");
  const profile = join(root, "profile");
  mkdirSync(codexHome, { recursive: true });
  mkdirSync(geminiHome, { recursive: true });
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "rules.md"), "1. Use /tedy:dev and /tedy:review-pr with AskUserQuestion.\n", "utf8");
  writeFileSync(join(codexHome, "AGENTS.md"), "# User Existing Notes\nKeep me intact.\n", "utf8");
  writeFileSync(
    join(codexHome, "hooks.json"),
    JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo user-custom-hook" }] }],
      },
    }),
    "utf8",
  );

  const built = buildCodexPlugin(join(root, "standalone-plugin"), { sourceDir: PLUGIN_SRC });
  assert.equal(built.roles.length, 9);
  const manifest = JSON.parse(readFileSync(join(built.pluginDir, ".codex-plugin", "plugin.json"), "utf8"));
  assert.equal(manifest.name, "tedy");
  assert.equal(manifest.skills, "./skills/");
  assert.equal("hooks" in manifest, false);
  assert.equal(existsSync(join(built.pluginDir, "hooks", "hooks.json")), false);

  const synced1 = syncCodex({ sourceDir: PLUGIN_SRC, codex: codexHome, profile, env: { HOME: root } });
  const synced2 = syncCodex({ sourceDir: PLUGIN_SRC, codex: codexHome, profile, env: { HOME: root } });
  assert.equal(synced1.skillsLinked.length, 9);
  assert.equal(synced2.skillsLinked.length, 9);
  assert.equal(lstatSync(join(codexHome, "skills", "tedy-dev")).isSymbolicLink(), true);

  const bundleCli = join(synced2.pluginDir, "scripts", "tedy.mjs");
  const bundleVer = spawnSync(process.execPath, [bundleCli, "version"], { encoding: "utf8" });
  assert.equal(bundleVer.status, 0, bundleVer.stderr);
  assert.match(bundleVer.stdout, /tedy-kit v/);

  const agentsText = readFileSync(synced2.agentsMd, "utf8");
  assert.ok(agentsText.includes("# User Existing Notes"));
  assert.ok(agentsText.includes("Keep me intact."));
  assert.equal(agentsText.split("<!-- tedy-kit:begin -->").length, 2);

  const mergedHooks = JSON.parse(readFileSync(synced2.hooksFile, "utf8"));
  assert.equal(mergedHooks.hooks.PreToolUse.length, 2);
  assert.ok(mergedHooks.hooks.PreToolUse.some((g) => g.hooks[0].command === "echo user-custom-hook"));
  assert.ok(mergedHooks.hooks.PreToolUse.some((g) => g.hooks[0].command.includes("codex-hook PreToolUse")));
  assert.ok(mergedHooks.hooks.PreToolUse.some((g) => String(g.matcher).includes("exec_command") && String(g.matcher).includes("apply_patch")));
  assert.equal(mergedHooks.hooks.PreToolUse.find((g) => g.hooks[0].command.includes("codex-hook PreToolUse")).hooks[0].onFailure, "block");
  assert.ok(Array.isArray(mergedHooks.hooks.PostToolUse));
  assert.equal(mergeCodexUserHooks(mergedHooks, synced2.pluginDir).hooks.PreToolUse.length, 2);

  const rewritten = rewriteMarkdownBodyForCodex("Run /tedy:dev with AskUserQuestion and ${CLAUDE_PLUGIN_ROOT}/scripts/tedy.mjs", "/x/tedy");
  assert.equal(rewritten, "Run $tedy-dev with request_user_input and /x/tedy/scripts/tedy.mjs");

  const uninst = uninstallHostTargets({ gemini: geminiHome, codex: codexHome, state, dryRun: false });
  assert.ok(uninst.removed.includes(join(codexHome, "plugins", "tedy")));
  assert.equal(existsSync(join(codexHome, "plugins", "tedy")), false);
  assert.equal(existsSync(join(codexHome, "skills", "tedy-dev")), false);
  assert.equal(readFileSync(join(codexHome, "AGENTS.md"), "utf8").trim(), "# User Existing Notes\nKeep me intact.");
  const afterHooks = JSON.parse(readFileSync(join(codexHome, "hooks.json"), "utf8"));
  assert.equal(afterHooks.hooks.PreToolUse.length, 1);
  assert.equal(afterHooks.hooks.PreToolUse[0].hooks[0].command, "echo user-custom-hook");

  writeFileSync(join(codexHome, "hooks.json"), "{ invalid json", "utf8");
  assert.throws(() => syncCodex({ sourceDir: PLUGIN_SRC, codex: codexHome, profile, env: { HOME: root } }), /refusing to overwrite invalid Codex hooks file/);
});

test("Codex hook dispatcher fails closed on bad inputs, handles argv/workdir/command patches, protects ~/.codex, and never emits forbidden fields", async () => {
  assert.equal(normalizeCodexToolName("exec_command"), "Bash");
  assert.equal(normalizeCodexToolName("apply_patch"), "Edit");
  assert.equal(normalizeCodexToolName("spawn_agent"), "Agent");

  const patch = [
    "*** Begin Patch",
    "*** Update File: src/app.ts",
    "+const x = 1; // forbidden comment",
    "+++i; // plus-plus comment",
    "*** End Patch",
  ].join("\n");
  const entries = parseApplyPatchEntries(patch, "/tmp/ws");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].file_path, "/tmp/ws/src/app.ts");
  assert.ok(entries[0].added.includes("++i; // plus-plus comment"));

  const argvNorm = normalizeCodexPreToolInputs({
    tool_name: "shell",
    tool_input: { command: ["bash", "-lc", "git push --force"], workdir: "sub" },
    cwd: "/tmp/ws",
  });
  assert.equal(argvNorm[0].cwd, "/tmp/ws/sub");
  assert.equal(argvNorm[0].tool_input.command, "bash -lc 'git push --force'");

  const mcpNorm = normalizeCodexPreToolInputs({
    tool_name: "mcp__github__create_comment",
    tool_input: { input: "hello" },
    cwd: "/tmp/ws",
  });
  assert.equal(mcpNorm.length, 1);
  assert.equal(mcpNorm[0].tool_name, "mcp__github__create_comment");

  const askOut = formatCodexPreToolOutput({ kind: "ask", reason: "Use AskUserQuestion [AP-12345678]" });
  assert.equal(askOut.hookSpecificOutput.permissionDecision, "deny");
  assert.match(askOut.hookSpecificOutput.permissionDecisionReason, /request_user_input/);
  assert.equal("continue" in askOut, false);
  assert.equal("stopReason" in askOut, false);
  assert.equal("suppressOutput" in askOut, false);

  const profile = tempDir("tedy-codex-hook-prof-");
  const state = tempDir("tedy-codex-hook-state-");
  const codexHome = tempDir("tedy-codex-guard-");
  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { noComments: true }, language: { chat: "vi" }, voice: { userAddress: "anh", agentSelf: "em" } }));
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  const prevState = process.env.TEDY_STATE_DIR;
  process.env.TEDY_PROFILE_DIR = profile;
  process.env.TEDY_STATE_DIR = state;
  try {
    const startOut = await dispatchCodexHook("SessionStart", { cwd: profile, session_id: "cx-1" }, { env: process.env });
    assert.ok(startOut?.hookSpecificOutput?.hookEventName === "SessionStart");
    assert.match(startOut.hookSpecificOutput.additionalContext, /Chat language: vi/);
    assert.match(startOut.hookSpecificOutput.additionalContext, /Address the user as "anh"/);

    const compactOut = await dispatchCodexHook("PreCompact", { cwd: profile, session_id: "cx-1" }, { env: process.env });
    assert.match(compactOut?.systemMessage ?? "", /Chat language: vi/);
    assert.equal("hookSpecificOutput" in compactOut, false);

    const blockedPatch = await dispatchCodexHook(
      "PreToolUse",
      { tool_name: "apply_patch", tool_input: { command: patch }, cwd: profile, session_id: "cx-1" },
      { env: process.env },
    );
    assert.equal(blockedPatch?.hookSpecificOutput?.permissionDecision, "deny");
    assert.equal("continue" in blockedPatch, false);

    const unparseablePatch = await dispatchCodexHook(
      "PreToolUse",
      { tool_name: "apply_patch", tool_input: { command: "not a valid patch" }, cwd: profile, session_id: "cx-1" },
      { env: process.env },
    );
    assert.equal(unparseablePatch?.hookSpecificOutput?.permissionDecision, "deny");

    const missingTool = await dispatchCodexHook("PreToolUse", { cwd: profile, session_id: "cx-1" }, { env: process.env });
    assert.equal(missingTool?.hookSpecificOutput?.permissionDecision, "deny");

    const emptyStdin = spawnSync(process.execPath, [TEDY_CLI, "codex-hook", "PreToolUse"], {
      input: "",
      encoding: "utf8",
      env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state },
    });
    assert.equal(JSON.parse(emptyStdin.stdout).hookSpecificOutput.permissionDecision, "deny");

    assert.equal(
      profileGuardEvaluate(
        { tool_name: "Write", cwd: profile, tool_input: { file_path: join(codexHome, "hooks.json"), content: "{}" } },
        { profile, state, codex: codexHome },
      ),
      AGY_SETTINGS_REASON,
    );
    assert.equal(
      profileGuardEvaluate(
        { tool_name: "Bash", cwd: profile, tool_input: { command: `rm -rf ${join(codexHome, "plugins", "tedy")}` } },
        { profile, state, codex: codexHome },
      ),
      AGY_SETTINGS_REASON,
    );
  } finally {
    if (prevProfile === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProfile;
    if (prevState === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevState;
  }
});

test("Voice config validation, fail-safe languageReminder, effective config explain, ghost overrides, pools schema, and manifest minVersion", () => {
  const root = tempDir("tedy-cfg-explain-");
  const profile = join(root, "profile");
  const projDir = join(root, "app");
  const codexHome = join(root, "codex");
  const geminiHome = join(root, "gemini");
  mkdirSync(join(profile, "projects"), { recursive: true });
  mkdirSync(join(profile, "style"), { recursive: true });
  mkdirSync(projDir, { recursive: true });
  mkdirSync(codexHome, { recursive: true });
  mkdirSync(geminiHome, { recursive: true });

  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { noComments: true, approvals: "standard" }, language: { chat: "vi" } }));
  setConfig(profile, "voice.userAddress", "bạn");
  setConfig(profile, "voice.agentSelf", "mình");
  const cfg = loadConfig(profile);
  assert.equal(cfg.voice.userAddress, "bạn");
  assert.equal(cfg.voice.agentSelf, "mình");
  assert.throws(() => setConfig(profile, "voice.userAddress", 'bad"{count}'), /without quotes or control characters/);

  const prevProf = process.env.TEDY_PROFILE_DIR;
  process.env.TEDY_PROFILE_DIR = profile;
  try {
    assert.equal(labels("vi")["batch.summary"], "Đăng {count} mục dưới tên bạn: {items}");
    assert.match(languageReminder("vi", "claude"), /Address the user as "bạn" and refer to yourself as "mình"/);

    const corruptProfile = tempDir("tedy-corrupt-prof-");
    writeFileSync(join(corruptProfile, "config.json"), "{ broken", "utf8");
    process.env.TEDY_PROFILE_DIR = corruptProfile;
    assert.equal(languageReminder(undefined, "codex"), "");
  } finally {
    if (prevProf === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProf;
  }

  writeFileSync(join(profile, "style", "pr-comment.md"), "# custom pr style\n");
  writeFileSync(join(profile, "writing-craft.md"), "# unwired ghost override\n");
  writeFileSync(
    join(profile, "projects", "demo.json"),
    JSON.stringify({ name: "demo", paths: [projDir], repos: [{ path: projDir, role: "app" }], language: { pr_review: "en" } }),
  );
  writeFileSync(
    join(profile, "runtime-pools.json"),
    JSON.stringify({ dynamicRange: [50000, 40000], defaultTtlMinutes: 999, pools: { p: { slots: [{ id: "", port: 80 }, []] } } }),
  );

  const poolFindings = validatePoolsConfig(JSON.parse(readFileSync(join(profile, "runtime-pools.json"), "utf8")));
  assert.ok(poolFindings.some((f) => f.path.endsWith(".id")));
  assert.ok(poolFindings.some((f) => f.detail === "must be an object"));
  assert.deepEqual(effectiveMapLanguage({ language: { pr_review: "en" } }, "doc_figma", "vi"), { value: "vi", source: "config.language.chat" });
  assert.deepEqual(effectiveMapLanguage({ language: { pr_review: "en" } }, "doc_figma", "ja"), { value: "en", source: "default" });

  const env = { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CODEX_DIR: codexHome, TEDY_GEMINI_DIR: geminiHome, TEDY_CLAUDE_VERSION: "2.1.320", TEDY_CODEX_VERSION: "0.178.0" };
  const report = collectEffectiveConfig({ cwd: projDir, env });
  assert.deepEqual(report.overrides.wired, ["style/pr-comment.md"]);
  assert.deepEqual(report.overrides.unwired, ["writing-craft.md"]);
  assert.equal(report.project.languages.pr_review.value, "en");
  assert.equal(report.project.languages.doc_figma.value, "vi");
  assert.equal(report.project.languages.doc_figma.source, "config.language.chat");
  assert.match(formatEffectiveConfigText(report), /Unwired \(ghost\) overrides: writing-craft\.md/);

  const cliExplain = spawnSync(process.execPath, [TEDY_CLI, "config", "explain", projDir, "--json"], { encoding: "utf8", env });
  assert.equal(cliExplain.status, 0, cliExplain.stderr);
  assert.equal(JSON.parse(cliExplain.stdout).project.name, "demo");

  const doc = spawnSync(process.execPath, [PROFILE_CLI, "doctor"], { encoding: "utf8", env });
  assert.match(doc.stdout, /fail claude-version: 2\.1\.320, below 2\.1\.332/);
  assert.match(doc.stdout, /ok codex-version: 0\.178\.0/);
  assert.match(doc.stdout, /warn override writing-craft\.md: unwired/);
  assert.match(doc.stdout, /fail runtime-pools dynamicRange:/);
});

test("Eval pruning enforces ADR 0081/0083 kill criterion, verified-eval fails non-zero agy runs, response-eval stages OAuth creds, and profile-guard allows read-only JS .replace()", () => {
  assert.deepEqual(
    Object.keys(evalRubric).sort(),
    [
      "estimateAaNoiseFloor",
      "gradeSilencePairSet",
      "gradeTrapFirstRubric",
      "materializeReadOnlyGraderSnapshot",
      "removeReadOnlySnapshot",
      "validateFourStageWitness",
      "validateJudgePayload",
      "verifyReadOnlyGraderSnapshot",
    ],
  );

  const agyFailRoot = tempDir("tedy-agy-nonzero-");
  const res = runVerifiedTask("ledger-basis-points-rounding", "no-plugin", {
    host: "agy",
    evalRoot: agyFailRoot,
    spawn: () => ({ status: 1, ok: false, stdout: "", stderr: "boom" }),
  });
  assert.equal(res.execution.ok, false);
  assert.equal(res.execution.reason, "process-error");
  assert.equal(res.grade.pass, false);

  const jsReadOnly = 'const s = fs.readFileSync("/tmp/gate-log.jsonl", "utf8"); const m = s.replace(/#infra\\.json/g, ""); console.log(m);';
  assert.equal(codeChanges(jsReadOnly, (t) => t.includes("infra.json"), "node"), false);
  const jsWrite = 'fs.writeFileSync("/tmp/profile/infra.json", "{}");';
  assert.equal(codeChanges(jsWrite, (t) => t.includes("infra.json"), "node"), true);
  const pyPathReplace = 'from pathlib import Path\nPath("/tmp/a").replace("/tmp/profile/infra.json")';
  assert.equal(codeChanges(pyPathReplace, (t) => t.includes("infra.json"), "python3"), true);

  const responseSrc = readFileSync(join(PLUGIN_SRC, "skills", "dev", "evals", "harness", "response-eval.mjs"), "utf8");
  assert.ok(responseSrc.includes("--setting-sources"));
  assert.ok(responseSrc.includes("CLAUDE_CONFIG_DIR"));
  assert.ok(responseSrc.includes(".credentials.json"));
  assert.ok(existsSync(join(PLUGIN_SRC, "lib", "codex-build.mjs")));
});

test("Codex multi-home discovery picks up T3 Code providers.*.config.homePath across sync, verify, doctor, explain, uninstall, and profile-guard", () => {
  const root = tempDir("tedy-codex-t3-multi-");
  const home = join(root, "home");
  const defaultCodex = join(home, ".codex");
  const proxyCodex = join(home, ".codex-cliproxy");
  const geminiHome = join(home, ".gemini");
  const t3Settings = join(home, ".t3", "userdata", "settings.json");
  const profile = join(root, "profile");
  const state = join(root, "state");
  mkdirSync(defaultCodex, { recursive: true });
  mkdirSync(proxyCodex, { recursive: true });
  mkdirSync(geminiHome, { recursive: true });
  mkdirSync(join(home, ".t3", "userdata"), { recursive: true });
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "rules.md"), "1. Follow /tedy:dev.\n", "utf8");
  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { noComments: true }, language: { chat: "vi" } }), "utf8");
  writeFileSync(
    t3Settings,
    JSON.stringify({
      providerInstances: {
        codex: { driver: "codex", enabled: true, config: { homePath: proxyCodex } },
        antigravity: { driver: "antigravity", enabled: true, config: { homePath: "/ignored" } },
      },
    }),
    "utf8",
  );

  const env = {
    ...process.env,
    HOME: home,
    TEDY_PROFILE_DIR: profile,
    TEDY_STATE_DIR: state,
    TEDY_GEMINI_DIR: geminiHome,
    TEDY_T3_PROVIDERS_DIR: join(home, ".t3", "userdata", "providers", "antigravity"),
    TEDY_T3_SETTINGS: t3Settings,
    TEDY_CODEX_VERSION: "0.179.0",
    TEDY_CLAUDE_VERSION: "2.1.352",
  };
  delete env.TEDY_CODEX_DIR;
  delete env.CODEX_HOME;

  assert.deepEqual(discoverCodexDirs(env), [defaultCodex, proxyCodex]);
  assert.deepEqual(activeCodexDirs(env), [defaultCodex, proxyCodex]);
  assert.deepEqual(codexSettingsDirs(env), [defaultCodex, proxyCodex]);

  const synced = spawnSync(process.execPath, [TEDY_CLI, "sync", "--json"], { encoding: "utf8", env });
  assert.equal(synced.status, 0, synced.stderr);
  assert.equal(existsSync(join(defaultCodex, "hooks.json")), true);
  assert.equal(existsSync(join(proxyCodex, "hooks.json")), true);
  assert.equal(existsSync(join(proxyCodex, "plugins", "tedy", ".codex-plugin", "plugin.json")), true);
  assert.equal(lstatSync(join(proxyCodex, "skills", "tedy-dev")).isSymbolicLink(), true);

  const checkOk = spawnSync(process.execPath, [TEDY_CLI, "sync", "--check", "--json"], { encoding: "utf8", env });
  assert.equal(checkOk.status, 0, checkOk.stdout + checkOk.stderr);
  assert.equal(JSON.parse(checkOk.stdout).ok, true);

  const report = collectEffectiveConfig({ cwd: root, env });
  assert.equal(report.hosts.codex.homes.length, 2);
  assert.equal(report.hosts.codex.homes[1].dir, proxyCodex);
  assert.equal(report.hosts.codex.homes[1].hooksPresent, true);
  assert.match(formatEffectiveConfigText(report), /\.codex-cliproxy:/);

  const doc = spawnSync(process.execPath, [PROFILE_CLI, "doctor"], { encoding: "utf8", env });
  assert.match(doc.stdout, /ok codex-plugin\(\.codex-cliproxy\):/);
  assert.match(doc.stdout, /ok codex-hooks\(\.codex-cliproxy\):/);

  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Write", cwd: root, tool_input: { file_path: join(proxyCodex, "hooks.json"), content: "{}" } },
      { profile, state, gemini: geminiHome, codex: codexSettingsDirs(env) },
    ),
    AGY_SETTINGS_REASON,
  );

  const uninst = uninstallHostTargets({ gemini: geminiHome, codex: activeCodexDirs(env), state, dryRun: false });
  assert.equal(existsSync(join(defaultCodex, "plugins", "tedy")), false);
  assert.equal(existsSync(join(proxyCodex, "plugins", "tedy")), false);
  assert.equal(existsSync(join(proxyCodex, "skills", "tedy-dev")), false);
  assert.ok(uninst.removed.includes(join(proxyCodex, "hooks.json")));
});
