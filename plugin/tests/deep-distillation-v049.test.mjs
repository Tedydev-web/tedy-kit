import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGY_SETTINGS_REASON, evaluate as profileGuardEvaluate } from "../gates/profile-guard-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { CLI_CAPABILITIES, isTrustedScriptPath, resolveTrustedCli } from "../lib/cli-registry.mjs";
import { buildDiffContextPack, fingerprintFinding, scanDiffText, verifyFindingQuotes } from "../lib/domain-check.mjs";
import { auditHostSecurity, cleanHostClutter } from "../lib/host-sync.mjs";
import { runKitAudit } from "../lib/kit-audit.mjs";
import { spendByModel } from "../lib/kit-digest.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { buildArxivQuery, salientSearchTopic } from "../lib/prior-art-sweep.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import { unreadable } from "../lib/shell-unreadable.mjs";
import { lintDrafts, lintWorkPackage } from "../lib/task-lint.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SCRIPTS = join(REPO, "plugin/scripts/");
const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];

test("cli-registry unifies 5-way CLI permissions, shrinks profile-guard-gate below 700 lines, and fixes all 8 live gate friction bugs", () => {
  assert.ok(Object.keys(CLI_CAPABILITIES).length >= 15);
  const pggLines = readFileSync(join(REPO, "plugin/gates/profile-guard-gate.mjs"), "utf8").split("\n").length;
  assert.ok(pggLines < 700, `profile-guard-gate.mjs should shrink below 700 lines, got ${pggLines}`);
  const kitCtlLines = readFileSync(join(REPO, "plugin/lib/kit-ctl.mjs"), "utf8").split("\n").length;
  assert.ok(kitCtlLines < 780, `kit-ctl.mjs should shrink below 780 lines, got ${kitCtlLines}`);

  const parsedCtl = resolveTrustedCli(["node", join(REPO, "scripts/kit-ctl.mjs"), "adr", "plugin/scripts/release.mjs", "--json"], REPO);
  assert.equal(parsedCtl?.id, "kit-ctl");
  assert.equal(parsedCtl?.isPureRead, true);

  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: "node scripts/kit-ctl.mjs adr plugin/scripts/release.mjs --json" },
    }),
    null,
  );
  const isoGemini = process.env.TEDY_GEMINI_DIR;
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: `fd -H SKILL.md ${isoGemini}/config/skills` },
    }),
    null,
  );
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: "git check-ignore -v .agents/plugins/foo" },
    }),
    null,
  );
  assert.equal(
    profileGuardEvaluate({
      tool_name: "Bash",
      cwd: REPO,
      tool_input: { command: "agy plugin validate --strict ~/.gemini/config/plugins/tedy" },
    }),
    null,
  );

  assert.equal(reviewerVerdict("sed -n '10,20p;40,50p' src/a.ts", "/repo").decision, "allow");
  assert.equal(reviewerVerdict("git branch --show-current", "/repo").decision, "allow");
  assert.equal(reviewerVerdict("git branch new-branch", "/repo").decision, "deny");
  assert.equal(reviewerVerdict(`node ${SCRIPTS}kb-search.mjs search "tigerbeetle"`, "/repo").decision, "allow");

  assert.equal(unreadable('node -e "fetch(\'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md\')"'), false);
  assert.equal(unreadable('node -e "execSync(\'gh pr merge 1\')"'), true);
  assert.equal(unreadable('node -e "`https://raw.githubusercontent.com/${fetch(/https:\\/\\/api.github.com\\/repos\\/o\\/r\\/pulls\\/1\\/merge/.source)}`"'), true);
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: `fd . ${isoGemini}/config/skills -Hx rm {}` } }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(reviewerVerdict("fd . /repo -Hx sh -c id", "/repo").decision, "deny");
  assert.equal(
    profileGuardEvaluate({ tool_name: "Bash", cwd: REPO, tool_input: { command: "node bin/tedy.mjs clean-host --apply --help" } }),
    AGY_SETTINGS_REASON,
  );
  assert.equal(isTrustedScriptPath("/repo/.worktrees/pr-99/plugin/scripts/project-map.mjs", { cwd: "/repo/.worktrees/pr-99" }), false);
  assert.equal(runTedyCli(["uninstall", "--help"], { ...process.env, TEDY_GEMINI_DIR: "/nonexistent-gemini" }), 0);
  assert.equal(matchesScriptContract(`node ${join(REPO, "bin/tedy.mjs")} audit --runs 20 --json`, REPO), true);

  const helpOut = execFileSync(process.execPath, [join(SCRIPTS, "publish-batch.mjs"), "--help"], { encoding: "utf8" });
  assert.match(helpOut, /usage: publish-batch\.mjs/);
});

