import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { holdOrAllow, recordActionGrants } from "../lib/action-grant.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { decodedFileExecCause, processKillBroadcastCause, unreadableCause } from "../lib/shell-unreadable.mjs";
import { walkCommands } from "../lib/shell-segments.mjs";
import { evaluate as gitGateVerdict } from "../gates/git-gate.mjs";
import { evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { testerShellVerdict } from "../gates/tester-gate.mjs";
import { classifyCommand } from "../lib/infra-classify.mjs";
import { auditHostSecurity } from "../lib/host-sync.mjs";
import { grantDenyRules } from "../lib/publish-approval-settings.mjs";

const REPO = new URL("../..", import.meta.url).pathname;
const PROFILE_SCRIPT = new URL("../scripts/profile.mjs", import.meta.url).pathname;
const TEDY_BIN = new URL("../../bin/tedy.mjs", import.meta.url).pathname;

function makeGitRepo() {
  const dir = tempDir("tedy-v083-repo-");
  execFileSync("git", ["init", "-q", "-b", "feat/demo", dir]);
  execFileSync("git", ["-C", dir, "config", "user.email", "t@example.com"]);
  execFileSync("git", ["-C", dir, "config", "user.name", "t"]);
  writeFileSync(join(dir, "app.txt"), "ok\n");
  execFileSync("git", ["-C", dir, "add", "app.txt"]);
  execFileSync("git", ["-C", dir, "commit", "-q", "-m", "init"]);
  return dir;
}

test("PreSkillShellCommand is registered in hooks.json and enforces Bash and PowerShell skill shell injections", async () => {
  const hooks = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8")).hooks;
  assert.ok(Array.isArray(hooks.PreSkillShellCommand) && hooks.PreSkillShellCommand.length === 1);
  const entry = hooks.PreSkillShellCommand[0];
  const matcher = new RegExp(entry.matcher);
  assert.ok(matcher.test("Bash"));
  assert.ok(matcher.test("PowerShell"));
  assert.ok(!matcher.test("Read"));
  assert.ok(entry.hooks[0].command.includes("/gate-dispatch.mjs"));
  assert.equal(entry.hooks[0].onFailure, "block");

  const manifest = JSON.parse(readFileSync(join(REPO, "kit.manifest.json"), "utf8"));
  const pluginJson = JSON.parse(readFileSync(join(REPO, "plugin/.claude-plugin/plugin.json"), "utf8"));
  assert.equal(manifest.hosts.claude.minVersion, "2.1.332");
  assert.equal(pluginJson.engines["claude-code"], ">=2.1.332");

  const repo = makeGitRepo();
  const state = tempDir("tedy-v083-state-");
  const blockedBash = await dispatchPreToolUse(
    { hook_event_name: "PreSkillShellCommand", tool_name: "Bash", tool_input: { command: "git push origin main" }, cwd: repo },
    { state },
  );
  assert.equal(blockedBash.kind, "deny");
  assert.match(blockedBash.reason, /skill-injected shell command/i);

  const blockedPs = await dispatchPreToolUse(
    { hook_event_name: "PreSkillShellCommand", tool_name: "PowerShell", tool_input: { command: "git push origin main" }, cwd: repo },
    { state },
  );
  assert.equal(blockedPs.kind, "deny");

  const benignBash = await dispatchPreToolUse(
    { hook_event_name: "PreSkillShellCommand", tool_name: "Bash", tool_input: { command: "git status -sb" }, cwd: repo },
    { state },
  );
  assert.equal(benignBash.kind, "pass");
});

test("shell-unreadable, git-gate, and infra-classify block obfuscated base64/hex decode-and-execute while allowing benign decoding", () => {
  const repo = makeGitRepo();
  const blockedInline = [
    `python3 -c "import base64, subprocess; subprocess.run(base64.b64decode('Z2l0IHB1c2g=').decode(), shell=True)"`,
    `python3 -c "import base64; exec(base64.b64decode('cHJpbnQoMSk='))"`,
    `python3 -c "exec(bytes.fromhex('7072696e74283129').decode())"`,
    `node -e "require('child_process').execSync(Buffer.from('Z2l0IHB1c2g=','base64').toString())"`,
    `node -e "eval(Buffer.from('636f6e736f6c65','hex').toString())"`,
    `node -e "new Function(atob('Y29uc29sZS5sb2coMSk='))()"`,
  ];
  for (const cmd of blockedInline) {
    assert.ok(unreadableCause(cmd), `expected unreadableCause to block: ${cmd}`);
  }

  const allowedInline = [
    `node -e "console.log(Buffer.from('aGk=', 'base64').toString())"`,
    `python3 -c "import base64; print(base64.b64decode(b'aGk=').decode())"`,
    `node -e "const r = /abc/; console.log(r.exec('abc')[0])"`,
  ];
  for (const cmd of allowedInline) {
    assert.equal(unreadableCause(cmd), null, `expected benign inline decode to pass: ${cmd}`);
  }

  const blockedDecodeFileExec = [
    "echo Z2l0IHB1c2g= | base64 -d > /tmp/p.sh && sh /tmp/p.sh",
    "echo Z2l0IHB1c2g= | base64 --decode | tee /tmp/p2.sh && bash /tmp/p2.sh",
    "echo 7072696e74 | xxd -r -p > /tmp/p3.py && python3 /tmp/p3.py",
    "echo Z2l0IHB1c2g= | base64 -d > /tmp/p4.sh && chmod +x /tmp/p4.sh && /tmp/p4.sh",
  ];
  for (const cmd of blockedDecodeFileExec) {
    const walked = walkCommands(cmd, repo);
    assert.ok(decodedFileExecCause(walked.parts), `expected decodedFileExecCause to block: ${cmd}`);
    const gv = gitGateVerdict(cmd, repo);
    assert.equal(gv.allow, false, `expected git-gate to block: ${cmd}`);
  }

  const sshDecode = classifyCommand(`ssh prod "echo Z2l0IHB1c2g= | base64 -d > /tmp/p.sh && sh /tmp/p.sh"`, repo, { maps: [], infra: null });
  assert.equal(sshDecode.worst?.cls, "X");

  const allowedFileOps = [
    "echo aGVsbG8= | base64 -d > /tmp/fixture.bin",
    "echo aGVsbG8= | base64 -d > /tmp/data.txt && python3 /tmp/parse.py /tmp/data.txt",
    "sh /tmp/existing-script.sh",
  ];
  for (const cmd of allowedFileOps) {
    const walked = walkCommands(cmd, repo);
    assert.equal(decodedFileExecCause(walked.parts), null, `expected benign file op to pass: ${cmd}`);
  }
});

test("profile-guard-gate holds edits to global ~/.claude/CLAUDE.md while leaving project CLAUDE.md and MEMORY.md open", () => {
  const root = tempDir("tedy-v083-claude-md-");
  const claudeDir = join(root, ".claude");
  const settings = join(claudeDir, "settings.json");
  const globalClaudeMd = join(claudeDir, "CLAUDE.md");
  const memoryMd = join(claudeDir, "projects", "demo", "memory", "MEMORY.md");
  const projectDir = join(root, "repo");
  const projectClaudeMd = join(projectDir, "CLAUDE.md");
  const profile = join(root, "profile");
  const state = join(root, "state");
  mkdirSync(join(claudeDir, "projects", "demo", "memory"), { recursive: true });
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(profile, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(settings, "{}\n");
  writeFileSync(globalClaudeMd, "# global\n");
  writeFileSync(memoryMd, "# mem\n");
  writeFileSync(projectClaudeMd, "# project\n");

  const opts = { profile, release: join(root, "release"), settings, state, gemini: join(root, ".gemini"), t3Providers: join(root, "t3"), codex: [join(root, ".codex")] };

  const writeGlobal = profileGuardEvaluate({ tool_name: "Write", tool_input: { file_path: globalClaudeMd, content: "x" }, cwd: projectDir }, opts);
  assert.ok(writeGlobal && writeGlobal.includes("Claude Code's user settings"), String(writeGlobal));

  const editGlobal = profileGuardEvaluate({ tool_name: "Edit", tool_input: { file_path: globalClaudeMd, old_string: "a", new_string: "b" }, cwd: projectDir }, opts);
  assert.ok(editGlobal && editGlobal.includes("Claude Code's user settings"), String(editGlobal));

  const bashGlobal = profileGuardEvaluate({ tool_name: "Bash", tool_input: { command: `echo hi >> "${globalClaudeMd}"` }, cwd: projectDir }, opts);
  assert.ok(bashGlobal && bashGlobal.includes("Claude Code's user settings"), String(bashGlobal));

  const ctxGlobal = profileGuardEvaluate({ tool_name: "mcp__context-mode__ctx_execute", tool_input: { language: "python", code: `open(".claude/CLAUDE.md", "a").write("x")` }, cwd: root }, opts);
  assert.ok(ctxGlobal && ctxGlobal.includes("Claude Code's user settings"), String(ctxGlobal));

  assert.equal(profileGuardEvaluate({ tool_name: "Write", tool_input: { file_path: projectClaudeMd, content: "# ok\n" }, cwd: projectDir }, opts), null);
  assert.equal(profileGuardEvaluate({ tool_name: "Edit", tool_input: { file_path: memoryMd, old_string: "mem", new_string: "updated" }, cwd: projectDir }, opts), null);
});

test("process-group kill guard denies pkill -P, killall, and broadcast kill on tester-gate and holds them on git-gate while allowing single-PID kill", async () => {
  const repo = makeGitRepo();
  const blocked = [
    "pkill -P 1234",
    "pkill --parent=1234",
    "pkill -9 -P 1234",
    "pkill -g 0",
    "killall node",
    "kill -9 -1",
    "kill -TERM -1234",
    "kill -- -1234",
    "kill 0",
    "kill -9 0",
  ];
  for (const cmd of blocked) {
    assert.ok(processKillBroadcastCause(cmd), `expected processKillBroadcastCause to catch: ${cmd}`);
    const tv = await testerShellVerdict(cmd);
    assert.equal(tv.decision, "deny", `expected tester-gate deny for: ${cmd}`);
    const gv = gitGateVerdict(cmd, repo);
    assert.equal(gv.allow, false, `expected git-gate hold for: ${cmd}`);
    assert.equal(gv.ask, true, `expected git-gate ask for: ${cmd}`);
  }

  const allowed = [
    "kill 12345",
    "kill -9 12345",
    "kill -TERM 12345",
    "kill -0 12345",
    "kill -l",
    "killall --version",
    "pkill -f my-dev-server",
  ];
  for (const cmd of allowed) {
    assert.equal(processKillBroadcastCause(cmd), null, `expected single-PID/info kill to pass: ${cmd}`);
    const tv = await testerShellVerdict(cmd);
    assert.equal(tv.decision, "allow", `expected tester-gate allow for: ${cmd}`);
    const gv = gitGateVerdict(cmd, repo);
    assert.equal(gv.allow, true, `expected git-gate allow for: ${cmd}`);
  }
});

test("auditHostSecurity, profile doctor, and tedy doctor --security report bypass-without-sandbox, dangerous scoped Bash allow, sandbox retry/glob/Linux-dep risks without failing doctor exit code", () => {
  const root = tempDir("tedy-v083-doctor-sec-");
  const claudeSettings = join(root, "settings.json");
  const profile = join(root, "profile");
  const state = join(root, "state");
  mkdirSync(profile, { recursive: true });
  mkdirSync(state, { recursive: true });
  writeFileSync(join(profile, "config.json"), "{}\n");
  writeFileSync(join(profile, "rules.md"), "# r\n");

  writeFileSync(
    claudeSettings,
    JSON.stringify({
      permissions: {
        defaultMode: "bypassPermissions",
        allow: ["mcp__pencil", "Bash(npm test)", "Bash(git push *)", "Bash(rm -rf *)"],
        deny: [...grantDenyRules(state), "Read(**/.env*)", "Read(**/*.pem)"],
      },
    }),
  );

  const findingsNoSandbox = auditHostSecurity({ gemini: join(root, "no-gem"), t3Providers: join(root, "no-t3"), claudeSettings, platform: "linux", hasBin: () => false });
  assert.ok(findingsNoSandbox.some((f) => f.kind === "dangerous-permission-mode"));
  assert.ok(findingsNoSandbox.some((f) => f.kind === "bypass-without-sandbox"));
  const scoped = findingsNoSandbox.filter((f) => f.kind === "scoped-dangerous-bash-allow").map((f) => f.rule);
  assert.deepEqual(scoped, ["Bash(git push *)", "Bash(rm -rf *)"]);
  assert.ok(!findingsNoSandbox.some((f) => f.rule === "Bash(npm test)" || f.rule === "mcp__pencil"));

  const docRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: {
      ...process.env,
      TEDY_PROFILE_DIR: profile,
      TEDY_STATE_DIR: state,
      TEDY_CLAUDE_SETTINGS: claudeSettings,
      TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md",
      TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json",
      TEDY_CLAUDE_VERSION: "2.1.332",
      TEDY_GEMINI_DIR: join(root, "no-gem"),
      TEDY_CODEX_DIR: join(root, "no-codex"),
    },
  });
  assert.equal(docRun.status, 0, docRun.stdout);
  assert.match(docRun.stdout, /^warn claude-security \[bypass-without-sandbox\]:/m);
  assert.match(docRun.stdout, /^warn claude-security \[scoped-dangerous-bash-allow\]:.*Bash\(git push \*\)/m);

  const tedyRun = spawnSync(process.execPath, [TEDY_BIN, "doctor", "--security"], {
    encoding: "utf8",
    env: {
      ...process.env,
      TEDY_PROFILE_DIR: profile,
      TEDY_STATE_DIR: state,
      TEDY_CLAUDE_SETTINGS: claudeSettings,
      TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md",
      TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json",
      TEDY_CLAUDE_VERSION: "2.1.332",
      TEDY_GEMINI_DIR: join(root, "no-gem"),
      TEDY_CODEX_DIR: join(root, "no-codex"),
    },
  });
  assert.equal(tedyRun.status, 0, tedyRun.stdout);
  assert.match(tedyRun.stdout, /warn host-security \[scoped-dangerous-bash-allow\]:.*Bash\(git push \*\)/);
  assert.match(tedyRun.stdout, /warn host-security \[dangerous-permission-mode\]:.*bypassPermissions/);

  writeFileSync(
    claudeSettings,
    JSON.stringify({
      permissions: {
        defaultMode: "bypassPermissions",
        allow: ["mcp__pencil"],
        deny: [...grantDenyRules(state), "Read(**/.env*)", "Read(**/*.pem)"],
      },
      sandbox: { enabled: true },
    }),
  );
  const findingsSandbox = auditHostSecurity({ gemini: join(root, "no-gem"), t3Providers: join(root, "no-t3"), claudeSettings, platform: "linux", hasBin: (bin) => bin === "bwrap" });
  assert.ok(!findingsSandbox.some((f) => f.kind === "bypass-without-sandbox"));
  assert.ok(findingsSandbox.some((f) => f.kind === "sandbox-unsandboxed-retry-open"));
  const globFinding = findingsSandbox.find((f) => f.kind === "sandbox-broad-read-deny-globs");
  assert.equal(globFinding?.count, 2);
  const depFinding = findingsSandbox.find((f) => f.kind === "sandbox-linux-deps-missing");
  assert.deepEqual(depFinding?.missing, ["socat"]);
});

