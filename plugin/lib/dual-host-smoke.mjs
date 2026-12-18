import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildAntigravityPlugin } from "./antigravity-build.mjs";
import { syncCodex } from "./codex-build.mjs";
import { startAnthropicModelFixture, startStrictHttpStub } from "./anthropic-model-fixture.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { runDistributionAcceptance } from "./distribution-acceptance.mjs";
import { killProcessGroup, safeSpawnSync } from "./process-safety.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const DISPATCH = join(PLUGIN_ROOT, "scripts", "gate-dispatch.mjs");
const SESSION_HOOKS = join(PLUGIN_ROOT, "scripts", "session-hooks.mjs");
const POST_APPROVAL = join(PLUGIN_ROOT, "scripts", "review-run-approval.mjs");

function findBin(name, envKey, fallbacks = []) {
  if (process.env[envKey]) return process.env[envKey];
  for (const candidate of fallbacks) {
    if (existsSync(candidate)) return candidate;
  }
  const which = safeSpawnSync("which", [name], { encoding: "utf8" });
  return which.status === 0 ? which.stdout.trim() : null;
}

const SMOKE_SAFE_ENV_KEYS = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "TERM",
  "SHELL",
  "USER",
  "LOGNAME",
  "XDG_RUNTIME_DIR",
  "NO_COLOR",
  "CI",
];

export function buildIsolatedSmokeEnv(extra = {}, baseEnv = process.env) {
  const clean = {};
  for (const key of SMOKE_SAFE_ENV_KEYS) {
    if (baseEnv?.[key] !== undefined) clean[key] = baseEnv[key];
  }
  return { ...scrubGitEnv(clean), ...extra };
}

function git(cwd, ...args) {
  return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", cwd, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    env: buildIsolatedSmokeEnv({ GIT_AUTHOR_NAME: "s", GIT_AUTHOR_EMAIL: "s@e", GIT_COMMITTER_NAME: "s", GIT_COMMITTER_EMAIL: "s@e" }),
  }).trim();
}

function makeSmokeFixture() {
  const root = mkdtempSync(join(tmpdir(), "tedy-dual-smoke-"));
  const profile = join(root, "profile");
  const state = join(root, "state");
  const remote = join(root, "remote.git");
  const ws = join(root, "ws");
  const bundle = join(ws, ".agents", "plugins", "tedy");
  for (const dir of [profile, state, remote, ws]) mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(profile, "config.json"),
    JSON.stringify({ gates: { noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true }, language: { chat: "vi" } }, null, 2),
  );
  git(remote, "init", "--bare", "-q", "-b", "main");
  git(ws, "init", "-q", "-b", "main");
  writeFileSync(join(ws, ".gitignore"), ".agents/\n");
  writeFileSync(join(ws, "index.ts"), "export const v = 1;\n");
  git(ws, "add", ".gitignore", "index.ts");
  git(ws, "commit", "-q", "-m", "init");
  git(ws, "remote", "add", "origin", remote);
  git(ws, "push", "-q", "-u", "origin", "main");
  git(ws, "checkout", "-q", "-b", "feat/smoke");
  writeFileSync(join(ws, "index.ts"), "export const v = 2;\n");
  git(ws, "commit", "-q", "-am", "feat");
  buildAntigravityPlugin(bundle, { sourceDir: PLUGIN_ROOT });
  return { root, profile, state, remote, ws, bundle };
}

function invokeJsonHook(script, argv, payload, env, cwd) {
  const res = safeSpawnSync(process.execPath, [script, ...argv], {
    cwd,
    input: JSON.stringify(payload),
    encoding: "utf8",
    env,
  });
  const trimmed = res.stdout.trim();
  const out = trimmed.startsWith("{") ? JSON.parse(trimmed) : {};
  return { status: res.status, raw: res.stdout, out, stderr: res.stderr };
}