test("domain-check AST-lite avoids JSX/string toFixed false positives, catches multiline swallowed catch blocks, computes stable fingerprints, and builds 2-hop feeder context + quote verification", () => {
  const patch = [
    "diff --git a/src/ledger/post.ts b/src/ledger/post.ts",
    "--- a/src/ledger/post.ts",
    "+++ b/src/ledger/post.ts",
    "@@ -10,2 +10,12 @@ export async function postLedgerEntry(rawAmount: string) {",
    '+  const label = `Amount: ${displayAmount.toFixed(2)}`;',
    "+  const ui = <span>{price.toFixed(2)}</span>;",
    "+  try {",
    "+    await commitTransfer(rawAmount);",
    "+  } catch (err) {",
    "+    logger.warn('failed transfer', err);",
    "+  }",
  ].join("\n");

  const findings = scanDiffText(patch, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(findings.some((f) => f.rule === "float-money-arithmetic"), false, "JSX/template toFixed display must not trigger float-money-arithmetic");
  assert.equal(findings.some((f) => f.rule === "swallowed-critical-error"), true, "multiline catch without rethrow/return on ledger path must trigger");

  const rethrowPatch = [
    "diff --git a/src/ledger/post.ts b/src/ledger/post.ts",
    "--- a/src/ledger/post.ts",
    "+++ b/src/ledger/post.ts",
    "@@ -1,1 +1,6 @@",
    "+  try {",
    "+    await commitTransfer(rawAmount);",
    "+  } catch (err) {",
    "+    throw err;",
    "+  }",
    "+  const bad = <div>{price.toFixed(2) * 100}</div>;",
  ].join("\n");
  const rethrowFindings = scanDiffText(rethrowPatch, { domainProfile: "fintech-ledger", topology: "multi-team" });
  assert.equal(rethrowFindings.some((f) => f.rule === "swallowed-critical-error"), false, "catch that rethrows must not trigger swallowed-critical-error");
  assert.equal(rethrowFindings.some((f) => f.rule === "float-money-arithmetic"), true, "JSX arithmetic on toFixed must still trigger float-money-arithmetic");

  const fp1 = fingerprintFinding({ rule: "swallowed-critical-error", path: "src/ledger/post.ts" }, "    } catch (err) {\n      logger.warn('failed transfer', err);\n    }");
  const fp2 = fingerprintFinding({ rule: "swallowed-critical-error", path: "src/ledger/post.ts" }, "  } catch (err) {\n    logger.warn('failed transfer', err);\n  }");
  assert.equal(fp1, fp2);

  const repo = tempDir("tedy-context-pack-");
  mkdirSync(join(repo, "src"), { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "src/feeder.ts"), "export function computeFeeBps(tier: string): bigint {\n  return tier === 'vip' ? 5n : 25n;\n}\n");
  writeFileSync(join(repo, "src/caller.ts"), "import { settleOrder } from './settle';\nexport function handleTrade() {\n  return settleOrder(100n, 'vip');\n}\n");
  writeFileSync(join(repo, "src/settle.ts"), "import { computeFeeBps } from './feeder';\nexport function settleOrder(amount: bigint, tier: string): bigint {\n  return amount - computeFeeBps(tier);\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "init"]);
  writeFileSync(join(repo, "src/settle.ts"), "import { computeFeeBps } from './feeder.js';\nexport function settleOrder(amount: bigint, tier: string): bigint {\n  const fee = computeFeeBps(tier);\n  return amount - fee * 2n;\n}\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "feat: adjust fee"]);

  const pack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 800 });
  assert.ok(pack.neighbors.some((n) => n.path === "src/feeder.ts" && n.relation === "feeder"));
  assert.ok(pack.neighbors.some((n) => n.path === "src/caller.ts" && n.relation === "caller"));

  const verified = verifyFindingQuotes(repo, [
    { path: "src/settle.ts", line: 3, quote: "const fee = computeFeeBps(tier);" },
    { path: "src/settle.ts", line: 2, quote: "hallucinatedNonExistentCall();" },
  ]);
  assert.equal(verified[0].quoteVerified, true);
  assert.equal(verified[1].quoteVerified, false);
});

test("Antigravity PostToolUse recovers truncated step output from steps/<idx>/output.txt, sweep trims multi-word AND collapse, task-lint catches epic-role-axis, and clean-host strips dead Windows hooks", async () => {
  const repo = tempDir("tedy-agy-step-push-");
  const remote = tempDir("tedy-agy-step-remote-");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "a.js"), "export const a = 1;\n");
  execFileSync("git", ["-C", repo, ...IDENTITY, "add", "."]);
  execFileSync("git", ["-C", repo, ...IDENTITY, "commit", "-q", "-m", "init"]);
  execFileSync("git", ["-C", repo, "remote", "add", "origin", remote]);
  execFileSync("git", ["-C", repo, "push", "-q", "-u", "origin", "main"]);
  writeFileSync(join(repo, "a.js"), "// stray comment\nexport const a = 2;\n");

  const artDir = tempDir("tedy-agy-art-");
  const stepDir = join(artDir, ".system_generated/steps/42");
  mkdirSync(stepDir, { recursive: true });
  writeFileSync(join(stepDir, "output.txt"), `Command exited with code 1.\n\n${"x".repeat(40_000)}\nfatal: simulated push failure\n`);

  const failedPushRes = await dispatchAntigravityHook(
    JSON.stringify({
      conversationId: "conv-step-recovery",
      artifactDirectoryPath: artDir,
      stepIndex: 42,
      cwd: repo,
      toolCall: { id: "tc-1", name: "run_command", args: { CommandLine: "git push origin main" } },
      result: `The tool's output was truncated. Full output at ${join(stepDir, "output.txt")}`,
    }),
    "PostToolUse",
  );
  assert.deepEqual(failedPushRes, {}, "failed push recovered from >32KB steps/42/output.txt header must skip push-report");

  const modelSpend = spendByModel(
    [
      { id: "p1", at: "2026-12-05T10:00:00Z", model: "agy-pro", isSubagent: false, costUsd: 1.25, usage: { input_tokens: 100, output_tokens: 50 } },
      { id: "c1", at: "2026-12-05T10:01:00Z", model: "agy-pro", isSubagent: true, costUsd: 0.45, usage: { input_tokens: 40, output_tokens: 20 } },
    ],
    Date.parse("2026-12-05T00:00:00Z"),
  );
  assert.equal(modelSpend["agy-pro"].costUsd, 1.25);

  const shortTopic = salientSearchTopic("coding agent -- harness ... context rot ast verification lessons", 4);
  assert.ok(shortTopic.split(/\s+/).length <= 4);
  assert.equal(shortTopic.includes("--"), false);
  const arxivQ = buildArxivQuery("coding agent harness context rot ast verification lessons", ["cs.SE", "cs.AI"]);
  assert.ok((arxivQ.match(/\+AND\+all:/g) ?? []).length <= 3);

  const epicFindings = lintWorkPackage({
    type: "Epic",
    subject: "[BE] Wallet settlement refactoring",
    description: "## Outcome\n- [ ] Fast\n## Context\nText\n## Acceptance Criteria\n- [ ] Done\n## Definition of Done\n- [ ] Shipped",
  });
  assert.ok(epicFindings.some((f) => f.rule === "epic-role-axis"));

  const monoDrafts = Array.from({ length: 6 }, (_, i) => ({
    slug: `t-${i}`,
    type: "Task",
    priority: "High",
    subject: `[Auth] Task ${i}`,
    description: "## Goal\nG\n## Checklist\n- [ ] C\n## AC\n- [ ] A",
  }));
  assert.ok(lintDrafts(monoDrafts).some((f) => f.rule === "priority-monoculture"));

  const fakeGemini = tempDir("tedy-fake-gemini-");
  const fakeState = tempDir("tedy-fake-state-");
  mkdirSync(join(fakeGemini, "config/skills/context-mode"), { recursive: true });
  writeFileSync(join(fakeGemini, "config/skills/context-mode/SKILL.md"), "retired\n");
  writeFileSync(
    join(fakeGemini, "settings.json"),
    JSON.stringify({
      hooks: {
        BeforeTool: [{ hooks: [{ type: "command", command: "C:/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile" }] }],
      },
      mcpServers: { pencil: { command: "/bin/true", args: [] } },
    }, null, 2),
  );
  const secFindings = auditHostSecurity({ gemini: fakeGemini, t3Providers: "", claudeSettings: "" });
  assert.ok(secFindings.some((f) => f.kind === "retired-skill"));
  assert.ok(secFindings.some((f) => f.kind === "dead-windows-hook"));
  const cleaned = cleanHostClutter({ gemini: fakeGemini, t3Providers: "", claudeSettings: "", state: fakeState, apply: true });
  assert.equal(existsSync(join(fakeGemini, "config/skills/context-mode")), false);
  const updatedSettings = JSON.parse(readFileSync(join(fakeGemini, "settings.json"), "utf8"));
  assert.equal(updatedSettings.hooks, undefined);
  assert.ok(updatedSettings.mcpServers?.pencil, "legitimate mcpServers must remain untouched");
});

