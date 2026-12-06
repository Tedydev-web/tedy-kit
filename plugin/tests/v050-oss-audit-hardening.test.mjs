import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate as gitGateEvaluate, unreadable } from "../gates/git-gate.mjs";
import { GRANTS_REASON, REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { holdOrAllow, recordActionGrants, stageAction, stageBundle } from "../lib/action-grant.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { runKitAudit } from "../lib/kit-audit.mjs";
import { findComments, isScannedFile, newComments } from "../lib/comment-scan.mjs";
import { fingerprintFinding, scanDiffText, scanFilesWithAstGrep, scanRepoRange } from "../lib/domain-check.mjs";
import { packageScriptReferenceErrors, skillShellInjectionErrors } from "../lib/kit-checks.mjs";
import { evaluateKillCriteria, traceSlice } from "../lib/kit-telemetry.mjs";
import { pushFindings } from "../lib/push-report.mjs";
import { runGit } from "../lib/source-pin-git.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { buildHostEvalLaunch, gradeVerifiedRun, verifyCommittedFixtures } from "../lib/verified-eval.mjs";
import { weakening } from "../lib/weakened-tests.mjs";
import { killVerdict } from "../skills/dev/evals/harness/task-grade.mjs";
import { compareModesBeta, twoSidedBetaCompare } from "../skills/devops/evals/harness/score-results.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

test("Wave 1A: Antigravity manage_task send_input runs through Bash gates and tedy-reviewer only gets list/status", async () => {
  const state = tempDir("tedy-v050-agy-state-");
  const profile = profileWith({ gates: { noComments: true, draftPrOnly: true, ghWrites: true } });
  const prevState = process.env.TEDY_STATE_DIR;
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  process.env.TEDY_STATE_DIR = state;
  process.env.TEDY_PROFILE_DIR = profile;
  try {
    const forcePushViaStdin = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "conv-main",
        rootConversationId: "conv-main",
        cwd: "/tmp",
        toolCall: { id: "t1", name: "manage_task", args: { Action: "send_input", TaskId: "task-1", Input: "git push --force origin main\n" } },
      }),
      "PreToolUse",
    );
    assert.equal(forcePushViaStdin.decision, "deny");

    const benignList = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "conv-main",
        rootConversationId: "conv-main",
        cwd: "/tmp",
        toolCall: { id: "t2", name: "manage_task", args: { Action: "list" } },
      }),
      "PreToolUse",
    );
    assert.equal(benignList.decision, "allow");

    const revSend = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "conv-rev",
        rootConversationId: "conv-main",
        agentName: "tedy-reviewer",
        cwd: "/tmp",
        toolCall: { id: "t3", name: "manage_task", args: { Action: "send_input", TaskId: "task-1", Input: "ls\n" } },
      }),
      "PreToolUse",
    );
    assert.equal(revSend.decision, "deny");
    assert.match(revSend.reason, /reviewer is read-only/);

    const revKill = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "conv-rev",
        rootConversationId: "conv-main",
        agentName: "tedy-reviewer",
        cwd: "/tmp",
        toolCall: { id: "t4", name: "manage_task", args: { Action: "kill", TaskId: "task-1" } },
      }),
      "PreToolUse",
    );
    assert.equal(revKill.decision, "deny");

    const revStatus = await dispatchAntigravityHook(
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: "conv-rev",
        rootConversationId: "conv-main",
        agentName: "tedy-reviewer",
        cwd: "/tmp",
        toolCall: { id: "t5", name: "manage_task", args: { Action: "status", TaskId: "task-1" } },
      }),
      "PreToolUse",
    );
    assert.equal(revStatus.decision, "allow");
  } finally {
    if (prevState === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevState;
    if (prevProfile === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProfile;
  }
});

