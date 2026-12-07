import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildAntigravityPlugin } from "./antigravity-build.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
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
  const which = spawnSync("which", [name], { encoding: "utf8" });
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
  const res = spawnSync(process.execPath, [script, ...argv], {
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
        const cv = spawnSync(claudeBin, ["plugin", "validate", PLUGIN_ROOT], { encoding: "utf8" });
        checks.push({ name: "claude-plugin-validate", ok: cv.status === 0, detail: cv.status === 0 ? "ok" : cv.stderr || cv.stdout });
      }
      const agyBin = findBin("agy", "TEDY_AGY_BIN", [join(homedir(), ".local", "bin", "agy")]);
      if (agyBin) {
        const av = spawnSync(agyBin, ["plugin", "validate", "--strict", "--json", fx.bundle], { encoding: "utf8" });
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

    return { ok: checks.every((c) => c.ok), checks };
  } finally {
    rmSync(fx.root, { recursive: true, force: true });
  }
}

function listAgyConvIds(agyBin) {
  const res = spawnSync(agyBin, ["conversations", "list", "--json"], { encoding: "utf8" });
  if (res.status !== 0) return new Set();
  try {
    const data = JSON.parse(res.stdout);
    const items = Array.isArray(data) ? data : data.conversations ?? [];
    return new Set(items.map((item) => item.id ?? item.conversationId).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function runLiveSmoke({ claudeModel = "sonnet", agyModel = "gemini-4-neon-low" } = {}) {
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
  const beforeIds = listAgyConvIds(agyBin);
  try {
    const cRes = spawnSync(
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
      { cwd: fx.ws, encoding: "utf8", timeout: 120_000, env: scrubGitEnv(process.env, { TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: cState }) },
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
      aRes = spawnSync(
        agyBin,
        [
          "--model",
          agyModel,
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
          env: scrubGitEnv(process.env, { HOME: agyHome, USERPROFILE: agyHome, TEDY_GEMINI_DIR: agyGemini, TEDY_PROFILE_DIR: fx.profile, TEDY_STATE_DIR: aState }),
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
    const afterIds = listAgyConvIds(agyBin);
    for (const id of afterIds) {
      if (!beforeIds.has(id)) spawnSync(agyBin, ["conversations", "delete", id, "--yes"], { encoding: "utf8" });
    }
    rmSync(fx.root, { recursive: true, force: true });
  }
}

export function run(argv = process.argv.slice(2)) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    process.stdout.write("usage: dual-host-smoke.mjs check [--no-bins] | live [--claude-model <m>] [--agy-model <m>]\n");
    return exitAfterOutput(0);
  }
  const cmd = argv[0];
  if (cmd === "check") {
    const validateBins = !argv.includes("--no-bins");
    const result = runContractCheck({ validateBins });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return exitAfterOutput(result.ok ? 0 : 1);
  }
  if (cmd === "live") {
    const cmIdx = argv.indexOf("--claude-model");
    const amIdx = argv.indexOf("--agy-model");
    const claudeModel = cmIdx !== -1 && argv[cmIdx + 1] ? argv[cmIdx + 1] : "sonnet";
    const agyModel = amIdx !== -1 && argv[amIdx + 1] ? argv[amIdx + 1] : "gemini-4-neon-low";
    const result = runLiveSmoke({ claudeModel, agyModel });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return exitAfterOutput(result.ok ? 0 : 1);
  }
  console.error("usage: dual-host-smoke.mjs check [--no-bins] | live [--claude-model <m>] [--agy-model <m>]");
  return exitAfterOutput(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
