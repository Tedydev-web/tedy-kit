import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate as firewallEvaluate } from "../gates/context-firewall-gate.mjs";
import { evaluate as gitGateEvaluate } from "../gates/git-gate.mjs";
import { AGY_SETTINGS_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import {
  LINEAGE_ENV,
  consumeActionGrant,
  describeOneWayDoor,
  recordActionGrants,
  revokeSessionGrants,
  stageAction,
  userTurnAuthorized,
} from "../lib/action-grant.mjs";
import { dispatchAntigravityHook, dispatchWithTimeout, isT3Host } from "../lib/antigravity-hook.mjs";
import { redact, send } from "../lib/api-request.mjs";
import { findComments } from "../lib/comment-scan.mjs";
import { scanDiffText } from "../lib/domain-check.mjs";
import { buildIsolatedSmokeEnv } from "../lib/dual-host-smoke.mjs";
import { normalizeTranscriptEntries, redactValue, spillHookOutput } from "../lib/hook-io.mjs";
import { docReferenceErrors, livingSpecCoverageErrors, skillDescriptionErrors } from "../lib/kit-checks.mjs";
import { shortestDirectedCycle } from "../lib/kit-graph.mjs";
import { renderKitMapHtml } from "../lib/kit-graph-html.mjs";
import { worktreeIssues } from "../lib/pending.mjs";
import { envNames, formatEnvNames, isPublicClientSecret } from "../lib/pr-env-names.mjs";
import { scanText, secretShaped } from "../lib/public-scan.mjs";
import { runBatch } from "../lib/publish-batch.mjs";
import { pushFindings, revokeOnBatchFailure } from "../lib/push-report.mjs";
import { releaseProblems, rollback } from "../lib/release.mjs";
import { scrubGitEnv } from "../lib/safe-git-env.mjs";
import { decideNudge } from "../lib/session-hooks.mjs";
import { renderDecisionCanvasHtml } from "../lib/studio-render.mjs";
import { computeWcagContrast, auditHtmlFile, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { collapseDisplayPadding } from "../lib/unicode-safety.mjs";
import { newSuppressionPragmas } from "../lib/weakened-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

function initGitRepo(prefix) {
  const dir = tempDir(prefix);
  const git = (...args) => execFileSync("git", ["-C", dir, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  return { dir, git };
}

test("Track 1 Step 1: source-tokens lexer fixes all 5 regex-vs-division bugs and Rust SAFETY directive; domain-check diff header, weakened-tests pragmas, WCAG contrast/DOM, and pr-env-names secrets", async () => {
  assert.deepEqual(
    findComments("if (cond) /[//]/; // after-if\n", "a.ts").map((c) => c.text),
    ["// after-if"],
  );
  assert.deepEqual(
    findComments("{ } /a/*b/; // after-block\n", "a.ts").map((c) => c.text),
    ["// after-block"],
  );
  assert.deepEqual(
    findComments("const n = x++ / 2; // postfix-inc\n", "a.ts").map((c) => c.text),
    ["// postfix-inc"],
  );
  assert.deepEqual(
    findComments("const n = val! / 2; // ts-nonnull\n", "a.ts").map((c) => c.text),
    ["// ts-nonnull"],
  );
  assert.deepEqual(
    findComments("const n = row.return / 2; // prop-keyword\n", "a.ts").map((c) => c.text),
    ["// prop-keyword"],
  );
  assert.deepEqual(
    findComments("const n = row?.return / 2; // opt-chain\n", "a.ts").map((c) => c.text),
    ["// opt-chain"],
  );
  assert.deepEqual(findComments("// SAFETY: ptr is non-null and aligned\nunsafe { *ptr }\n", "src/lib.rs"), []);
  assert.deepEqual(
    findComments("// SAFETY: not exempt in ts\nconst x = 1;\n", "src/app.ts").map((c) => c.text),
    ["// SAFETY: not exempt in ts"],
  );

  const sqlPatch = [
    "diff --git a/migrations/001.sql b/migrations/001.sql",
    "--- a/migrations/001.sql",
    "+++ b/migrations/001.sql",
    "@@ -1,3 +1,3 @@",
    "--- old sql comment line",
    "+++ weird line",
    "+ALTER TABLE ledger_entries DROP COLUMN fee;",
  ].join("\n");
  const sqlFindings = scanDiffText(sqlPatch, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(sqlFindings.length, 1);
  assert.equal(sqlFindings[0].path, "migrations/001.sql");
  assert.equal(sqlFindings[0].rule, "destructive-migration-ddl");

  const pragmas = newSuppressionPragmas(
    "export const a = 1;\n",
    [
      "/* istanbul ignore next */",
      "// Stryker disable all",
      "// nosemgrep: rule.id",
      "// gitleaks:allow",
      "export const a = 1;",
    ].join("\n"),
    "src/a.ts",
  );
  assert.ok(pragmas.includes("coverage-suppression"));
  assert.ok(pragmas.includes("mutation-suppression"));
  assert.ok(pragmas.includes("security-scan-suppression"));

  const borderline = computeWcagContrast([118, 118, 118, 1], [255, 255, 255, 1]);
  assert.ok(borderline > 4.5);
  const sub45 = computeWcagContrast([119, 119, 119, 1], [255, 255, 255, 1]);
  assert.ok(sub45 < 4.5, `expected unrounded contrast < 4.5, got ${sub45}`);

  const chromeBin = findChromeBinary();
  if (chromeBin) {
    const dir = tempDir("tedy-wcag22-");
    const badHtml = join(dir, "a11y.html");
    writeFileSync(
      badHtml,
      `<!DOCTYPE html><html><head><style>
        body { margin: 0; background: #fff; color: #111; }
        .borderline { color: rgb(119, 119, 119); font-size: 14px; }
        button { width: 32px; height: 32px; }
      </style></head><body>
        <p class="borderline">Borderline 4.48 contrast</p>
        <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">
        <button type="button" tabindex="3"></button>
      </body></html>`,
    );
    const report = await auditHtmlFile(badHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800 });
    assert.equal(report.ok, false);
    const kinds = new Set(report.issues.map((i) => i.kind));
    assert.ok(kinds.has("missing-html-lang"), JSON.stringify(report.issues));
    assert.ok(kinds.has("missing-img-alt"), JSON.stringify(report.issues));
    assert.ok(kinds.has("unlabeled-control"), JSON.stringify(report.issues));
    assert.ok(kinds.has("positive-tabindex"), JSON.stringify(report.issues));
    assert.ok(kinds.has("low-contrast"), JSON.stringify(report.issues));
  }

  assert.equal(isPublicClientSecret("NEXT_PUBLIC_STRIPE_SECRET_KEY"), true);
  assert.equal(isPublicClientSecret("VITE_DATABASE_URL"), true);
  assert.equal(isPublicClientSecret("REACT_APP_API_KEY"), true);
  assert.equal(isPublicClientSecret("VITE_API_URL"), false);

  const { dir: envRepo, git: envGit } = initGitRepo("tedy-env-track1-");
  mkdirSync(join(envRepo, "web/src"), { recursive: true });
  writeFileSync(join(envRepo, "web/.env.example"), "NEXT_PUBLIC_API_URL=\n");
  writeFileSync(join(envRepo, "web/src/app.ts"), "export const a = process.env.NEXT_PUBLIC_API_URL;\n");
  envGit("add", ".");
  envGit("commit", "-q", "-m", "init");
  envGit("checkout", "-q", "-b", "pr");
  writeFileSync(
    join(envRepo, "web/src/app.ts"),
    [
      "const { NEXT_PUBLIC_JWT_SECRET, DESTRUCTURED_KEY: dk = 'x' } = process.env;",
      "process.env.WRITE_ONLY_FLAG = '1';",
      "// process.env.COMMENTED_OUT_KEY",
      "export const out = [NEXT_PUBLIC_JWT_SECRET, dk];",
    ].join("\n"),
  );
  envGit("add", ".");
  envGit("commit", "-q", "-m", "feat: env");
  const envRes = envNames(envRepo, "main", "pr");
  const webScope = envRes.scopes.find((s) => s.folder === "web");
  assert.ok(webScope.newReads.includes("DESTRUCTURED_KEY"));
  assert.ok(webScope.newReads.includes("NEXT_PUBLIC_JWT_SECRET"));
  assert.equal(webScope.newReads.includes("WRITE_ONLY_FLAG"), false);
  assert.equal(webScope.newReads.includes("COMMENTED_OUT_KEY"), false);
  assert.equal(webScope.publicSecrets.some((s) => s.name === "NEXT_PUBLIC_JWT_SECRET"), true);
  assert.match(formatEnvNames(envRes), /client-public prefix on secret-like name \(security\): NEXT_PUBLIC_JWT_SECRET/);
});

test("Track 1 Step 2: expanded token shapes, linear PEM 2-end walker, ANSI/ZW shadow-copy & 2-pass redaction, cross-origin redirect auth strip, recursive logGate, /dev & /proc firewall, and JSON script escaping", async () => {
  const tokens = [
    ["telegram", `123456789:AA${"AbCdEfGhIjKlMnOpQrStUvWxYz0123456"}`],
    ["stripe-live", `sk_live_${"9a8b7c6d5e4f3a2b1c0d9e8f"}`],
    ["stripe-rk", `rk_live_${"1a2b3c4d5e6f7a8b9c0d1e2f"}`],
    ["sendgrid", `SG.${"aB1cD2eF3gH4iJ5kL6mN7o"}.${"pQ8rS9tU0vW1xY2zA3bC4dE5"}`],
    ["pypi", `pypi-${"AgEIcHlwaS5vcmcCJGY1234567890abcd"}`],
    ["docker", `dckr_pat_${"AbCdEfGhIjKlMnOpQrStUvWx"}`],
    ["digitalocean", `dop_v1_${"a1b2c3d4".repeat(8)}`],
    ["slack-hook", `https://hooks.slack.com/services/T12345678/B12345678/${"AbCdEfGhIjKlMnOpQrStUvWx"}`],
    ["discord-bot", `M${"aBcDeFgHiJkLmNoPqRsTuVwXy"}.${"AbCdEf"}.${"0123456789abcdefGHIJKLMNOPQRS"}`],
  ];
  for (const [label, tok] of tokens) {
    const out = redact(`leak ${tok} end`);
    assert.equal(out.includes(tok), false, `${label} should be redacted: ${out}`);
  }

  const loneBegin = `header\n-----BEGIN RSA ${"PRIVATE KEY"}-----\n${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=".repeat(1)}\nsafe trailing line`;
  const loneBeginOut = redact(loneBegin);
  assert.ok(loneBeginOut.includes("safe trailing line"), `lone BEGIN must not wipe to EOF: ${loneBeginOut}`);
  assert.equal(loneBeginOut.includes("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="), false);

  const endOnly = `prefix\n${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="}\n-----END RSA ${"PRIVATE KEY"}-----\nafter`;
  const endOnlyOut = redact(endOnly);
  assert.equal(endOnlyOut.includes("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="), false);
  assert.ok(endOnlyOut.includes("prefix") && endOnlyOut.includes("after"));
  assert.ok(scanText("tail.txt", `-----END EC ${"PRIVATE KEY"}-----\n`, []).some((h) => h.rule === "secret"));

  const splitAnsi = `ghp_\x1b[31m${"abcdefghij0123456789klmnop"}\x1b[0m`;
  const splitZw = `ghp_\u200B${"abcdefghij0123456789klmnop"}`;
  assert.equal(redact(splitAnsi).includes("abcdefghij0123456789"), false);
  assert.equal(redact(splitZw).includes("abcdefghij0123456789"), false);

  const twoPass = redact("password=CustomSecretValue99 then echoed CustomSecretValue99 again");
  assert.equal(twoPass.includes("CustomSecretValue99"), false);

  const padded = collapseDisplayPadding(`approve${" ".repeat(40)}hidden\n\n\n\n\nline2`);
  assert.match(padded, /\[collapsed padding\]/);
  assert.match(padded, /\[collapsed blank lines\]/);

  const seenHeaders = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seenHeaders.push({ url: String(url), headers: init.headers });
    if (String(url).startsWith("https://origin-a.example/")) {
      return new Response("", { status: 302, headers: { location: "https://origin-b.example/final" } });
    }
    return new Response('{"ok":true}', { status: 200 });
  };
  try {
    const res = await send("https://origin-a.example/start", {
      method: "GET",
      headers: { Authorization: "Bearer secret-tok", "X-Figma-Token": "fig-tok", Accept: "application/json" },
    });
    assert.equal(res.response.status, 200);
    assert.equal(seenHeaders.length, 2);
    assert.equal(seenHeaders[1].headers.Authorization, undefined);
    assert.equal(seenHeaders[1].headers["X-Figma-Token"], undefined);
    assert.equal(seenHeaders[1].headers.Accept, "application/json");
  } finally {
    globalThis.fetch = origFetch;
  }

  const apId = `AP-${"deadbeef"}`;
  const nestedRedacted = redactValue({
    token: apId,
    nested: { authorization: "raw-secret", items: [`ghp_${"a".repeat(28)}`] },
  });
  assert.equal(nestedRedacted.token, apId);
  assert.equal(nestedRedacted.nested.authorization, "***");
  assert.equal(nestedRedacted.nested.items[0], "***");

  const spillState = tempDir("tedy-spill-");
  const bigOut = `${"x".repeat(12_000)} ghp_${"z".repeat(28)}`;
  const spilled = spillHookOutput(bigOut, { stateDir: spillState });
  assert.equal(spilled.spilled, true);
  assert.ok(spilled.text.length <= 10_000);
  assert.ok(existsSync(spilled.path));
  assert.equal(readFileSync(spilled.path, "utf8").includes(`ghp_${"z".repeat(28)}`), false);
  assert.equal(statSync(spilled.path).mode & 0o777, 0o600);

  assert.match(String(firewallEvaluate({ tool_name: "Read", cwd: REPO, tool_input: { file_path: "/dev/zero" } })), /virtual kernel path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Read", cwd: REPO, tool_input: { file_path: "/proc/self/environ" } })), /virtual kernel path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "cat /dev/zero" } })), /virtual path|special device/);
  const symDir = tempDir("tedy-sym-fw-");
  symlinkSync("/dev/zero", join(symDir, "innocent.txt"));
  assert.match(String(firewallEvaluate({ tool_name: "Read", cwd: symDir, tool_input: { file_path: "innocent.txt" } })), /virtual kernel path|special device/);

  const canvasHtml = renderDecisionCanvasHtml({ title: "T", sourcePath: "p.md", markdown: "line\u2028break\u2029here </script>" });
  assert.equal(canvasHtml.includes("\u2028"), false);
  assert.equal(canvasHtml.includes("\u2029"), false);
  const mapHtml = renderKitMapHtml({ adrs: [{ id: "0001", authority: "governing", title: "a\u2028b\u2029</script>", livePaths: [], historicalPaths: [], decisionBullets: [], governingHeads: [], predecessors: [], successors: [], statusLine: "" }], surfaceOverlaps: {}, moduleEdges: [] }, { skills: [], gates: [], clis: [], specs: [], hosts: { claude: {}, antigravity: {} } });
  assert.equal(mapHtml.includes("\u2028"), false);
  assert.equal(mapHtml.includes("\u2029"), false);
});

test("Track 1 Step 3: git-gate dirty-tree guard & --no-dry-run, reviewer-gate --textconv, profile-guard trustedKit, sticky failure_seen & TEDY_TURN_LINEAGE, deep worktree checks, NUL push-report, timeout & isT3Host", async () => {
  const { dir: dirtyRepo, git: dGit } = initGitRepo("tedy-dirty-gate-");
  writeFileSync(join(dirtyRepo, "app.ts"), "export const x = 1;\n");
  dGit("add", ".");
  dGit("commit", "-q", "-m", "init");

  assert.equal(gitGateEvaluate("git reset --hard", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git checkout -- app.ts", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git restore app.ts", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git clean -fd", dirtyRepo).allow, true);

  writeFileSync(join(dirtyRepo, "app.ts"), "export const x = 2;\n");
  writeFileSync(join(dirtyRepo, "untracked.txt"), "draft\n");
  assert.equal(gitGateEvaluate("git reset --hard", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git checkout -- app.ts", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git restore app.ts", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git restore --staged app.ts", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git clean -fd", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git clean -fd -n", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git clean -fd -n --no-dry-run", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git worktree prune -n", dirtyRepo).allow, true);
  assert.equal(gitGateEvaluate("git worktree prune -n --no-dry-run", dirtyRepo).ask, true);

  assert.equal(reviewerVerdict("git diff --textconv HEAD~1", dirtyRepo).decision, "deny");
  assert.equal(reviewerVerdict("git log --no-textconv -1", dirtyRepo).decision, "allow");
  assert.equal(reviewerVerdict("git -C", dirtyRepo).decision, "deny");

  const wsParent = resolve(REPO, "..");
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: wsParent,
      tool_input: { command: `node ${join(REPO, "plugin/scripts/dual-host-smoke.mjs")} check --no-bins` },
    }),
    null,
  );
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: `node ${join(REPO, "bin/tedy.mjs")} sync --check` },
    }),
    null,
  );
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: `node ${join(REPO, "bin/tedy.mjs")} sync` },
    }),
    AGY_SETTINGS_REASON,
  );

  const grantState = tempDir("tedy-grant-lineage-");
  const txFile = join(grantState, "tx.jsonl");
  writeFileSync(txFile, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "merge PR #42" } })}\n`);
  const mergeInput = { session_id: "s-lin", cwd: REPO, transcript_path: txFile, tool_name: "Bash", tool_input: { command: "gh pr merge 42 --squash" } };
  assert.equal(userTurnAuthorized(mergeInput, { state: grantState, env: { [LINEAGE_ENV]: "publish-batch" } }), null);
  assert.equal(userTurnAuthorized(mergeInput, { state: grantState, env: {} })?.allow, true);

  const paddedDesc = describeOneWayDoor(mergeInput, `ok${" ".repeat(40)}tail`);
  assert.equal(paddedDesc.summary.includes("   "), false);

  const batchState = tempDir("tedy-batch-fail-");
  const secondCmd = { session_id: "s-bat", cwd: REPO, tool_name: "Bash", tool_input: { command: "git push origin main" } };
  const staged = stageAction(secondCmd, "push main", { state: batchState });
  recordActionGrants(
    {
      session_id: "s-bat",
      tool_input: { questions: [{ question: `Push [AP-${staged.token}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
      tool_response: { answers: { [`Push [AP-${staged.token}]?`]: "Approve (Recommended)" } },
    },
    { state: batchState },
  );
  const fakeScripts = tempDir("tedy-fake-scripts-");
  writeFileSync(join(fakeScripts, "fail-writer.mjs"), "process.exit(1);\n");
  writeFileSync(join(fakeScripts, "ok-writer.mjs"), "process.exit(0);\n");
  let batchLog = "";
  const rc = runBatch(
    [["fail-writer.mjs", "post"], ["ok-writer.mjs", "post"]],
    {
      shows: "sum",
      summary: "sum",
      scriptsDir: fakeScripts,
      out: { write: (s) => { batchLog += s; } },
      state: batchState,
      session: "s-bat",
    },
  );
  assert.equal(rc, 1);
  assert.match(batchLog, /failure_seen/);
  assert.equal(consumeActionGrant(secondCmd, { state: batchState }), null);
  assert.equal(revokeSessionGrants("s-bat", { state: batchState }), 0);

  const { dir: wtMain, git: wtGit } = initGitRepo("tedy-wt-audit-");
  writeFileSync(join(wtMain, "tracked file.txt"), "v1\n");
  wtGit("add", ".");
  wtGit("commit", "-q", "-m", "init");
  const wtLinked = join(tempDir("tedy-wt-link-"), "linked");
  wtGit("worktree", "add", "-q", "--detach", wtLinked, "HEAD");
  execFileSync("git", ["-C", wtLinked, ...IDENTITY, "commit", "-q", "--allow-empty", "-m", "orphan commit"]);
  execFileSync("git", ["-C", wtLinked, "update-index", "--skip-worktree", "tracked file.txt"]);
  writeFileSync(join(wtLinked, "tracked file.txt"), "drifted\n");
  const autostashPath = resolve(wtLinked, execFileSync("git", ["-C", wtLinked, "rev-parse", "--git-path", "MERGE_AUTOSTASH"], { encoding: "utf8" }).trim());
  writeFileSync(autostashPath, "deadbeef\n");
  const wtIssues = worktreeIssues(wtMain);
  assert.equal(wtIssues.length, 1);
  assert.match(wtIssues[0], /hidden skip-worktree\/assume-unchanged drift/);
  assert.match(wtIssues[0], /unapplied MERGE_AUTOSTASH/);
  assert.match(wtIssues[0], /1 reflog_only commit/);

  const pushFindingsRes = pushFindings(wtLinked, { comments: false });
  assert.ok(pushFindingsRes.dirty.some((line) => line.includes("tracked file.txt")));

  const scrubbed = scrubGitEnv({ PATH: "/bin", GIT_DIR: "/evil", GIT_CONFIG_KEY_0: "a", GH_HOST: "evil.host", KEEP_ME: "1" });
  assert.equal(scrubbed.GIT_DIR, undefined);
  assert.equal(scrubbed.GIT_CONFIG_KEY_0, undefined);
  assert.equal(scrubbed.GH_HOST, undefined);
  assert.equal(scrubbed.GIT_OPTIONAL_LOCKS, "0");
  assert.equal(scrubbed.KEEP_ME, "1");

  const smokeEnv = buildIsolatedSmokeEnv({ TEDY_STATE_DIR: "/tmp/s" }, { PATH: "/bin", TEDY_TURN_LINEAGE: "bad", GIT_DIR: "/bad", GH_HOST: "bad" });
  assert.equal(smokeEnv.TEDY_TURN_LINEAGE, undefined);
  assert.equal(smokeEnv.GIT_DIR, undefined);
  assert.equal(smokeEnv.GH_HOST, undefined);
  assert.equal(smokeEnv.TEDY_STATE_DIR, "/tmp/s");

  const timedOut = await dispatchWithTimeout("{}", "PreToolUse", {
    timeoutMs: 20,
    dispatch: () => new Promise(() => {}),
  });
  assert.equal(timedOut.decision, "deny");
  assert.match(timedOut.reason, /timed out/);

  const agyHookScript = join(REPO, "plugin/scripts/antigravity-hook.mjs");
  const overCap = spawnSync(process.execPath, [agyHookScript, "PreToolUse"], {
    input: `${"a".repeat(1_048_600)}`,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-cap-state-") },
  });
  assert.equal(overCap.status, 0);
  assert.equal(JSON.parse(overCap.stdout).decision, "deny");
  assert.match(JSON.parse(overCap.stdout).reason, /1 MiB/);

  assert.equal(isT3Host({ T3CODE_HOME: "/tmp/.t3" }), true);
  assert.equal(isT3Host({ ANTIGRAVITY_CONFIG_DIR: "/u/.t3/userdata/providers/antigravity/x/config" }), true);
  assert.equal(isT3Host({ PATH: "/usr/bin" }), false);

  const norm = normalizeTranscriptEntries([
    { source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-07T00:00:00Z", content: "" },
    { source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-07T00:00:01Z", content: "Done." },
    { source: "MODEL", type: "PLANNER_RESPONSE", created_at: "2026-12-07T00:00:02Z", content: "Done." },
  ]);
  assert.equal(norm.length, 1);
  assert.equal(norm[0].message.content[0].text, "Done.");

  assert.equal(
    decideNudge(
      [
        { type: "user", entrypoint: "cli", message: { content: "check" } },
        { type: "assistant", entrypoint: "cli", message: { content: [{ type: "thinking", thinking: "should I ask?" }] } },
      ],
      false,
    ).nudge,
    false,
  );
  assert.equal(
    decideNudge(
      [{ type: "user", entrypoint: "cli", message: { content: "check" } }],
      false,
      "Done cleanly.\nShell cwd was reset to /tmp/where?",
    ).nudge,
    false,
  );
});