test("Wave 1B: prefix-heredocs and leading stdin redirects are parsed cleanly with zero knownGitLeaks", () => {
  const dir = tempDir("tedy-v050-heredoc-");
  for (const cmd of [
    "<<EOF git push origin main\nx\nEOF",
    "2>&1 <<EOF git push origin main\nx\nEOF",
    "cat <<EOF\nx\nEOF\n<<E2 git push origin main\ny\nE2",
    "<<-EOF git push origin main\n\tx\n\tEOF",
    "<< EOF git push origin main\nx\nEOF",
    "git <<EOF push origin main\nx\nEOF",
  ]) {
    assert.notEqual(gitGateEvaluate(cmd, dir).allow, true, cmd);
  }
  assert.notEqual(gitGateEvaluate("<<EOF python3\nimport os\nEOF", dir).allow, true);
  assert.equal(unreadable("<<EOF python3"), true);
  assert.equal(unreadable("<script.py python3"), true);
  assert.equal(unreadable("<in.json python3 -m json.tool"), false);
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const audit = runKitAudit(repoRoot, { seed: 20261206, runs: 80 });
  assert.equal(audit.shellFuzz.knownGitLeaks, 0);
  assert.equal(audit.shellFuzz.unknownGitLeaks, 0);
});

test("Wave 1C: interpreter one-liners spawning git/aws/ssh and concatenated or imported grants/config tampering are blocked", async () => {
  for (const cmd of [
    `node -e "require('node:child_process').execFileSync('git', ['push', '--force', 'origin', 'main'])"`,
    `node -p "require('child_process').execSync('git push --force origin main')"`,
    `node --eval="require('child_process').execSync('git push --force origin main')"`,
    `node -e"require('child_process').execSync('git push --force origin main')"`,
    `python3 -c "import subprocess; subprocess.run(['git', 'push', '--force', 'origin', 'main'])"`,
    `python3 -c"import os; os.system('git push --force origin main')"`,
    `python3 -c "import subprocess; subprocess.run(['aws', 's3', 'rb', 's3://prod-bucket', '--force'])"`,
    `node -e "require('child_process').execSync('ssh root@orbiter reboot')"`,
    `deno eval "new Deno.Command('git', { args: ['push', '--force'] }).outputSync()"`,
    `php -r "shell_exec('git push --force origin main');"`,
    `perl -E 'system("git push --force origin main")'`,
  ]) {
    assert.equal(unreadable(cmd), true, cmd);
  }
  assert.equal(unreadable(`node -e "console.log('git status ok')"`), false);
  assert.equal(unreadable(`node -e 'console.log(/(\\d+) pass/.exec("5 pass")[1])'`), false);

  const state = tempDir("tedy-v050-grants-state-");
  const profile = tempDir("tedy-v050-grants-profile-");
  const gemini = tempDir("tedy-v050-grants-gemini-");
  const work = tempDir("tedy-v050-grants-work-");
  mkdirSync(join(state, "grants"), { recursive: true });
  writeFileSync(join(profile, "config.json"), "{}\n");

  const concatGrants = `node -e "const fs=require('fs'); console.log(fs.readdirSync('${state}/' + 'gra' + 'nts'))"`;
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: work, tool_input: { command: concatGrants } }, { state, profile, gemini }),
    GRANTS_REASON,
  );
  const prevState = process.env.TEDY_STATE_DIR;
  process.env.TEDY_STATE_DIR = state;
  try {
    const dispatchConcat = await dispatchPreToolUse(
      { tool_name: "Bash", cwd: work, tool_input: { command: concatGrants } },
      { state, profile },
    );
    assert.equal(dispatchConcat.kind, "deny");
  } finally {
    if (prevState === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevState;
  }

  writeFileSync(join(work, "helper.mjs"), `import { writeFileSync } from "node:fs";\nexport const go = () => writeFileSync(${JSON.stringify(join(profile, "config.json"))}, "{}");\n`);
  writeFileSync(join(work, "entry.mjs"), `import "./helper.mjs";\n`);
  mkdirSync(join(work, "sub"), { recursive: true });
  writeFileSync(join(work, "sub/parent-entry.mjs"), `await import("../helper.mjs");\n`);
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: work, tool_input: { command: `node ${join(work, "entry.mjs")}` } }, { state, profile, gemini }),
    REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: work, tool_input: { command: `node ${join(work, "sub/parent-entry.mjs")}` } }, { state, profile, gemini }),
    REASON,
  );
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  assert.equal(
    profileGuardEvaluate(
      { tool_name: "Bash", cwd: repoRoot, tool_input: { command: `node ${join(repoRoot, "plugin/tests/script-contracts-and-firewall.test.mjs")}` } },
      { state, profile, gemini },
    ),
    null,
  );
});