test("CI workflow runs kit-ctl check, dual-host-smoke, and kit-ctl audit, and CODEOWNERS plus REVIEW.md exist with required rules", () => {
  const wf = readFileSync(join(REPO, ".github/workflows/test.yml"), "utf8");
  assert.match(wf, /node scripts\/kit-ctl\.mjs check --repo \./);
  assert.match(wf, /node plugin\/scripts\/dual-host-smoke\.mjs check --no-bins/);
  assert.match(wf, /node scripts\/kit-ctl\.mjs audit --repo \./);

  const codeownersPath = join(REPO, ".github/CODEOWNERS");
  assert.ok(existsSync(codeownersPath));
  const codeowners = readFileSync(codeownersPath, "utf8");
  for (const entry of ["/.github/", "/scripts/", "/plugin/gates/", "/plugin/lib/", "/plugin/tests/", "/plugin/hooks/", "/package.json", "/REVIEW.md"]) {
    assert.ok(codeowners.includes(entry), `missing CODEOWNERS path: ${entry}`);
  }

  const reviewMdPath = join(REPO, "REVIEW.md");
  assert.ok(existsSync(reviewMdPath));
  const reviewMd = readFileSync(reviewMdPath, "utf8");
  assert.match(reviewMd, /file:line/i);
  assert.match(reviewMd, /kit-graph\.json/);
  assert.match(reviewMd, /\b5\b/);
});