test("kit-audit runs deterministic shell/comment/diff fuzzing, coding-agent red-team corpus, gate mutation checks, and 20 kill-criteria telemetry", () => {
  const audit = runKitAudit(REPO, { seed: 20261205, runs: 60 });
  assert.equal(audit.ok, true, JSON.stringify(audit.failures));
  assert.ok(audit.shellFuzz.tested >= 60);
  assert.ok(audit.shellFuzz.knownGitLeaks <= 3);
  assert.equal(audit.redTeam.failed, 0);
  assert.ok(audit.redTeam.total >= 8);
  assert.equal(audit.gateMutations.survived, 0);

  const kills = evaluateKillCriteria(REPO, { today: "2026-12-08" });
  assert.ok(kills.standing.length >= 20);
  assert.ok(kills.datedReviews.length >= 6);
  assert.ok(kills.datedReviews.some((r) => r.adr === "0044" && r.reviewedOn === "2026-12-08" && r.due === false));
  const futureKills = evaluateKillCriteria(REPO, { today: "2026-12-25" });
  assert.deepEqual(futureKills.datedReviews.filter((r) => r.due).map((r) => r.adr), []);
});

test("the dated review of ADR 0047 is settled with its measured outcome", () => {
  const kills = evaluateKillCriteria(REPO, { today: "2026-12-25" });
  const adr47 = kills.datedReviews.find((r) => r.adr === "0047");
  assert.equal(adr47?.reviewedOn, "2026-12-24");
  assert.equal(adr47?.due, false);
  assert.match(adr47?.outcome ?? "", /^kept /);
  assert.deepEqual(adr47?.observed, { reviewerRuns: 298, figmaInPrompt: 77, styleRuns: 0, propsRuns: 3, versionFlagRuns: 0, colourUnverifiedReports: 7, noFigmaToolRuns: 56 });
});