test("Track 1 Step 4: shortestDirectedCycle BFS witness, doc #heading anchors, bidirectional livingSpecCoverageErrors, strict release re-tag & single-tag rollback, and review/workflow docs", () => {
  const cycle = shortestDirectedCycle(
    ["a.mjs", "b.mjs", "c.mjs", "d.mjs"],
    [
      { from: "a.mjs", to: "b.mjs", kind: "imports" },
      { from: "b.mjs", to: "a.mjs", kind: "imports" },
      { from: "b.mjs", to: "c.mjs", kind: "imports" },
      { from: "c.mjs", to: "d.mjs", kind: "imports" },
      { from: "d.mjs", to: "a.mjs", kind: "imports" },
    ],
  );
  assert.deepEqual(cycle, ["a.mjs", "b.mjs", "a.mjs"]);

  const docFiles = {
    "README.md": "See [ok](docs/g.md#real-heading) and [bad](docs/g.md#missing-anchor) and [self](#also-missing).\n",
    "docs/g.md": "# Real Heading\n\nBody.\n",
  };
  const docErrs = docReferenceErrors({ files: ["README.md", "docs/g.md"], read: (f) => docFiles[f], exists: (f) => f in docFiles });
  assert.equal(docErrs.length, 2);
  assert.ok(docErrs.some((e) => e.includes("#missing-anchor")));
  assert.ok(docErrs.some((e) => e.includes("#also-missing")));

  const specErrs = livingSpecCoverageErrors(
    { skills: [{ id: "dev", path: "plugin/skills/dev/SKILL.md" }], gates: [], agents: [], clis: [], hooks: [], trackers: ["github"], deployers: ["amplify-pointer"] },
    [{ rel: "docs/specs/x.md", text: "Uses `plugin/skills/dev/SKILL.md` and stale `plugin/skills/ghost/SKILL.md` and `plugin/deployers/gone/`.\n" }],
  );
  assert.ok(specErrs.some((e) => e.includes("plugin/skills/ghost/SKILL.md")));
  assert.ok(specErrs.some((e) => e.includes("plugin/deployers/gone/")));

  assert.equal(skillDescriptionErrors([{ name: "x", text: "---\nname: x\ndescription: Does stuff.\n---\n" }]).length, 2);

  const { dir: relRepo, git: rGit } = initGitRepo("tedy-rel-retag-");
  mkdirSync(join(relRepo, "plugin/.claude-plugin"), { recursive: true });
  writeFileSync(join(relRepo, "plugin/.claude-plugin/plugin.json"), JSON.stringify({ name: "tedy", version: "1.2.3" }));
  rGit("add", ".");
  rGit("commit", "-q", "-m", "init");
  rGit("tag", "-a", "v1.2.3", "-m", "v1.2.3");
  const denyFile = join(tempDir("tedy-rel-deny-"), "public-denylist.txt");
  writeFileSync(denyFile, "");
  const problems = releaseProblems(relRepo, "v1.2.3", tempDir("tedy-rel-live-"), { denylist: denyFile });
  assert.ok(problems.some((p) => /already tagged at HEAD/.test(p)), JSON.stringify(problems));
  assert.throws(() => rollback("not-a-tag", { repo: relRepo, live: relRepo, fetch: false }), /not a vX\.Y\.Z tag/);

  const sourceAccess = readFileSync(join(REPO, "plugin/shared/source-access.md"), "utf8");
  assert.match(sourceAccess, /pageInfo \{ hasNextPage endCursor \}/);
  assert.match(sourceAccess, /after:\$endCursor/);
  const mergeDoc = readFileSync(join(REPO, "plugin/skills/review-pr/references/status-after-merge.md"), "utf8");
  assert.match(mergeDoc, /--match-head-commit <head>/);
  assert.match(mergeDoc, /--json state,mergedAt,baseRefName,mergeCommit/);
  const reviewerDoc = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8");
  assert.match(reviewerDoc, /Never skip a `TODO`, `FIXME`, or stub that disables or bypasses authentication/);
});

