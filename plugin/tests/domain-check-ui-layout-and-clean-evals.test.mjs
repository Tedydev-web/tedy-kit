import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { UNDIFFABLE_TIER_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { isReviewer, reviewerVerdict, run as reviewerGateRun } from "../gates/reviewer-gate.mjs";
import { weakenings } from "../lib/deploy-tier-edits.mjs";
import { scanDiffText, scanRepoRange } from "../lib/domain-check.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { auditHtmlFile, computeWcagContrast, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { DEFAULT_JUDGE_MODEL, MODEL, assertDistinctJudgeModel, isolatedEvalLaunch } from "../skills/devops/evals/harness/eval-options.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TEDY_BIN = join(REPO, "bin/tedy.mjs");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

test("project-map schema validates domain_profile and topology, and deploy-tier-edits + profile-guard-gate block silent weakening", () => {
  const validMap = {
    name: "exchange",
    paths: ["/w/exchange"],
    repos: [{ path: ".", role: "BE" }],
    language: { pr_review: "vi" },
    domain_profile: "cex-dex",
    topology: "multi-team",
  };
  assert.deepEqual(validateMap(validMap), []);

  const badMap = { ...validMap, domain_profile: "unknown-domain", topology: "lone-wolf" };
  const badFindings = validateMap(badMap);
  assert.equal(badFindings.length, 2);
  assert.ok(badFindings.every((f) => f.status === "fail"));

  const lowered = weakenings(validMap, { ...validMap, domain_profile: "web2", topology: "solo" });
  assert.equal(lowered.length, 2);
  assert.ok(lowered.some((m) => m.includes("domain_profile")));
  assert.ok(lowered.some((m) => m.includes("topology")));

  const unsetTopoMap = { name: "app", paths: ["/w/app"], repos: [{ path: ".", role: "FE" }], language: { pr_review: "en" } };
  const unsetLowered = weakenings(unsetTopoMap, { ...unsetTopoMap, topology: "solo" });
  assert.equal(unsetLowered.length, 1);
  assert.match(unsetLowered[0], /topology/);

  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map set exchange domain_profile web2" } }),
    UNDIFFABLE_TIER_REASON,
  );
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs map set exchange topology solo" } }),
    UNDIFFABLE_TIER_REASON,
  );
});