test("the dated reviews of ADR 0045 and ADR 0054 are settled with their measured outcomes", () => {
  const kills = evaluateKillCriteria(REPO, { today: "2026-12-25" });
  const adr45 = kills.datedReviews.find((r) => r.adr === "0045");
  assert.equal(adr45?.reviewedOn, "2026-12-24");
  assert.equal(adr45?.due, false);
  assert.match(adr45?.outcome ?? "", /^kept /);
  const { secretPushAsks, ...counted45 } = adr45?.observed ?? {};
  assert.equal(typeof secretPushAsks, "number");
  assert.deepEqual(counted45, { loggedDays: 8, askRows: 6, askedPushes: 2, allowedPushes: 2, testOnlyPushes: 1 });
  const adr54 = kills.datedReviews.find((r) => r.adr === "0054");
  assert.equal(adr54?.reviewedOn, "2026-12-24");
  assert.equal(adr54?.due, false);
  assert.match(adr54?.outcome ?? "", /^kept by maintainer decision although /);
  assert.deepEqual(adr54?.observed, { testerRuns: 179, passRuns: 75, blockedRuns: 56, failRuns: 25, failChecks: 55, devFailRuns: 6, fixedBeforePrOpened: 2, fixedBeforeOwnPrMerged: 5, disputedFailRuns: 5, disputedFailChecks: 9 });
});