test("Track 1 Review Regressions: PEM short tails, bidirectional learned ANSI/ZW redaction, lexer ASI/methods/TS/CRLF/JSX, spill shrink, firewall redirects/symlinks, git-gate bypasses, session-scoped revocation, PostToolUse parity, and heading slugs", async () => {
  const shortCompletePem = [
    `-----BEGIN RSA ${"PRIVATE KEY"}-----`,
    "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=",
    "YWJjZA==",
    `-----END RSA ${"PRIVATE KEY"}-----`,
    "keep me",
  ].join("\n");
  const shortCompleteOut = redact(shortCompletePem);
  assert.equal(shortCompleteOut.includes("YWJjZA=="), false, shortCompleteOut);
  assert.equal(shortCompleteOut.includes("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="), false, shortCompleteOut);
  assert.ok(shortCompleteOut.includes("keep me"), shortCompleteOut);

  const shortEndOnlyPem = [
    "keep top",
    "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=",
    "YWJjZA==",
    `-----END RSA ${"PRIVATE KEY"}-----`,
    "keep bottom",
  ].join("\n");
  const shortEndOut = redact(shortEndOnlyPem);
  assert.equal(shortEndOut.includes("YWJjZA=="), false, shortEndOut);
  assert.equal(shortEndOut.includes("QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="), false, shortEndOut);
  assert.ok(shortEndOut.includes("keep top") && shortEndOut.includes("keep bottom"), shortEndOut);

  const zwAfterAssign = redact("password=CustomSecret99 echoed Custom\u200BSecret99");
  assert.equal(zwAfterAssign.includes("CustomSecret99"), false, zwAfterAssign);
  assert.equal(zwAfterAssign.includes("Custom\u200BSecret99"), false, zwAfterAssign);
  const ansiInAssign = redact("token=\x1b[31mCustomSecret99\x1b[0m echoed CustomSecret99");
  assert.equal(ansiInAssign.includes("CustomSecret99"), false, ansiInAssign);
  assert.equal(redact("\x1b[32mPASS\x1b[0m"), "\x1b[32mPASS\x1b[0m");

  assert.equal(secretShaped(`ghp_\u200B${"abcdefghij0123456789klmnop"}`), true);
  assert.equal(secretShaped(`ghp_\x1b[31m${"abcdefghij0123456789klmnop"}\x1b[0m`), true);

  assert.deepEqual(
    findComments("const x = 1\n!/[//]/.test(s); // asi-bang\n", "a.ts").map((c) => c.text),
    ["// asi-bang"],
  );
  assert.deepEqual(
    findComments("const x = 1\n++y; // asi-inc\n", "a.ts").map((c) => c.text),
    ["// asi-inc"],
  );
  assert.deepEqual(
    findComments("class A { foo() { return 1; } }\n/a/*b/; // after-class\n", "a.ts").map((c) => c.text),
    ["// after-class"],
  );
  assert.deepEqual(
    findComments("function parse<T extends { id: string }>(x: T) { return x; }\n/a/*b/; // after-generic\n", "a.ts").map((c) => c.text),
    ["// after-generic"],
  );
  assert.deepEqual(
    findComments('function parse(): { id: string } { return { id: "a" }; }\n/a/*b/; // after-rettype\n', "a.ts").map((c) => c.text),
    ["// after-rettype"],
  );
  assert.deepEqual(
    findComments('"a\\\r\nb"; // after-crlf\n', "a.ts").map((c) => c.text),
    ["// after-crlf"],
  );
  assert.deepEqual(
    findComments("const el = <span>hi</span>; // after-jsx\n", "a.tsx").map((c) => c.text),
    ["// after-jsx"],
  );

  const shrinkState = tempDir("tedy-spill-shrink-");
  const oversizeRedacted = spillHookOutput("a".repeat(1_050_000), { stateDir: shrinkState, maxChars: 1000 });
  assert.equal(oversizeRedacted.spilled, false);
  assert.equal(oversizeRedacted.path, null);
  assert.match(oversizeRedacted.text, /^\[REDACTED_OVERSIZE_PAYLOAD:/);

  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "head -n 1 /proc/self/environ" } })), /virtual path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "tail -n 1 /dev/zero" } })), /virtual path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "cat /proc/self/environ | tr '\\0' '\\n'" } })), /virtual path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "cat </proc/self/environ" } })), /virtual path|special device/);
  assert.match(String(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "cat < /dev/zero" } })), /virtual path|special device/);
  assert.equal(firewallEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "cat /dev/null" } }), null);
  const fwSymDir = tempDir("tedy-fw-sym-ext-");
  writeFileSync(join(fwSymDir, "real.sqlite"), "SQLite format 3\0data");
  symlinkSync(join(fwSymDir, "real.sqlite"), join(fwSymDir, "noext-db"));
  assert.match(String(firewallEvaluate({ tool_name: "Read", cwd: fwSymDir, tool_input: { file_path: "noext-db" } })), /non-visual binary/);
  writeFileSync(join(fwSymDir, "big.json"), `${"x".repeat(600_000)}`);
  symlinkSync(join(fwSymDir, "big.json"), join(fwSymDir, "noext-data"));
  assert.match(String(firewallEvaluate({ tool_name: "Read", cwd: fwSymDir, tool_input: { file_path: "noext-data" } })), /flood the session context/);

  const { dir: dirtyRepo, git: dGit } = initGitRepo("tedy-dirty-bypass-");
  writeFileSync(join(dirtyRepo, "app.ts"), "export const x = 1;\n");
  dGit("add", ".");
  dGit("commit", "-q", "-m", "init");
  writeFileSync(join(dirtyRepo, "app.ts"), "export const x = 2;\n");
  writeFileSync(join(dirtyRepo, "untracked.txt"), "draft\n");
  assert.equal(gitGateEvaluate("git checkout .", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git checkout HEAD app.ts", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git checkout -f", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git clean -fd -- . --help", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git clean -fd -e --help", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git clean -fd -e -n", dirtyRepo).ask, true);
  assert.equal(gitGateEvaluate("git -c clean.requireForce=false clean -d", dirtyRepo).ask, true);

  assert.equal(reviewerVerdict("git grep -O/bin/sh foo", dirtyRepo).decision, "deny");

  const isoState = tempDir("tedy-grant-iso-");
  const cmdA = { session_id: "default", cwd: REPO, tool_name: "Bash", tool_input: { command: "git push origin main" } };
  const cmdB = { session_id: "conv-B", cwd: REPO, tool_name: "Bash", tool_input: { command: "git push origin staging" } };
  const stA = stageAction(cmdA, "push default", { state: isoState });
  const stB = stageAction(cmdB, "push B", { state: isoState });
  recordActionGrants(
    {
      session_id: "default",
      tool_input: { questions: [{ question: `Push [AP-${stA.token}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
      tool_response: { answers: { [`Push [AP-${stA.token}]?`]: "Approve (Recommended)" } },
    },
    { state: isoState },
  );
  recordActionGrants(
    {
      session_id: "conv-B",
      tool_input: { questions: [{ question: `Push [AP-${stB.token}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
      tool_response: { answers: { [`Push [AP-${stB.token}]?`]: "Approve (Recommended)" } },
    },
    { state: isoState },
  );
  assert.equal(revokeSessionGrants("default", { state: isoState }), 1);
  assert.equal(consumeActionGrant(cmdB, { state: isoState })?.allow, true);

  const postClaudeState = tempDir("tedy-post-claude-");
  const cmdC = { session_id: "conv-C", cwd: REPO, tool_name: "Bash", tool_input: { command: "git push origin main" } };
  const stC = stageAction(cmdC, "push C", { state: postClaudeState });
  recordActionGrants(
    {
      session_id: "conv-C",
      tool_input: { questions: [{ question: `Push [AP-${stC.token}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
      tool_response: { answers: { [`Push [AP-${stC.token}]?`]: "Approve (Recommended)" } },
    },
    { state: postClaudeState },
  );
  assert.equal(
    revokeOnBatchFailure(
      { session_id: "conv-C", tool_response: { exitCode: 1 } },
      "node plugin/scripts/publish-batch.mjs batch.json --shows sum",
      "publish-batch: item 1 of 2 failed (exit 1)",
      { state: postClaudeState },
    ),
    1,
  );
  assert.equal(consumeActionGrant(cmdC, { state: postClaudeState }), null);

  const agyHookScript = join(REPO, "plugin/scripts/antigravity-hook.mjs");
  const postOverCap = spawnSync(process.execPath, [agyHookScript, "PostToolUse"], {
    input: `${"a".repeat(1_048_600)}`,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-cap-post-") },
  });
  assert.equal(postOverCap.status, 0);
  assert.deepEqual(JSON.parse(postOverCap.stdout), {});
  const stopOverCap = spawnSync(process.execPath, [agyHookScript, "Stop"], {
    input: `${"a".repeat(1_048_600)}`,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-cap-stop-") },
  });
  assert.equal(stopOverCap.status, 0);
  assert.deepEqual(JSON.parse(stopOverCap.stdout), { decision: "allow" });

  const timeoutSub = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { dispatchWithTimeout } from ${JSON.stringify(join(REPO, "plugin/lib/antigravity-hook.mjs"))};
       let hit = false;
       const res = await dispatchWithTimeout("{}", "PreToolUse", {
         timeoutMs: 30,
         onTimeout: () => { hit = true; },
         dispatch: () => new Promise(() => { setTimeout(() => {}, 60000); }),
       });
       process.stdout.write(JSON.stringify({ hit, res }));
       if (hit) process.exit(0);`,
    ],
    { encoding: "utf8", timeout: 5000, env: { ...process.env, TEDY_STATE_DIR: tempDir("tedy-timeout-sub-") } },
  );
  assert.equal(timeoutSub.status, 0);
  const timeoutParsed = JSON.parse(timeoutSub.stdout);
  assert.equal(timeoutParsed.hit, true);
  assert.equal(timeoutParsed.res.decision, "deny");

  const agyInlineState = tempDir("tedy-agy-inline-fail-");
  const prevStateEnv = process.env.TEDY_STATE_DIR;
  process.env.TEDY_STATE_DIR = agyInlineState;
  try {
    const cmdD = { session_id: "conv-D", cwd: REPO, tool_name: "Bash", tool_input: { command: "git push origin main" } };
    const stD = stageAction(cmdD, "push D", { state: agyInlineState });
    recordActionGrants(
      {
        session_id: "conv-D",
        tool_input: { questions: [{ question: `Push [AP-${stD.token}]?`, options: [{ label: "Approve (Recommended)" }, { label: "Hold" }] }] },
        tool_response: { answers: { [`Push [AP-${stD.token}]?`]: "Approve (Recommended)" } },
      },
      { state: agyInlineState },
    );
    await dispatchAntigravityHook(
      JSON.stringify({
        conversationId: "conv-D",
        rootConversationId: "conv-D",
        cwd: REPO,
        toolCall: { name: "run_command", args: { CommandLine: "node plugin/scripts/publish-batch.mjs b.json --shows x" } },
        result: "Command exited with code 1\npublish-batch: item 1 of 2 failed",
      }),
      "PostToolUse",
    );
    assert.equal(consumeActionGrant(cmdD, { state: agyInlineState }), null);
  } finally {
    if (prevStateEnv === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevStateEnv;
  }

  const { dir: dupEnvRepo, git: dupGit } = initGitRepo("tedy-env-nodup-");
  mkdirSync(join(dupEnvRepo, "apps/web"), { recursive: true });
  mkdirSync(join(dupEnvRepo, "shared"), { recursive: true });
  writeFileSync(join(dupEnvRepo, "apps/web/.env.example"), "NEXT_PUBLIC_API_URL=\n");
  writeFileSync(join(dupEnvRepo, "shared/util.ts"), "export const a = process.env.SHARED_OPT;\n");
  dupGit("add", ".");
  dupGit("commit", "-q", "-m", "init");
  dupGit("checkout", "-q", "-b", "pr");
  writeFileSync(join(dupEnvRepo, "apps/web/.env.example"), "NEXT_PUBLIC_API_URL=\nNEXT_PUBLIC_API_SECRET=\n");
  dupGit("add", ".");
  dupGit("commit", "-q", "-m", "feat: add secret");
  const dupRes = envNames(dupEnvRepo, "main", "pr");
  assert.equal(dupRes.publicSecrets.filter((s) => s.name === "NEXT_PUBLIC_API_SECRET").length, 1);
  assert.equal(dupRes.publicSecrets[0].file, "apps/web/.env.example");

  const slugDocs = {
    "README.md": "See [u](docs/h.md#foo_bar) and [amp](docs/h.md#a--b).\n",
    "docs/h.md": "# `foo_bar`\n\n## A & B\n",
  };
  assert.deepEqual(
    docReferenceErrors({ files: ["README.md", "docs/h.md"], read: (f) => slugDocs[f], exists: (f) => f in slugDocs }),
    [],
  );

  const chromeBin = findChromeBinary();
  if (chromeBin) {
    const dir = tempDir("tedy-wcag22-input-");
    const formHtml = join(dir, "form.html");
    writeFileSync(
      formHtml,
      `<!DOCTYPE html><html lang="en"><head><style>
        body { margin: 0; background: #fff; color: #111; }
        input { width: 120px; height: 32px; }
      </style></head><body>
        <label for="ok-in">Name</label><input id="ok-in" type="text">
        <input id="bad-in" type="text">
      </body></html>`,
    );
    const report = await auditHtmlFile(formHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800 });
    const unlabeled = report.issues.filter((i) => i.kind === "unlabeled-control");
    assert.equal(unlabeled.length, 1, JSON.stringify(unlabeled));
    assert.equal(unlabeled[0].selector, "input#bad-in");
  }

  const stackChecks = readFileSync(join(REPO, "plugin/skills/review-pr/references/stack-checks.md"), "utf8");
  assert.match(stackChecks, /unless it skips a PRD requirement or error handling/);
  const followUp = readFileSync(join(REPO, "plugin/skills/review-pr/references/follow-up.md"), "utf8");
  assert.match(followUp, /gh api graphql --paginate/);
  assert.match(followUp, /after:\$endCursor/);
});