test("review-hardened boundaries: PreSkillShellCommand grant isolation, obfuscation variants, kill/pkill precision, CLAUDE.md symlinks/hardlinks, and doctor PATH/settings.local", async () => {
  const repo = makeGitRepo();
  const state = tempDir("tedy-v083-edge-state-");
  const hooks = JSON.parse(readFileSync(join(REPO, "plugin/hooks/hooks.json"), "utf8")).hooks;
  assert.ok(new RegExp(hooks.PreToolUse[0].matcher).test("PowerShell"));

  const pushInput = { session_id: "s-edge", tool_name: "Bash", tool_input: { command: "git push origin main" }, cwd: repo };
  const held = holdOrAllow(pushInput, "push to main", { state });
  assert.equal(held.allow, false);
  const minted = recordActionGrants(
    {
      session_id: "s-edge",
      tool_name: "AskUserQuestion",
      tool_input: { questions: [{ question: `[AP-${held.token}] push?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
      tool_response: { answers: { [`[AP-${held.token}] push?`]: "Approve (Recommended)" } },
    },
    { state },
  );
  assert.deepEqual(minted, [held.token]);
  const skillDenied = await dispatchPreToolUse(
    { ...pushInput, hook_event_name: "PreSkillShellCommand" },
    { state },
  );
  assert.equal(skillDenied.kind, "deny");
  assert.match(skillDenied.reason, /skill-injected shell command/i);
  const realAllowed = await dispatchPreToolUse(pushInput, { state });
  assert.equal(realAllowed.kind, "allow");

  const psSkillDenied = await dispatchPreToolUse(
    { hook_event_name: "PreSkillShellCommand", tool_name: "PowerShell", tool_input: { command: "git push origin main" }, cwd: repo },
    { state },
  );
  assert.equal(psSkillDenied.kind, "deny");
  assert.match(psSkillDenied.reason, /skill-injected shell command/i);

  const readScript = join(REPO, "plugin/scripts/profile.mjs");
  const readCmd = `node "${readScript}" show`;
  const preToolContract = await dispatchPreToolUse({ tool_name: "Bash", tool_input: { command: readCmd }, cwd: repo }, { state });
  assert.equal(preToolContract.kind, "allow");
  const preSkillNoAutoAllow = await dispatchPreToolUse({ hook_event_name: "PreSkillShellCommand", tool_name: "Bash", tool_input: { command: readCmd }, cwd: repo }, { state });
  assert.equal(preSkillNoAutoAllow.kind, "pass");

  const longB64 = "A".repeat(260);
  for (const cmd of [
    `node -e "eval(Buffer.from('${longB64}', 'base64').toString())"`,
    `node -e "eval(Buffer.from(\n'aGk=',\n'base64').toString())"`,
    `python3 -c "import base64; exec(base64.decodebytes(b'cHJpbnQoMSk='))"`,
    `python3 -c "import base64, builtins; builtins.exec(base64.b64decode('cHJpbnQoMSk='))"`,
    `node -e "(0, eval)(atob('Y29uc29sZS5sb2coMSk='))"`,
    `python3 -c "import base64; exec(base64.b64decode('cHJpbnQoMSk='))" --test`,
    `node -e "eval(atob('Y29uc29sZS5sb2coMSk='))" -- --test`,
    `pwsh -EncodedCommand SQBFAFgA`,
    `powershell -c "[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('aGk=')) | iex"`,
  ]) {
    assert.ok(unreadableCause(cmd), `expected unreadableCause to block: ${cmd}`);
  }
  assert.equal(
    unreadableCause(`python3 -c "import base64, re; s = base64.b64decode('aGVsbG8=').decode(); print(re.compile(r'\\w+').findall(s))"`),
    null,
  );

  for (const cmd of [
    `python3 -c "import base64; open('/tmp/pydec.sh','wb').write(base64.b64decode('Z2l0'))" && sh /tmp/pydec.sh`,
    `(echo Z2l0 | base64 -d) > /tmp/grp.sh && sh /tmp/grp.sh`,
    `echo Z2l0 | base64 -d 1<>/tmp/rw.sh && sh /tmp/rw.sh`,
    `echo Z2l0 | base64 -d | tr -d '\\r' > /tmp/tr.sh && sh /tmp/tr.sh`,
    `echo Z2l0 | base64 -do/tmp/bsd.sh && sh /tmp/bsd.sh`,
    `xxd -r -p /tmp/in.hex /tmp/xxdout.sh && sh /tmp/xxdout.sh`,
    `openssl enc -d -base64 -out /tmp/ossl.sh < /tmp/in && bash /tmp/ossl.sh`,
    `echo Z2l0 | base64 -d > /tmp/c1.sh && cp -t /tmp/sub /tmp/c1.sh && sh /tmp/sub/c1.sh`,
    `echo Z2l0 | base64 -d > /tmp/l1.sh && ln -s /tmp/l1.sh /tmp/l2.sh && sh /tmp/l2.sh`,
    `echo Z2l0 | base64 -d > /tmp/k1.sh && cat /tmp/k1.sh > /tmp/k2.sh && sh /tmp/k2.sh`,
    `echo Z2l0 | base64 -d > /tmp/p5.sh && chmod +x /tmp/p5.sh && PATH=/tmp:$PATH p5.sh`,
    `echo Z2l0 | base64 -d > /tmp/p6.sh && env -C /tmp sh ./p6.sh`,
  ]) {
    assert.ok(decodedFileExecCause(walkCommands(cmd, repo).parts), `expected decodedFileExecCause to block: ${cmd}`);
  }

  for (const cmd of [
    "kill -9 -1 -l",
    "kill 0 -l",
    "kill -9 00",
    "kill -9 +0",
    "kill -9 -$PGID",
    "busybox kill -9 -1",
    "busybox killall node",
    "busybox pkill -P 1",
    "pkill -P1234",
    "pkill -fg 0",
    "pkill -g 0,1",
    "pkill --pgroup=1,0",
    "pkill -s 0",
  ]) {
    assert.ok(processKillBroadcastCause(cmd), `expected processKillBroadcastCause to block: ${cmd}`);
  }
  for (const cmd of ["pkill -STOP my-worker", "pkill -SIGSTOP my-worker", "pkill -PIPE my-worker", `pkill -f "foo -P bar"`]) {
    assert.equal(processKillBroadcastCause(cmd), null, `expected pkill signal/pattern to pass: ${cmd}`);
  }

  const secRoot = tempDir("tedy-v083-pg-edge-");
  const claudeDir = join(secRoot, ".claude");
  const settings = join(claudeDir, "settings.json");
  const globalClaudeMd = join(claudeDir, "CLAUDE.md");
  const prof = join(secRoot, "profile");
  const st = join(secRoot, "state");
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(prof, { recursive: true });
  mkdirSync(st, { recursive: true });
  writeFileSync(settings, "{}\n");
  const pgOpts = { profile: prof, release: join(secRoot, "release"), settings, state: st, gemini: join(secRoot, ".gemini"), t3Providers: join(secRoot, "t3"), codex: [join(secRoot, ".codex")] };

  const symDir = join(secRoot, "cdir");
  symlinkSync(claudeDir, symDir);
  assert.ok(profileGuardEvaluate({ tool_name: "Bash", tool_input: { command: `echo bad > "${join(symDir, "CLAUDE.md")}"` }, cwd: secRoot }, pgOpts));

  writeFileSync(globalClaudeMd, "# global\n");
  const hardAlias = join(secRoot, "hard-claude.md");
  linkSync(globalClaudeMd, hardAlias);
  assert.ok(profileGuardEvaluate({ tool_name: "Write", tool_input: { file_path: hardAlias, content: "x" }, cwd: secRoot }, pgOpts));
  assert.ok(profileGuardEvaluate({ tool_name: "Bash", tool_input: { command: `sed -n '1w ${globalClaudeMd}' "${settings}"` }, cwd: secRoot }, pgOpts));
  assert.ok(profileGuardEvaluate({ tool_name: "Bash", tool_input: { command: `rm -rf "${claudeDir}"` }, cwd: secRoot }, pgOpts));

  const wtClaudeMd = join(secRoot, "repo", ".claude", "worktrees", "feat-1", "CLAUDE.md");
  assert.equal(
    profileGuardEvaluate({ tool_name: "mcp__context-mode__ctx_execute", tool_input: { language: "python", code: `open("${wtClaudeMd}", "w").write("ok")` }, cwd: secRoot }, pgOpts),
    null,
  );

  const fakeBinDir = join(secRoot, "fakebin");
  mkdirSync(join(fakeBinDir, "bwrap"), { recursive: true });
  const socatFile = join(fakeBinDir, "socat");
  writeFileSync(socatFile, "#!/bin/sh\n");
  chmodSync(socatFile, 0o755);
  writeFileSync(
    settings,
    JSON.stringify({
      hooks: { PreToolUse: [{ hooks: {} }] },
      permissions: {
        allow: ["Bash(gh pr view *)", "Bash(git branch -d *)", "Bash(*git push*)", "Bash(/bin/sh:*)", "Bash(:*)"],
        deny: [...grantDenyRules(st), "Read(~/**)"],
      },
      sandbox: { enabled: true, allowUnsandboxedCommands: false },
    }),
  );
  writeFileSync(join(claudeDir, "settings.local.json"), JSON.stringify({ permissions: { defaultMode: "bypassPermissions" } }));
  const linuxFindings = auditHostSecurity({ gemini: join(secRoot, "no-gem"), t3Providers: join(secRoot, "no-t3"), claudeSettings: settings, platform: "linux", env: { PATH: fakeBinDir } });
  assert.ok(linuxFindings.some((f) => f.kind === "wildcard-bash-allow" && f.rule === "Bash(:*)"));
  const edgeScoped = linuxFindings.filter((f) => f.kind === "scoped-dangerous-bash-allow").map((f) => f.rule);
  assert.deepEqual(edgeScoped, ["Bash(*git push*)", "Bash(/bin/sh:*)"]);
  assert.ok(!linuxFindings.some((f) => f.kind === "sandbox-unsandboxed-retry-open"));
  assert.equal(linuxFindings.find((f) => f.kind === "sandbox-broad-read-deny-globs")?.count, 1);
  assert.deepEqual(linuxFindings.find((f) => f.kind === "sandbox-linux-deps-missing")?.missing, ["bwrap"]);
  assert.ok(linuxFindings.some((f) => f.kind === "bypass-without-sandbox" && f.path.endsWith("settings.local.json")));

  const darwinFindings = auditHostSecurity({ gemini: join(secRoot, "no-gem"), t3Providers: join(secRoot, "no-t3"), claudeSettings: settings, platform: "darwin", env: { PATH: fakeBinDir } });
  assert.ok(!darwinFindings.some((f) => f.kind === "sandbox-linux-deps-missing"));

  const badSettings = join(secRoot, "bad-settings.json");
  writeFileSync(badSettings, "{ invalid json");
  const badFindings = auditHostSecurity({ gemini: join(secRoot, "no-gem"), t3Providers: join(secRoot, "no-t3"), claudeSettings: badSettings, platform: "linux" });
  assert.ok(badFindings.some((f) => f.kind === "invalid-settings-json"));

  const origWrite = process.stdout.write.bind(process.stdout);
  let captured = "";
  process.stdout.write = (chunk) => {
    captured += String(chunk);
    return true;
  };
  try {
    runTedyCli(["doctor", "--security", "--json"], {
      ...process.env,
      PATH: fakeBinDir,
      TEDY_PROFILE_DIR: prof,
      TEDY_STATE_DIR: st,
      TEDY_CLAUDE_SETTINGS: settings,
      TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md",
      TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json",
      TEDY_CLAUDE_VERSION: "2.1.332",
      TEDY_GEMINI_DIR: join(secRoot, "no-gem"),
      TEDY_CODEX_DIR: join(secRoot, "no-codex"),
    });
  } finally {
    process.stdout.write = origWrite;
  }
  const parsedDoc = JSON.parse(captured);
  assert.deepEqual(parsedDoc.securityFindings.find((f) => f.kind === "sandbox-linux-deps-missing")?.missing, ["bwrap"]);
});