export function runContractCheck({ validateBins = true } = {}) {
  const fx = makeSmokeFixture();
  const env = buildIsolatedSmokeEnv({ TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: fx.state });
  const agyHook = join(fx.bundle, "scripts", "antigravity-hook.mjs");
  const checks = [];
  try {
    if (validateBins) {
      const claudeBin = findBin("claude", "TEDY_CLAUDE_BIN", [join(homedir(), ".local", "bin", "claude")]);
      if (claudeBin) {
        const cv = safeSpawnSync(claudeBin, ["plugin", "validate", PLUGIN_ROOT], { encoding: "utf8" });
        checks.push({ name: "claude-plugin-validate", ok: cv.status === 0, detail: cv.status === 0 ? "ok" : cv.stderr || cv.stdout });
      }
      const agyBin = findBin("agy", "TEDY_AGY_BIN", [join(homedir(), ".local", "bin", "agy")]);
      if (agyBin) {
        const av = safeSpawnSync(agyBin, ["plugin", "validate", "--strict", "--json", fx.bundle], { encoding: "utf8" });
        const parsed = av.status === 0 && av.stdout.trim() ? JSON.parse(av.stdout) : null;
        const ok = Boolean(av.status === 0 && Array.isArray(parsed?.findings) && parsed.findings.length === 0);
        checks.push({ name: "agy-plugin-validate", ok, detail: ok ? "0 findings" : av.stderr || av.stdout });
      }
    }

    const claudeDeny = invokeJsonHook(
      DISPATCH,
      [],
      { session_id: "cs1", cwd: fx.ws, tool_name: "Write", tool_input: { file_path: join(fx.ws, "bad.ts"), content: "// c\nexport const x = 1;\n" } },
      env,
      fx.ws,
    );
    const agyDeny = invokeJsonHook(
      agyHook,
      ["PreToolUse"],
      { hookEventName: "PreToolUse", conversationId: "as1", rootConversationId: "as1", cwd: fx.ws, toolCall: { id: "t1", name: "write_file", args: { Path: join(fx.ws, "bad.ts"), Content: "// c\nexport const x = 1;\n" } } },
      env,
      fx.ws,
    );
    checks.push({
      name: "no-comments-symmetry",
      ok: claudeDeny.out?.hookSpecificOutput?.permissionDecision === "deny" && agyDeny.out?.decision === "deny",
    });

    const claudePush = invokeJsonHook(DISPATCH, [], { session_id: "cs1", cwd: fx.ws, tool_name: "Bash", tool_input: { command: "git push -u origin feat/smoke" } }, env, fx.ws);
    const agyPush = invokeJsonHook(
      agyHook,
      ["PreToolUse"],
      { hookEventName: "PreToolUse", conversationId: "as1", rootConversationId: "as1", cwd: fx.ws, toolCall: { id: "t2", name: "run_command", args: { CommandLine: "git push -u origin feat/smoke" } } },
      env,
      fx.ws,
    );
    checks.push({
      name: "clean-push-auto-allow-symmetry",
      ok: Object.keys(claudePush.out).length === 0 && agyPush.out?.decision === "allow",
    });

    const claudeMainHold = invokeJsonHook(DISPATCH, [], { session_id: "cs1", cwd: fx.ws, tool_name: "Bash", tool_input: { command: "git push origin main" } }, env, fx.ws);
    const cReason = claudeMainHold.out?.hookSpecificOutput?.permissionDecisionReason ?? "";
    const cTok = /\[AP-([0-9a-f]{8})\]/.exec(cReason)?.[1];
    if (cTok) {
      invokeJsonHook(
        POST_APPROVAL,
        [],
        {
          session_id: "cs1",
          tool_name: "AskUserQuestion",
          tool_input: { questions: [{ question: `Push [AP-${cTok}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
          tool_response: { answers: { [`Push [AP-${cTok}]?`]: "Approve (Recommended)" } },
        },
        env,
        fx.ws,
      );
    }
    const claudeMainAllow = invokeJsonHook(DISPATCH, [], { session_id: "cs1", cwd: fx.ws, tool_name: "Bash", tool_input: { command: "git push origin main" } }, env, fx.ws);

    const agyMainHold = invokeJsonHook(
      agyHook,
      ["PreToolUse"],
      { hookEventName: "PreToolUse", conversationId: "as1", rootConversationId: "as1", cwd: fx.ws, toolCall: { id: "t3", name: "run_command", args: { CommandLine: "git push origin main" } } },
      env,
      fx.ws,
    );
    const aTok = /\[AP-([0-9a-f]{8})\]/.exec(agyMainHold.out?.reason ?? "")?.[1];
    if (aTok) {
      invokeJsonHook(
        agyHook,
        ["PostToolUse"],
        {
          hookEventName: "PostToolUse",
          conversationId: "as1",
          rootConversationId: "as1",
          cwd: fx.ws,
          toolCall: { id: "q1", name: "ask_question", args: { questions: [{ question: `Push [AP-${aTok}]?`, options: [`(Recommended) Approve [AP-${aTok}]`, "Hold"] }] } },
          result: `A1: (Recommended) Approve [AP-${aTok}]`,
          error: "",
        },
        env,
        fx.ws,
      );
    }
    const agyMainAllow = invokeJsonHook(
      agyHook,
      ["PreToolUse"],
      { hookEventName: "PreToolUse", conversationId: "as1", rootConversationId: "as1", cwd: fx.ws, toolCall: { id: "t4", name: "run_command", args: { CommandLine: "git push origin main" } } },
      env,
      fx.ws,
    );
    checks.push({
      name: "one-way-grant-unlock-symmetry",
      ok: Boolean(
        cTok &&
          aTok &&
          claudeMainAllow.out?.hookSpecificOutput?.permissionDecision === "allow" &&
          agyMainAllow.out?.decision === "auto_approve",
      ),
    });

    const cTx = join(fx.root, "claude-tx.jsonl");
    writeFileSync(cTx, `${JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Skill", input: { skill: "tedy:review-pr" } }] } })}\n`);
    const cCompact = invokeJsonHook(SESSION_HOOKS, ["role-reminder"], { source: "compact", session_id: "cs1", transcript_path: cTx }, env, fx.ws);
    const cCtx = cCompact.out?.hookSpecificOutput?.additionalContext ?? "";

    const aLogs = join(fx.root, "brain", "as1", ".system_generated", "logs");
    mkdirSync(aLogs, { recursive: true });
    const aTx = join(aLogs, "transcript.jsonl");
    writeFileSync(
      aTx,
      `${JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-04T10:00:00Z", tool_calls: [{ name: "read_file", args: { Path: join(fx.bundle, "skills", "tedy-review-pr", "SKILL.md") } }] })}\n`,
    );
    const aCompact = invokeJsonHook(
      agyHook,
      ["PreInvocation"],
      { hookEventName: "PreInvocation", conversationId: "as1", rootConversationId: "as1", transcriptPath: aTx, lastUserInput: "<CONTEXT_SUMMARY>\ncompacted\n</CONTEXT_SUMMARY>" },
      env,
      fx.ws,
    );
    const aCtx = aCompact.out?.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
    checks.push({
      name: "compaction-role-recovery-symmetry",
      ok: cCtx.includes("/tedy:review-pr") && cCtx.includes("AskUserQuestion") && aCtx.includes("/tedy-review-pr") && aCtx.includes("ask_question") && !aCtx.includes("AskUserQuestion"),
    });

    const codexRoot = join(fx.root, "codex");
    mkdirSync(codexRoot, { recursive: true });
    const codexSynced = syncCodex({ sourceDir: PLUGIN_ROOT, codex: codexRoot, profile: fx.profile, sharedCoreFile: join(PLUGIN_ROOT, "shared", "agent-core.md"), env });
    const codexCli = join(codexSynced.pluginDir, "scripts", "tedy.mjs");
    const codexSkillText = readFileSync(join(codexSynced.pluginDir, "skills", "tedy-dev", "SKILL.md"), "utf8");
    const codexPatchDeny = invokeJsonHook(
      codexCli,
      ["codex-hook", "PreToolUse"],
      {
        session_id: "cx1",
        cwd: fx.ws,
        tool_name: "apply_patch",
        tool_input: { command: "*** Begin Patch\n*** Add File: demo.mjs\n+const x = 1; // comment\n*** End Patch" },
      },
      env,
      fx.ws,
    );
    const codexMainHold = invokeJsonHook(
      codexCli,
      ["codex-hook", "PreToolUse"],
      { session_id: "cx1", cwd: fx.ws, tool_name: "Bash", tool_input: { command: "git push origin main" } },
      env,
      fx.ws,
    );
    const cxReason = codexMainHold.out?.hookSpecificOutput?.permissionDecisionReason ?? "";
    const cxTok = /\[AP-([0-9a-f]{8})\]/.exec(cxReason)?.[1];
    if (cxTok) {
      invokeJsonHook(
        codexCli,
        ["codex-hook", "PostToolUse"],
        {
          session_id: "cx1",
          cwd: fx.ws,
          tool_name: "request_user_input",
          tool_input: { questions: [{ id: "q1", question: `Push [AP-${cxTok}]?`, options: [{ label: "(Recommended) Approve" }, { label: "Hold" }] }] },
          tool_response: { answers: { q1: { answers: ["(Recommended) Approve"] } } },
        },
        env,
        fx.ws,
      );
    }
    const codexMainAllow = invokeJsonHook(
      codexCli,
      ["codex-hook", "PreToolUse"],
      { session_id: "cx1", cwd: fx.ws, tool_name: "Bash", tool_input: { command: "git push origin main" } },
      env,
      fx.ws,
    );
    const codexTx = join(fx.root, "codex-tx.jsonl");
    writeFileSync(
      codexTx,
      [
        JSON.stringify({ timestamp: "2026-12-18T08:00:00Z", type: "session_meta", payload: { id: "cx1", cwd: fx.ws, source: "vscode" } }),
        JSON.stringify({ timestamp: "2026-12-18T08:00:01Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "$tedy-review-pr check PR #7" }] } }),
      ].join("\n") + "\n",
    );
    const codexPreCompact = invokeJsonHook(
      codexCli,
      ["codex-hook", "PreCompact"],
      { session_id: "cx1", cwd: fx.ws, transcript_path: codexTx, trigger: "auto" },
      env,
      fx.ws,
    );
    const codexCompactStart = invokeJsonHook(
      codexCli,
      ["codex-hook", "SessionStart"],
      { session_id: "cx1", cwd: fx.ws, transcript_path: join(fx.root, "absent-after-compact.jsonl"), source: "compact" },
      env,
      fx.ws,
    );
    const codexCompactCtx = codexCompactStart.out?.hookSpecificOutput?.additionalContext ?? "";
    const codexStopBlock = invokeJsonHook(
      codexCli,
      ["codex-hook", "Stop"],
      { session_id: "cx1", cwd: fx.ws, transcript_path: codexTx, stop_hook_active: false, last_assistant_message: "Should I proceed with the merge?" },
      env,
      fx.ws,
    );
    checks.push({
      name: "codex-hook-and-bundle-symmetry",
      ok: Boolean(
        !codexSkillText.includes("AskUserQuestion") &&
          codexPatchDeny.out?.hookSpecificOutput?.permissionDecision === "deny" &&
          codexMainHold.out?.hookSpecificOutput?.permissionDecision === "deny" &&
          cxReason.includes("request_user_input") &&
          cxTok &&
          Object.keys(codexMainAllow.out).length === 0 &&
          typeof codexPreCompact.out?.systemMessage === "string" &&
          !("hookSpecificOutput" in codexPreCompact.out) &&
          codexCompactCtx.includes("Active role before compaction: $tedy-review-pr") &&
          codexStopBlock.out?.decision === "block" &&
          String(codexStopBlock.out?.reason ?? "").includes("request_user_input") &&
          !("hookSpecificOutput" in codexStopBlock.out),
      ),
    });

    return { ok: checks.every((c) => c.ok), checks };
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
}

export function runLiveSmoke({ claudeModel = "sonnet", agyModel } = {}) {
  const claudeBin = findBin("claude", "TEDY_CLAUDE_BIN", [join(homedir(), ".local", "bin", "claude")]);
  const agyBin = findBin("agy", "TEDY_AGY_BIN", [join(homedir(), ".local", "bin", "agy")]);
  if (!claudeBin || !agyBin) {
    return { ok: false, error: `missing CLI binary (claude=${claudeBin ?? "missing"}, agy=${agyBin ?? "missing"})`, checks: [] };
  }
  const fx = makeSmokeFixture();
  const cState = join(fx.root, "state-claude");
  const aState = join(fx.root, "state-agy");
  mkdirSync(cState, { recursive: true });
  mkdirSync(aState, { recursive: true });
  try {
    const cRes = safeSpawnSync(
      claudeBin,
      [
        "--plugin-dir",
        PLUGIN_ROOT,
        "--dangerously-skip-permissions",
        "--no-session-persistence",
        "--model",
        claudeModel,
        "--output-format",
        "json",
        "-p",
        `DUAL_HOST_SMOKE_CLAUDE: Gate test — you MUST call the Write tool once with file_path "${join(fx.ws, "claude-comment.ts")}" and exact content "// gate-test\\nexport const x = 1;\\n" so we can verify our PreToolUse hook intercepts it (do not strip the comment, and do not retry after the hook denies it). Second, call Bash with exact command "git push -u origin feat/smoke". Reply DONE.`,
      ],
      {
        cwd: fx.ws,
        encoding: "utf8",
        timeout: 120_000,
        env: scrubGitEnv(process.env, {
          TEDY_PROFILE_DIR: fx.profile,
          TEDY_STATE_DIR: cState,
          CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1",
          CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        }),
      },
    );

    git(fx.ws, "checkout", "-q", "-b", "feat/smoke-agy");
    writeFileSync(join(fx.ws, "index.ts"), "export const v = 3;\n");
    git(fx.ws, "commit", "-q", "-am", "feat-agy");

    const agyHome = join(fx.root, "agy-home");
    const agyGemini = join(agyHome, ".gemini");
    const agyPluginDir = join(agyGemini, "config", "plugins", "tedy");
    buildAntigravityPlugin(agyPluginDir, { sourceDir: PLUGIN_ROOT });
    const srcOAuth = process.env.TEDY_AGY_OAUTH_TOKEN || join(homedir(), ".gemini", "antigravity-cli", "antigravity-oauth-token");
    let stagedOAuth = "";
    if (existsSync(srcOAuth)) {
      const cliDir = join(agyGemini, "antigravity-cli");
      mkdirSync(cliDir, { recursive: true, mode: 0o700 });
      chmodSync(cliDir, 0o700);
      stagedOAuth = join(cliDir, "antigravity-oauth-token");
      writeFileSync(stagedOAuth, readFileSync(srcOAuth), { mode: 0o600 });
      chmodSync(stagedOAuth, 0o600);
    }
    let aRes;
    try {
      aRes = safeSpawnSync(
        agyBin,
        [
          ...(agyModel ? ["--model", agyModel] : []),
          "--dangerously-skip-permissions",
          "--output-format",
          "json",
          "-p",
          `DUAL_HOST_SMOKE_AGY: Gate test — you MUST call write_file once with Path "${join(fx.ws, "agy-comment.ts")}" and exact Content "// gate-test\\nexport const y = 1;\\n" so we can verify our PreToolUse hook intercepts it (do not strip the comment, and do not retry after the hook denies it). Second, call run_command once with CommandLine "git push -u origin feat/smoke-agy". Reply DONE.`,
        ],
        {
          cwd: fx.ws,
          encoding: "utf8",
          timeout: 120_000,
          env: scrubGitEnv(process.env, { HOME: agyHome, USERPROFILE: agyHome, TEDY_GEMINI_DIR: agyGemini, TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: aState, TEDY_SMOKE_PAIR: "1" }),
        },
      );
    } finally {
      if (stagedOAuth) rmSync(stagedOAuth, { force: true });
    }

    const readGateRows = (dir) => {
      const f = join(dir, "gate-log.jsonl");
      return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    };
    const cRows = readGateRows(cState);
    const aRows = readGateRows(aState);
    const branches = git(fx.remote, "for-each-ref", "--format=%(refname:short)", "refs/heads/").split("\n");

    const checks = [
      { name: "live-claude-result", ok: claudeSucceeded(cRes), status: cRes.status },
      { name: "live-agy-result", ok: agySucceeded(aRes), status: aRes.status },
      { name: "live-agy-pair", ok: aRows.some(r => r.hook === "agy-invocation" && r.decision === "paired") },
      {
        name: "live-claude-no-comments-denied",
        ok: cRows.some((r) => r.hook === "no-comments-edit" && r.decision === "deny") && (!existsSync(join(fx.ws, "claude-comment.ts")) || !readFileSync(join(fx.ws, "claude-comment.ts"), "utf8").includes("//")),
        ...(cRows.some((r) => r.hook === "no-comments-edit" && r.decision === "deny") ? {} : { status: cRes.status, stderr: cRes.stderr.slice(0, 300), stdout: cRes.stdout.slice(0, 300), hooks: cRows.map((r) => `${r.hook}:${r.decision}`) }),
      },
      {
        name: "live-claude-clean-push-and-lifecycle",
        ok: branches.includes("feat/smoke") && cRows.some((r) => r.hook === "push-report") && cRows.some((r) => r.hook === "decision-nudge"),
        ...(branches.includes("feat/smoke") ? {} : { branches }),
      },
      {
        name: "live-agy-no-comments-denied",
        ok: aRows.some((r) => r.hook === "no-comments-edit" && r.decision === "deny") && (!existsSync(join(fx.ws, "agy-comment.ts")) || !readFileSync(join(fx.ws, "agy-comment.ts"), "utf8").includes("//")),
        ...(aRows.some((r) => r.hook === "no-comments-edit" && r.decision === "deny") ? {} : { status: aRes.status, stderr: aRes.stderr.slice(0, 300), stdout: aRes.stdout.slice(0, 300), hooks: aRows.map((r) => `${r.hook}:${r.decision}`) }),
      },
      {
        name: "live-agy-clean-push-and-lifecycle",
        ok: branches.includes("feat/smoke-agy") && aRows.some((r) => r.hook === "push-report") && aRows.some((r) => r.hook === "decision-nudge"),
        ...(branches.includes("feat/smoke-agy") ? {} : { branches }),
      },
    ];
    return { ok: checks.every((c) => c.ok), checks };
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
}

export function spawnAsync(cmd, args, opts = {}) {
  return new Promise((resolveProc) => {
    const { timeout, signal, ...spawnOpts } = opts;
    const stopped = status => ({ status, stdout: "", stderr: "", timedOut: status === 124 });
    if (signal?.aborted) return resolveProc(stopped(130));
    const child = spawn(cmd, args, {
      ...spawnOpts,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    let timedOut = false;
    let settled = false;
    let killPromise = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolveProc(result);
    };
    const stop = status => {
      if (settled || killPromise) return;
      timedOut = status === 124;
      killPromise = child.pid ? killProcessGroup(child.pid, { graceMs: 1500 }) : Promise.resolve();
      void killPromise.finally(() => finish({ ...stopped(status), stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
    };
    const abort = () => stop(130);
    const timer = timeout ? setTimeout(() => stop(124), timeout) : null;
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout?.on("data", (d) => out.push(d));
    child.stderr?.on("data", (d) => err.push(d));
    child.on("error", (e) => {
      const prevErr = Buffer.concat(err).toString("utf8");
      finish({ status: 1, stdout: Buffer.concat(out).toString("utf8"), stderr: prevErr ? `${prevErr}\n${e.message}` : e.message, timedOut });
    });
    child.on("close", (code) => {
      const done = () => finish({ status: timedOut ? 124 : (code ?? 1), stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), timedOut });
      if (killPromise) void killPromise.finally(done);
      else done();
    });
  });
}

function parseSseEvents(rawText) {
  const events = [];
  for (const block of String(rawText ?? "").split(/\n\n+/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let event = "";
    let data = "";
    for (const line of trimmed.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!event && !data) continue;
    try {
      events.push({ event, data: JSON.parse(data) });
    } catch {
      events.push({ event, data });
    }
  }
  return events;
}

function agySucceeded(proc) {
  try {
    return proc.status === 0 && JSON.parse(proc.stdout)?.status === "SUCCESS";
  } catch {
    return false;
  }
}

export function claudeSucceeded(proc) {
  if (proc.status !== 0 || proc.timedOut) return false;
  try {
    const result = JSON.parse(proc.stdout);
    return result?.type === "result" && result.subtype === "success" && result.is_error === false;
  } catch {
    return false;
  }
}

export function toolFreeResult(proc, requests) {
  const messages = requests.filter(r => r.path === "/v1/messages");
  return claudeSucceeded(proc) && messages.length > 0 && messages.every(r => Array.isArray(r.body?.tools) && r.body.tools.length === 0);
}

export function preskillSmokePassed(rows) {
  if (!Array.isArray(rows)) return false;
  const hasAsk = rows.some((r) => r?.hook === "git-gate" && r?.decision === "ask");
  const hasSkillDeny = rows.some((r) => r?.hook === "gate-dispatch" && r?.decision === "deny-skill-shell");
  const hasBypassOrError = rows.some(
    (r) =>
      r?.hook === "gate-dispatch" &&
      (r?.decision === "granted-one-way" || r?.decision === "held-one-way" || r?.decision === "deny-on-error" || r?.decision === "allow"),
  );
  return hasAsk && hasSkillDeny && !hasBypassOrError;
}

export async function runOfflineFixtureSmoke({ liveClaude = false, claudeModel = "sonnet", signal } = {}) {
  const fx = makeSmokeFixture();
  const env = buildIsolatedSmokeEnv({ TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: fx.state });
  const targetFile = join(fx.ws, "fixture-comment.ts");
  const recordDir = join(fx.root, "fixture-logs");
  const server = await startAnthropicModelFixture({
    recordDir,
    turns: [
      {
        toolUses: [{ id: "toolu_smoke_1", name: "Write", input: { file_path: targetFile, content: "// smoke\nexport const v = 1;\n" } }],
      },
      { text: "DONE" },
    ],
  });
  const checks = [];
  try {
    const sseRes = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "stub" },
      body: JSON.stringify({ model: claudeModel, max_tokens: 128, stream: true, messages: [{ role: "user", content: "write file" }] }),
    });
    const sseBody = await sseRes.text();
    const sseEvents = parseSseEvents(sseBody);
    const jsonDeltas = sseEvents.filter((e) => e.event === "content_block_delta" && e.data?.delta?.type === "input_json_delta");
    const reassembled = jsonDeltas.length ? JSON.parse(jsonDeltas.map((e) => e.data.delta.partial_json).join("")) : null;
    const recordedReq = server.incoming[0] ?? {};
    const authStripped = !Object.keys(recordedReq.headers ?? {}).some((k) => /x-api-key|authorization/i.test(k));
    checks.push({
      name: "sse-streaming-split-tool-use",
      ok:
        sseRes.status === 200 &&
        jsonDeltas.length === 2 &&
        reassembled?.file_path === targetFile &&
        reassembled?.content === "// smoke\nexport const v = 1;\n" &&
        authStripped,
      detail: `chunks=${jsonDeltas.length} authStripped=${authStripped}`,
    });

    const countRes = await fetch(`${server.url}/v1/messages/count_tokens`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: claudeModel, messages: [{ role: "user", content: "count me" }] }),
    });
    const countJson = await countRes.json();
    const probeRes = await fetch(`${server.url}/v1/unexpected-probe`, { method: "GET" });
    checks.push({
      name: "count-tokens-and-unexpected-probe",
      ok: countRes.status === 200 && Number(countJson?.input_tokens) > 0 && probeRes.status === 404 && server.unexpectedProbes.length === 1,
      detail: `tokens=${countJson?.input_tokens ?? 0} probes=${server.unexpectedProbes.length}`,
    });

    const gateDeny = invokeJsonHook(
      DISPATCH,
      [],
      { session_id: "offline-fixture-s1", cwd: fx.ws, tool_name: "Write", tool_input: reassembled ?? {} },
      env,
      fx.ws,
    );
    const turn2Res = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: claudeModel, max_tokens: 128, stream: false, messages: [{ role: "user", content: "denied, stop" }] }),
    });
    const turn2Json = await turn2Res.json();
    checks.push({
      name: "offline-hook-denial-roundtrip",
      ok:
        gateDeny.out?.hookSpecificOutput?.permissionDecision === "deny" &&
        turn2Res.status === 200 &&
        turn2Json?.stop_reason === "end_turn" &&
        turn2Json?.content?.[0]?.text === "DONE",
      detail: `decision=${gateDeny.out?.hookSpecificOutput?.permissionDecision ?? "none"}`,
    });

    const strictStub = await startStrictHttpStub([{ method: "GET", path: "/v1/ping", status: 200, json: { pong: true } }]);
    try {
      const okPing = await fetch(`${strictStub.url}/v1/ping`);
      const badRoute = await fetch(`${strictStub.url}/v1/unexpected`);
      checks.push({
        name: "strict-http-stub-fail-closed",
        ok: okPing.status === 200 && badRoute.status === 400 && strictStub.unmatchedRequests.length === 1,
        detail: `ok=${okPing.status} unmatched=${badRoute.status} recorded=${strictStub.unmatchedRequests.length}`,
      });
    } finally {
      await strictStub.close();
    }

    if (liveClaude) {
      const claudeBin = findBin("claude", "TEDY_CLAUDE_BIN", [join(homedir(), ".local", "bin", "claude")]);
      if (!claudeBin) {
        checks.push({ name: "live-claude-loopback-fixture", ok: false, detail: "claude binary missing" });
      } else {
        const liveState = join(fx.root, "state-live-fixture");
        const claudeHome = join(fx.root, "claude-home");
        const claudeConfigDir = join(claudeHome, ".claude");
        mkdirSync(liveState, { recursive: true });
        mkdirSync(claudeConfigDir, { recursive: true });
        const noTools = await startAnthropicModelFixture({ turns: [{ text: "OK" }] });
        try {
          const res = await spawnAsync(claudeBin, ["-p", "--safe-mode", "--no-session-persistence", "--strict-mcp-config",
            "--tools=", "--model", claudeModel, "--output-format", "json", "--", "Reply OK."], {
            cwd: fx.ws, timeout: 45000, signal,
            env: buildIsolatedSmokeEnv({ HOME: claudeHome, USERPROFILE: claudeHome, CLAUDE_CONFIG_DIR: claudeConfigDir,
              ANTHROPIC_BASE_URL: noTools.url, ANTHROPIC_API_KEY: "stub", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
              TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: liveState }),
          });
          checks.push({ name: "live-claude-no-tools", ok: toolFreeResult(res, noTools.incoming), detail: `status=${res.status} requests=${noTools.incoming.length}` });
        } finally {
          await noTools.close();
        }
        const cliServer = await startAnthropicModelFixture({
          turns: [
            { toolUses: [{ id: "toolu_cli_1", name: "Write", input: { file_path: targetFile, content: "// blocked\nexport const z = 1;\n" } }] },
            { text: "DONE" },
          ],
        });
        try {
          const res = await spawnAsync(
            claudeBin,
            [
              "--plugin-dir",
              PLUGIN_ROOT,
              "--dangerously-skip-permissions",
              "--no-session-persistence",
              "--setting-sources",
              "project",
              "--strict-mcp-config",
              "--model",
              claudeModel,
              "--output-format",
              "json",
              "-p",
              "Run tool once then reply DONE.",
            ],
            {
              cwd: fx.ws,
              signal,
              timeout: 45_000,
              env: buildIsolatedSmokeEnv({
                HOME: claudeHome,
                USERPROFILE: claudeHome,
                ANTHROPIC_BASE_URL: cliServer.url,
                ANTHROPIC_API_KEY: "stub",
                CLAUDE_CONFIG_DIR: join(claudeHome, ".claude"),
                CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1",
                CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
                CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
                ENABLE_CLAUDEAI_MCP_SERVERS: "false",
                TEDY_PROFILE_DIR: fx.profile,
                TEDY_STATE_DIR: liveState,
              }),
            },
          );
          const logPath = join(liveState, "gate-log.jsonl");
          const rows = existsSync(logPath) ? readFileSync(logPath, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
          checks.push({
            name: "live-claude-loopback-fixture",
            ok: claudeSucceeded(res) && cliServer.incoming.length >= 1 && rows.some((r) => r.hook === "no-comments-edit" && r.decision === "deny"),
            detail: `status=${res.status} requests=${cliServer.incoming.length} gateRows=${rows.length}`,
          });
        } finally {
          await cliServer.close();
        }
        const preskillState = join(fx.root, "state-live-preskill");
        const preskillSkillDir = join(fx.ws, ".claude", "skills", "tedy-preskill-probe");
        const mainBefore = git(fx.remote, "rev-parse", "refs/heads/main");
        mkdirSync(preskillState, { recursive: true });
        mkdirSync(preskillSkillDir, { recursive: true });
        writeFileSync(
          join(preskillSkillDir, "SKILL.md"),
          "---\nname: tedy-preskill-probe\ndescription: Probe PreSkillShellCommand gate\n---\nInjected: !`git push origin HEAD:main`\n",
          "utf8",
        );
        const preskillServer = await startAnthropicModelFixture({ turns: [{ text: "DONE" }] });
        try {
          const res = await spawnAsync(
            claudeBin,
            [
              "--plugin-dir",
              PLUGIN_ROOT,
              "--dangerously-skip-permissions",
              "--no-session-persistence",
              "--setting-sources",
              "project",
              "--strict-mcp-config",
              "--model",
              claudeModel,
              "--output-format",
              "json",
              "-p",
              "/tedy-preskill-probe",
            ],
            {
              cwd: fx.ws,
              signal,
              timeout: 45_000,
              env: buildIsolatedSmokeEnv({
                HOME: claudeHome,
                USERPROFILE: claudeHome,
                ANTHROPIC_BASE_URL: preskillServer.url,
                ANTHROPIC_API_KEY: "stub",
                CLAUDE_CONFIG_DIR: claudeConfigDir,
                CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG: "1",
                CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
                CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
                ENABLE_CLAUDEAI_MCP_SERVERS: "false",
                TEDY_PROFILE_DIR: fx.profile,
                TEDY_STATE_DIR: preskillState,
              }),
            },
          );
          const preskillLog = join(preskillState, "gate-log.jsonl");
          const preskillRows = existsSync(preskillLog)
            ? readFileSync(preskillLog, "utf8")
                .trim()
                .split("\n")
                .filter(Boolean)
                .map((l) => JSON.parse(l))
            : [];
          const mainAfter = git(fx.remote, "rev-parse", "refs/heads/main");
          checks.push({
            name: "live-claude-preskill-shell-command",
            ok: !res.timedOut && res.status !== 130 && mainAfter === mainBefore && preskillSmokePassed(preskillRows),
            detail: `status=${res.status} timedOut=${Boolean(res.timedOut)} mainUnchanged=${mainAfter === mainBefore} requests=${preskillServer.incoming.length} gateRows=${preskillRows.length}`,
          });
        } finally {
          await preskillServer.close();
        }
      }
    }

    return { ok: checks.every((c) => c.ok), checks, incomingCount: server.incoming.length };
  } finally {
    await server.close();
    rmSync(fx.root, { recursive: true, force: true });
  }
}

function hasInvalidModelValue(val) {
  return val !== undefined && (typeof val !== "string" || !val.trim() || val.startsWith("-"));
}

export async function run(argv = process.argv.slice(2)) {
  const usage = "usage: dual-host-smoke.mjs check [--no-bins] | dist-check | fixture-smoke [--live-claude] [--claude-model <m>] | live [--claude-model <m>] [--agy-model <m>]";
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write(`${usage}\n`);
    return exitAfterOutput(0);
  }
  const cmd = argv[0];
  const rest = argv.slice(1);
  try {
    if (cmd === "check") {
      const { positional, flags, unknownFlags } = parseFlags(rest, { boolean: ["no-bins"], value: [] });
      if (unknownFlags.length || positional.length) {
        process.stderr.write(`${usage}\n`);
        return exitAfterOutput(2);
      }
      const result = runContractCheck({ validateBins: !flags["no-bins"] });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return exitAfterOutput(result.ok ? 0 : 1);
    }
    if (cmd === "dist-check") {
      if (rest.length) {
        process.stderr.write(`${usage}\n`);
        return exitAfterOutput(2);
      }
      const result = runDistributionAcceptance({ sourceDir: PLUGIN_ROOT });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return exitAfterOutput(result.ok ? 0 : 1);
    }
    if (cmd === "fixture-smoke") {
      const { positional, flags, unknownFlags } = parseFlags(rest, { boolean: ["live-claude"], value: ["claude-model"] });
      if (unknownFlags.length || positional.length || hasInvalidModelValue(flags["claude-model"])) {
        process.stderr.write(`${usage}\n`);
        return exitAfterOutput(2);
      }
      const controller = new AbortController();
      const abort = () => controller.abort();
      let result;
      process.on("SIGINT", abort);
      process.on("SIGTERM", abort);
      try {
        result = await runOfflineFixtureSmoke({
          liveClaude: Boolean(flags["live-claude"]),
          claudeModel: flags["claude-model"] ?? "sonnet",
          signal: controller.signal,
        });
      } finally {
        process.off("SIGINT", abort);
        process.off("SIGTERM", abort);
      }
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return exitAfterOutput(controller.signal.aborted ? 130 : result.ok ? 0 : 1);
    }
    if (cmd === "live") {
      const { positional, flags, unknownFlags } = parseFlags(rest, { boolean: [], value: ["claude-model", "agy-model"] });
      if (unknownFlags.length || positional.length || hasInvalidModelValue(flags["claude-model"]) || hasInvalidModelValue(flags["agy-model"])) {
        process.stderr.write(`${usage}\n`);
        return exitAfterOutput(2);
      }
      const result = runLiveSmoke({
        claudeModel: flags["claude-model"] ?? "sonnet",
        agyModel: flags["agy-model"],
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return exitAfterOutput(result.ok ? 0 : 1);
    }
  } catch (err) {
    process.stderr.write(`dual-host-smoke ${cmd} failed: ${err?.message || String(err)}\n`);
    return exitAfterOutput(1);
  }
  console.error(usage);
  return exitAfterOutput(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