test("domain-check deterministically catches float money math, Math.random in orderbooks, swallowed settlement errors, destructive DDL, deleted security guards, and CODEOWNERS intersections", () => {
  const samplePatch = [
    "diff --git a/src/matching/settlement.ts b/src/matching/settlement.ts",
    "index 1111111..2222222 100644",
    "--- a/src/matching/settlement.ts",
    "+++ b/src/matching/settlement.ts",
    "@@ -10,4 +10,6 @@ export async function settleOrder(rawPrice: string) {",
    "-  verifySignature(payload, sig);",
    "+  const fillPrice = parseFloat(rawPrice) * 1.0025;",
    "+  const orderNonce = Math.random().toString(36);",
    "+  try { await submitLeg(); } catch (_err) {}",
    "diff --git a/migrations/20261205_drop.sql b/migrations/20261205_drop.sql",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/migrations/20261205_drop.sql",
    "@@ -0,0 +1,2 @@",
    "+ALTER TABLE ledger_entries DROP COLUMN legacy_fee;",
  ].join("\n");

  const cexFindings = scanDiffText(samplePatch, { domainProfile: "cex-dex", topology: "multi-team" });
  const rules = new Set(cexFindings.map((f) => f.rule));
  assert.equal(rules.has("float-money-arithmetic"), true);
  assert.equal(rules.has("non-deterministic-rng"), true);
  assert.equal(rules.has("swallowed-critical-error"), true);
  assert.equal(rules.has("deleted-security-guard"), true);
  assert.equal(rules.has("destructive-migration-ddl"), true);

  const web2SoloFindings = scanDiffText(samplePatch, { domainProfile: "web2", topology: "solo" });
  assert.equal(web2SoloFindings.some((f) => f.rule === "float-money-arithmetic"), false);
  assert.equal(web2SoloFindings.some((f) => f.rule === "destructive-migration-ddl"), false);

  const repo = tempDir("tedy-domain-repo-");
  mkdirSync(join(repo, ".github"), { recursive: true });
  mkdirSync(join(repo, "src/payments/sub"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, ".github/CODEOWNERS"), "/src/payments/**/*.ts @org/payments-team @org/security-team # inline @ignored\n");
  writeFileSync(join(repo, "src/payments/sub/charge.ts"), "export function charge(cents: bigint) {\n  verifyHmac(cents);\n  return cents;\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "security: enforce verifyHmac on charge"]);
  writeFileSync(join(repo, "src/payments/sub/charge.ts"), "export function charge(amount: string) {\n  const totalAmount = Number(amount) * 0.99;\n  return totalAmount;\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "feat: update charge"]);

  const rangeRes = scanRepoRange(repo, { base: "HEAD~1", head: "HEAD", domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(rangeRes.ok, false);
  assert.ok(rangeRes.findings.some((f) => f.rule === "codeowners-multi-owner" && f.owners.length === 2));
  assert.ok(rangeRes.findings.some((f) => f.rule === "deleted-security-guard" && /security: enforce verifyHmac/.test(f.blameSubject || "")));
  assert.ok(rangeRes.findings.some((f) => f.rule === "float-money-arithmetic"));
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} domain-check --base HEAD~1 --head HEAD --json`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} domain-check --repo /tmp/other`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check index.html --width 1280`, REPO), true);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check https://example.com --width 1280`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check http://127.0.0.1:6379 --width 1280`, REPO), false);
  assert.equal(matchesScriptContract(`node ${TEDY_BIN} ui-check index.html --chrome /tmp/evil`, REPO), false);
  assert.throws(() => scanRepoRange(repo, { base: "HEAD~1", head: "HEAD", domainProfile: "fintech" }), /invalid domain profile/);
  assert.equal(isReviewer({ tool_name: "Bash", agent_type: "tedy:reviewer" }), true);
  assert.equal(reviewerVerdict(`node ${join(REPO, "plugin/scripts/domain-check.mjs")} scan --base HEAD~1 --head HEAD`, repo).decision, "allow");
  assert.equal(reviewerVerdict(`node ${join(REPO, "plugin/scripts/domain-check.mjs")} scan --repo /other`, repo).decision, "deny");
  assert.equal(typeof reviewerGateRun, "function");
});

test("ui-layout-check computes WCAG contrast accurately and audits live DOM overflow, tap targets, and oklch contrast via headless Chrome CDP", async () => {
  const blackOnWhite = computeWcagContrast([0, 0, 0, 1], [255, 255, 255, 1]);
  assert.ok(blackOnWhite > 20.9 && blackOnWhite <= 21.1);
  const lowGray = computeWcagContrast([170, 170, 170, 1], [255, 255, 255, 1]);
  assert.ok(lowGray < 2.5);

  assert.equal(existsSync(join(REPO, "plugin/shared/ui-craft.md")), true);
  assert.equal(existsSync(join(REPO, "plugin/shared/root-cause-debug.md")), true);

  const chromeBin = findChromeBinary();
  if (!chromeBin) return;

  const dir = tempDir("tedy-ui-cdp-");
  const badHtml = join(dir, "bad.html");
  writeFileSync(
    badHtml,
    `<!DOCTYPE html><html lang="en"><head><style>
      body { margin: 0; background: oklch(0.98 0.01 240); font-family: sans-serif; }
      .wide { width: 2200px; height: 30px; background: #eee; }
      .low-contrast { color: oklch(0.86 0.02 240); font-size: 14px; padding: 8px; }
      button.tiny { width: 14px; height: 14px; padding: 0; border: 1px solid #000; font-size: 9px; }
    </style></head><body>
      <div class="wide">Overflow banner</div>
      <p class="low-contrast">Unreadable oklch text</p>
      <button class="tiny">x</button>
    </body></html>`,
  );

  const report = await auditHtmlFile(badHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((i) => i.kind === "horizontal-overflow"));
  assert.ok(report.issues.some((i) => i.kind === "low-contrast"));
  assert.ok(report.issues.some((i) => i.kind === "small-tap-target"));

  const cleanHtml = join(dir, "clean.html");
  writeFileSync(
    cleanHtml,
    `<!DOCTYPE html><html lang="en"><head><style>
      body { margin: 0; background: #ffffff; color: #111827; font-family: sans-serif; padding: 24px; }
      button { min-width: 44px; min-height: 36px; padding: 8px 16px; background: #0f172a; color: #ffffff; border: none; }
      .hidden-parent { display: none; }
    </style></head><body>
      <h1>Accessible Screen</h1>
      <button type="button">Save Changes</button>
      <div class="hidden-parent"><p style="color:#eee">Hidden modal text</p><button style="width:10px;height:10px">x</button></div>
    </body></html>`,
  );
  const cleanReport = await auditHtmlFile(cleanHtml, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.issues));
  if (existsSync("/bin/false")) {
    await assert.rejects(() => auditHtmlFile(cleanHtml, { chromeBin: "/bin/false", timeoutMs: 2000 }), /Chrome exited early/);
  }
});

test("devops eval harness enforces distinct judge model (Q29) and --bare + CLAUDE_CONFIG_DIR clean-room isolation (Q30)", () => {
  assert.notEqual(MODEL, DEFAULT_JUDGE_MODEL);
  assert.throws(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-opus-5-5"), /distinct model/);
  assert.doesNotThrow(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-sonnet-5-5"));
  assert.doesNotThrow(() => assertDistinctJudgeModel("claude-opus-5-5", "claude-opus-5-5", { allowSameModel: true }));

  const homeDir = tempDir("tedy-eval-clean-home-");
  const launch = isolatedEvalLaunch({
    homeDir,
    disallowed: "Bash,Edit",
    prompt: "Check deployment config",
    env: { PATH: "/usr/bin", TEDY_PROFILE_DIR: "/leak", ANTHROPIC_API_KEY: "k" },
  });
  assert.equal(launch.env.HOME, homeDir);
  assert.equal(launch.env.CLAUDE_CONFIG_DIR, join(homeDir, ".claude"));
  assert.equal(launch.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  assert.equal(launch.env.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
  assert.equal("TEDY_PROFILE_DIR" in launch.env, false);
  assert.ok(launch.argv.includes("--bare"));
  assert.ok(launch.argv.includes("--setting-sources"));

  const oauthLaunch = isolatedEvalLaunch({
    homeDir,
    disallowed: "Bash,Edit",
    prompt: "Check deployment config",
    env: { PATH: "/usr/bin", ANTHROPIC_AUTH_TOKEN: "tok" },
  });
  assert.equal(oauthLaunch.argv.includes("--bare"), false);
  assert.equal(oauthLaunch.env.CLAUDE_CONFIG_DIR, join(homeDir, ".claude"));
});