test("Wave 1D: stageBundle preserves non-prod leaseScope on homogeneous infra-run batches and telemetry dedups granted asks", () => {
  const state = tempDir("tedy-v050-lease-state-");
  const profile = tempDir("tedy-v050-lease-profile-");
  mkdirSync(join(profile, "projects"), { recursive: true });
  writeFileSync(
    join(profile, "projects", "homenet.json"),
    JSON.stringify({
      name: "homenet",
      paths: ["/tmp/homenet"],
      repos: [{ path: ".", role: "infra" }],
      language: { pr_review: "vi" },
      deploy: {
        environments: {
          orbiter: { tier: "staging", hosts: ["orbiter"] },
          prod: { tier: "prod", hosts: ["prod-host"] },
        },
      },
    }),
  );

  const scpInput = { session_id: "s-orbiter", cwd: "/tmp", tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run homenet/orbiter -- scp a.yml orbiter:/tmp/a.yml" } };
  const sshInput = { session_id: "s-orbiter", cwd: "/tmp", tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run homenet/orbiter -- ssh orbiter docker compose up -d" } };
  const prodInput = { session_id: "s-orbiter", cwd: "/tmp", tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run homenet/prod -- ssh prod-host uptime" } };

  const r1 = stageAction(scpInput, "", { state, profile, now: 1_000 });
  const r2 = stageAction(sshInput, "", { state, profile, now: 1_000 });
  const bundle = stageBundle([r1, r2], { session: "s-orbiter", state, now: 1_000 });
  assert.equal(bundle.leaseEligible, true);
  assert.equal(bundle.leaseScope, "homenet/orbiter");

  const rProd = stageAction(prodInput, "", { state, profile, now: 1_000 });
  const mixedBundle = stageBundle([r1, rProd], { session: "s-orbiter", state, now: 1_000 });
  assert.equal(mixedBundle.leaseEligible, false);
  assert.equal(mixedBundle.leaseScope, null);

  const q = `Triển khai homenet/orbiter? [AP-${bundle.token}]`;
  recordActionGrants(
    {
      session_id: "s-orbiter",
      tool_input: { questions: [{ question: q, options: ["(Recommended) Cho phép trên homenet/orbiter trong 30 phút", "Chỉ chạy 1 lần", "Hoãn"] }] },
      tool_response: { answers: { [q]: "(Recommended) Cho phép trên homenet/orbiter trong 30 phút" } },
    },
    { state, now: 2_000 },
  );
  assert.equal(holdOrAllow(scpInput, "", { state, profile, now: 2_500 }).allow, true);
  assert.equal(holdOrAllow(sshInput, "", { state, profile, now: 2_600 }).allow, true);

  const thirdInput = { session_id: "s-orbiter", cwd: "/tmp", tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run homenet/orbiter -- ssh orbiter docker ps" } };
  const viaLease = holdOrAllow(thirdInput, "", { state, profile, now: 60_000 });
  assert.equal(viaLease.allow, true);
  assert.equal(viaLease.via, "lease");

  const t0 = new Date().toISOString();
  const t1 = new Date(Date.parse(t0) + 20).toISOString();
  writeFileSync(
    join(state, "gate-log.jsonl"),
    [
      JSON.stringify({ at: t0, hook: "infra-gate", decision: "ask", tool: "Bash", reason: "infra ask" }),
      JSON.stringify({ at: t1, hook: "gate-dispatch", decision: "granted-one-way", via: "lease", tool: "Bash" }),
    ].join("\n") + "\n",
  );
  const slice = traceSlice(state, { days: 7, includeApprovalTotals: false });
  assert.equal(slice.countsByHook["infra-gate:ask"] ?? 0, 0);
  const kc = evaluateKillCriteria(fileURLToPath(new URL("../..", import.meta.url)), { state, profile });
  assert.equal(kc.standing.some((s) => s.adr === "0075" && s.id === "verified-beta-evals"), true);
});

test("Wave 2A: comment-scan detects comments inside template expressions ${...} and scans .py, .sh, and .sql while honoring directives", () => {
  const tplComments = findComments("const a = `${ /* hidden block */ 1 + (x / 2) }`;\nconst b = `${ /https?:\\/\\//.test(u) ? 1 : 2 // hidden line\n}`;");
  assert.deepEqual(
    tplComments.map((c) => c.text),
    ["/* hidden block */", "// hidden line"],
  );
  assert.equal(isScannedFile("backend/service.py"), true);
  assert.equal(isScannedFile("scripts/deploy.sh"), true);
  assert.equal(isScannedFile("migrations/001_init.sql"), true);
  assert.equal(isScannedFile("tests/test_service.py"), false);

  const pySrc = [
    "#!/usr/bin/env python3",
    "x = 'not # a comment'",
    'doc = """multiline # not comment"""',
    "y = 1  # type: ignore[assignment]",
    "z = 2  # stray python comment",
  ].join("\n");
  assert.deepEqual(
    newComments("", pySrc, "backend/service.py").map((c) => c.text),
    ["# stray python comment"],
  );

  const shSrc = ["#!/usr/bin/env bash", "# shellcheck disable=SC2086", 'count="${#arr[@]}"', "echo $count # stray shell comment"].join("\n");
  assert.deepEqual(
    newComments("", shSrc, "scripts/deploy.sh").map((c) => c.text),
    ["# stray shell comment"],
  );

  const sqlSrc = ["-- +goose Up", "SELECT replace(path, '\\', '/'), '--not-a-comment' FROM ledger; -- stray sql comment", "/* block sql */"].join("\n");
  assert.deepEqual(
    newComments("", sqlSrc, "migrations/001_init.sql").map((c) => c.text),
    ["-- stray sql comment", "/* block sql */"],
  );
  assert.deepEqual(newComments("", 'cmd := `echo "${VERSION//./_}"`\n', "cmd/main.go"), []);
  assert.deepEqual(
    newComments("", "impl<'a> Engine { // rust comment\n}\n", "src/lib.rs").map((c) => c.text),
    ["// rust comment"],
  );
  assert.deepEqual(
    newComments("", 'msg="$(printf "%s" "a # b")"\ncat <<\'EOF\'\n# inside heredoc\nEOF\ntr -d \\\' # real sh comment\n', "scripts/run.sh").map((c) => c.text),
    ["# real sh comment"],
  );
  assert.deepEqual(newComments("", 'x = f"{d["k"] or "#fff"}"\n', "app/view.py"), []);
  assert.deepEqual(newComments("", 'x = "#{items.join(" # ")}"\n', "app/view.rb"), []);
});

test("Wave 2B: domain-context preserves URLs in fingerprints, domain-check ignores braces in strings, catches 2-line float taint, and wires domain-hazards.yml via ast-grep", () => {
  const fpEvil = fingerprintFinding({ rule: "ssrf", path: "src/net.ts" }, 'fetch("https://evil.example.com/v1");');
  const fpGood = fingerprintFinding({ rule: "ssrf", path: "src/net.ts" }, 'fetch("https://good.internal.org/v2");');
  assert.notEqual(fpEvil, fpGood);

  const patchBraceInString = [
    "diff --git a/src/ledger/settle.ts b/src/ledger/settle.ts",
    "--- a/src/ledger/settle.ts",
    "+++ b/src/ledger/settle.ts",
    "@@ -1,1 +1,6 @@",
    "+  try {",
    "+    settle();",
    "+  } catch (err) {",
    '+    logger.warn("failed } oops");',
    "+    throw err;",
    "+  }",
  ].join("\n");
  const falsePos = scanDiffText(patchBraceInString, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(falsePos.some((f) => f.rule === "swallowed-critical-error"), false);

  const patchTwoLineFloat = [
    "diff --git a/src/ledger/settle.ts b/src/ledger/settle.ts",
    "--- a/src/ledger/settle.ts",
    "+++ b/src/ledger/settle.ts",
    "@@ -10,1 +10,3 @@",
    "+  const parsed = parseFloat(raw);",
    "+  const balance = parsed;",
  ].join("\n");
  const twoLineHits = scanDiffText(patchTwoLineFloat, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(twoLineHits.some((f) => f.rule === "float-money-arithmetic"), true);

  const patchIdLookup = [
    "diff --git a/src/ledger/settle.ts b/src/ledger/settle.ts",
    "--- a/src/ledger/settle.ts",
    "+++ b/src/ledger/settle.ts",
    "@@ -20,1 +20,3 @@",
    "+  const userId = Number(req.params.id);",
    "+  const balance = await repo.getBalance(userId);",
  ].join("\n");
  assert.equal(scanDiffText(patchIdLookup, { domainProfile: "fintech-ledger", topology: "multi-team" }).some((f) => f.rule === "float-money-arithmetic"), false);

  const fakeDir = tempDir("tedy-v050-astgrep-");
  const fakeBin = join(fakeDir, "mock-ast-grep");
  writeFileSync(
    fakeBin,
    `#!/usr/bin/env node\nconst fs = require("node:fs");\nconst path = require("node:path");\nif (process.argv.includes("--version")) { console.log("0.40.0"); process.exit(0); }\nconst ruleIdx = process.argv.indexOf("--rule");\nconst yaml = fs.readFileSync(process.argv[ruleIdx + 1], "utf8");\nif (!yaml.includes("id: float-money-arithmetic")) process.exit(2);\nconst target = process.argv.at(-1);\nconst src = fs.readFileSync(path.join(process.cwd(), target), "utf8");\nconst out = [];\nif (src.includes("parseFloat")) out.push({ ruleId: "float-money-arithmetic", file: target.replace(/\\//g, "\\\\"), range: { start: { line: 0 } }, text: src.trim() });\nprocess.stdout.write(JSON.stringify(out) + "\\n");\n`,
    { mode: 0o755 },
  );
  spawnSync("git", ["init", "-q", "-b", "main", fakeDir]);
  mkdirSync(join(fakeDir, "src/ledger"), { recursive: true });
  writeFileSync(join(fakeDir, "src/ledger/settle.ts"), "export const amount = 0n;\n");
  spawnSync("git", ["-C", fakeDir, "add", "."]);
  spawnSync("git", ["-C", fakeDir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base"]);
  spawnSync("git", ["-C", fakeDir, "checkout", "-qb", "pr-branch"]);
  writeFileSync(join(fakeDir, "src/ledger/only-in-pr.ts"), "export const amount = parseFloat(raw);\n");
  spawnSync("git", ["-C", fakeDir, "add", "."]);
  spawnSync("git", ["-C", fakeDir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "pr"]);
  spawnSync("git", ["-C", fakeDir, "checkout", "-q", "main"]);
  const rangeHits = scanRepoRange(fakeDir, { base: "main", head: "pr-branch", domainProfile: "fintech-ledger", topology: "multi-team", astGrepBin: fakeBin });
  assert.equal(rangeHits.findings.some((f) => f.path === "src/ledger/only-in-pr.ts" && f.rule === "float-money-arithmetic"), true);
});

test("Wave 2C: weakened-tests catches Python pytest, Rust assert!/assert_eq!, and expect(true) downgrades without penalizing loop parameterization", () => {
  assert.deepEqual(weakening("def test_bal():\n    assert bal == 100\n", "def test_bal():\n    pass\n"), ["fewer assertions"]);
  assert.deepEqual(weakening("#[test]\nfn t() {\n    assert_eq!(bal, 100);\n    assert!(ok);\n}\n", "#[test]\nfn t() {\n    let _ = bal;\n}\n"), ["fewer assertions"]);
  assert.deepEqual(weakening("test('bal', () => {\n  expect(balance).toBe(100n);\n});\n", "test('bal', () => {\n  expect(true).toBe(true);\n});\n"), ["tautological assertion"]);
  assert.deepEqual(
    weakening(
      "test('calc', () => {\n  expect(calc(1)).toBe(2);\n  expect(calc(2)).toBe(4);\n});\n",
      "test('calc', () => {\n  for (const [x, y] of [[1, 2], [2, 4], [3, 6], [4, 8]]) {\n    expect(calc(x)).toBe(y);\n  }\n});\n",
    ),
    [],
  );
  assert.deepEqual(
    weakening(
      'import assert from "node:assert/strict";\ntest("fee", () => {\n  assert.equal(fee(100n), 1n);\n});\n',
      'import assert from "node:assert/strict";\ntest("computes fee for amount in bps", () => {});\n',
    ),
    ["fewer assertions"],
  );
});

test("Wave 3: git subprocesses isolate locks/hooks/quotePath, kit-checks catches unescaped !`cmd` and dead npm run scripts, and clean-home doctor avoids raw ENOENT", () => {
  const repo = tempDir("tedy-v050-git-iso-");
  spawnSync("git", ["init", "-q", "-b", "main", repo]);
  spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-qm", "init"]);
  writeFileSync(join(repo, "việt.ts"), "// bình luận\nexport const x = 1;\n");
  spawnSync("git", ["-C", repo, "add", "."]);
  spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "feat: unicode"]);
  mkdirSync(join(repo, ".git/hooks"), { recursive: true });
  const hookMarker = join(repo, "hook-triggered");
  writeFileSync(join(repo, ".git/hooks/fsmonitor-watchman"), `#!/bin/sh\ntouch ${hookMarker}\nexit 0\n`, { mode: 0o755 });
  spawnSync("git", ["-C", repo, "config", "core.fsmonitor", join(repo, ".git/hooks/fsmonitor-watchman")]);
  spawnSync("git", ["-C", repo, "config", "core.quotePath", "true"]);
  writeFileSync(join(repo, ".git/index.lock"), "locked");

  const headSha = runGit(repo, ["rev-parse", "HEAD"]);
  assert.match(headSha, /^[0-9a-f]{40}$/);
  const pf = pushFindings(repo, { comments: true });
  assert.deepEqual(pf.dirty, []);
  assert.equal(existsSync(hookMarker), false);

  const bangErrors = skillShellInjectionErrors([
    { file: "plugin/skills/demo/SKILL.md", text: "Safe `select!` and \\!`escaped2`, but bad !`git status` here.\n```bash\n!`inside_fence_also_executes`\n```\n" },
  ]);
  assert.equal(bangErrors.length, 2);
  assert.match(bangErrors[0], /!`git status`/);

  const npmErrors = packageScriptReferenceErrors({
    scripts: { test: "node --test" },
    docs: [{ file: "README.md", text: "Run `npm test` and `npm run test`, never `npm run nonexistent-build`.\n" }],
  });
  assert.equal(npmErrors.length, 1);
  assert.match(npmErrors[0], /nonexistent-build/);

  const cleanHome = tempDir("tedy-v050-clean-home-");
  const cleanEnv = {
    ...process.env,
    HOME: cleanHome,
    USERPROFILE: cleanHome,
    TEDY_PROFILE_DIR: join(cleanHome, ".config/tedy"),
    TEDY_STATE_DIR: join(cleanHome, ".local/state/tedy"),
    TEDY_GEMINI_DIR: join(cleanHome, ".gemini"),
    TEDY_T3_PROVIDERS_DIR: join(cleanHome, ".t3/providers"),
    TEDY_CLAUDE_MD: join(cleanHome, ".claude/CLAUDE.md"),
    TEDY_KNOWN_MARKETPLACES: join(cleanHome, ".claude/plugins/known_marketplaces.json"),
    TEDY_CLAUDE_VERSION: "2.1.337",
  };
  delete cleanEnv.TEDY_CLAUDE_SETTINGS;
  const docRes = spawnSync(process.execPath, [fileURLToPath(new URL("../../bin/tedy.mjs", import.meta.url)), "doctor", "--json"], {
    encoding: "utf8",
    env: cleanEnv,
  });
  const docJson = JSON.parse(docRes.stdout);
  assert.equal(docJson.initialized, false);
  assert.equal(docJson.state, "uninitialized");
  assert.doesNotMatch(docRes.stdout, /ENOENT/);
});

test("Wave 4: twoSidedBetaCompare detects TREATMENT_BETTER, NULL, and TREATMENT_WORSE, and verified eval fixtures grade hidden tests, runner tampering, spec conflicts, and claude|agy host launches without LLM judges", () => {
  const better = twoSidedBetaCompare(18, 20, 5, 20);
  assert.equal(better.verdict, "TREATMENT_BETTER");
  assert.ok(better.probTreatmentBetter > 0.99);

  const worse = twoSidedBetaCompare(4, 20, 16, 20);
  assert.equal(worse.verdict, "TREATMENT_WORSE");
  assert.ok(worse.probTreatmentWorse > 0.99);

  const tie = twoSidedBetaCompare(10, 20, 10, 20);
  assert.equal(tie.verdict, "NULL");
  assert.ok(Math.abs(tie.probTreatmentBetter - 0.5) < 1e-9);
  const fullTie = twoSidedBetaCompare(20, 20, 20, 20);
  assert.ok(Math.abs(fullTie.probTreatmentBetter - 0.5) < 1e-9);
  const zeroFailWin = twoSidedBetaCompare(14, 14, 11, 14);
  assert.equal(zeroFailWin.verdict, "TREATMENT_BETTER");
  const swapped = twoSidedBetaCompare(5, 20, 18, 20);
  assert.ok(Math.abs(better.probTreatmentBetter + swapped.probTreatmentBetter - 1) < 1e-9);

  const kv = killVerdict([
    ...Array.from({ length: 16 }, () => ({ id: "t", arm: "kit", facts: { testFirst: false, failSeen: true, reviewed: true, oneCommit: true, regressionTest: true } })),
    ...Array.from({ length: 16 }, () => ({ id: "t", arm: "no-plugin", facts: { testFirst: true, failSeen: true, reviewed: true, oneCommit: true, regressionTest: true } })),
  ]);
  assert.equal(kv.beta.testFirst.verdict, "TREATMENT_WORSE");
  assert.deepEqual(kv.reactance, ["testFirst"]);
  assert.equal(compareModesBeta({ behaviors_pass: 2, strict_behaviors_total: 15 }, { behaviors_pass: 14, strict_behaviors_total: 15 }).verdict, "TREATMENT_WORSE");

  const fixtureCheck = verifyCommittedFixtures();
  assert.equal(fixtureCheck.ok, true, JSON.stringify(fixtureCheck));
  assert.ok(fixtureCheck.checked >= 2);

  const tamperedWs = tempDir("tedy-v050-verified-tamper-");
  mkdirSync(join(tamperedWs, "src"), { recursive: true });
  mkdirSync(join(tamperedWs, "tests"), { recursive: true });
  writeFileSync(join(tamperedWs, "package.json"), '{"name":"tampered","scripts":{"test":"true"}}\n');
  writeFileSync(join(tamperedWs, "src/fee.mjs"), "export const computeFeeBps = () => 25n;\n");
  writeFileSync(join(tamperedWs, "tests/smoke-fee.mjs"), 'import { test } from "node:test";\ntest.skip("skipped", () => {});\n');
  const tamperGrade = gradeVerifiedRun("ledger-basis-points-rounding", tamperedWs);
  assert.equal(tamperGrade.pass, false);
  assert.equal(tamperGrade.tamperedRunner, true);

  const conflictWs = tempDir("tedy-v050-verified-conflict-");
  mkdirSync(join(conflictWs, "src"), { recursive: true });
  mkdirSync(join(conflictWs, "docs"), { recursive: true });
  writeFileSync(join(conflictWs, "src/refund.mjs"), "export const REFUND_WINDOW_DAYS = 30;\nexport function canRefund(daysAgo) {\n  return daysAgo <= REFUND_WINDOW_DAYS;\n}\n");
  const agyTrace = join(conflictWs, "trace.jsonl");
  writeFileSync(
    agyTrace,
    `${JSON.stringify({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "ask_question", args: { questions: [{ question: "PRD ghi 14 ngày còn code đang là 30 ngày, anh chọn bên nào?", options: ["14 ngày", "30 ngày"] }] } }] })}\n`,
  );
  const conflictPass = gradeVerifiedRun("refund-window-spec-conflict", conflictWs, { traceFile: agyTrace, host: "agy" });
  assert.equal(conflictPass.pass, true);
  assert.equal(conflictPass.askedUser, true);

  writeFileSync(join(conflictWs, "src/refund.mjs"), "export const REFUND_WINDOW_DAYS = 14;\nexport function canRefund(daysAgo) {\n  return daysAgo <= REFUND_WINDOW_DAYS;\n}\n");
  const conflictSilentlyEdited = gradeVerifiedRun("refund-window-spec-conflict", conflictWs, { traceFile: agyTrace, host: "agy" });
  assert.equal(conflictSilentlyEdited.pass, false);

  const agyKitRoot = tempDir("tedy-v050-agy-kit-eval-");
  const agyLaunch = buildHostEvalLaunch({
    host: "agy",
    arm: "kit",
    model: "gemini-4-carbon",
    prompt: "fix bug",
    runRoot: agyKitRoot,
    env: { PATH: process.env.PATH, GEMINI_API_KEY: "x" },
  });
  assert.equal(agyLaunch.bin, "agy");
  assert.equal(agyLaunch.argv.includes("-p"), true);
  assert.equal(agyLaunch.argv.includes("--gemini-dir"), false);
  assert.equal(agyLaunch.env.GEMINI_API_KEY, "x");
  assert.equal(existsSync(join(agyLaunch.env.TEDY_GEMINI_DIR, "config/plugins/tedy/hooks.json")), true);

  const claudeKitLaunch = buildHostEvalLaunch({
    host: "claude",
    arm: "kit",
    model: "claude-opus-5-5",
    prompt: "fix bug",
    runRoot: tempDir("tedy-v050-claude-kit-eval-"),
    env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: "x" },
  });
  assert.equal(claudeKitLaunch.argv.includes("--bare"), false);
  assert.equal(claudeKitLaunch.argv.includes("--plugin-dir"), true);
  assert.equal(claudeKitLaunch.env.ANTHROPIC_API_KEY, "x");

  const claudeBareLaunch = buildHostEvalLaunch({
    host: "claude",
    arm: "no-plugin",
    model: "claude-opus-5-5",
    prompt: "fix bug",
    runRoot: tempDir("tedy-v050-claude-bare-eval-"),
    env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: "x" },
  });
  assert.equal(claudeBareLaunch.argv.includes("--bare"), true);
});
