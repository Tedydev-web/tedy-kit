import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dispatchAntigravityHook } from "../lib/antigravity-hook.mjs";
import { probeRuntimeWireSchemas } from "../lib/compat-check.mjs";
import { buildDiffContextPack } from "../lib/domain-context.mjs";
import { productionReachabilityErrors } from "../lib/kit-governance-checks.mjs";
import { buildKitGraph, cyclicModuleComponents } from "../lib/kit-graph.mjs";
import { renderKitMapHtml } from "../lib/kit-graph-html.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { annotateOpenPrReadiness, formatOpenPrReadinessWarnings } from "../lib/merged-sweep.mjs";
import { formatDraftPrLine } from "../lib/pending.mjs";
import { killProcessGroup, killProcessGroupSync, normalizeSpawnSyncResult, safeSpawnSync } from "../lib/process-safety.mjs";
import { generateCockpit, renderCockpitHtml, renderDecisionCanvasHtml, renderPrRiskMapHtml, runStudioCanvas } from "../lib/studio.mjs";
import { auditHtmlFile, findChromeBinary } from "../lib/ui-layout-check.mjs";
import {
  evaluateUpperLayerPrecisionCorpus,
  runVerifiedTask,
  verifyCommittedFixtures,
  verifyGrader,
  verifyTraceHookActivation,
} from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const KIT_CTL = join(REPO, "scripts/kit-ctl.mjs");
const STUDIO_CLI = join(REPO, "plugin/scripts/studio.mjs");

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", "-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@e",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@e",
    },
  }).trim();
}

test("V064-P1: --t3-inline theme-var integration across studio renderers, kit-ctl map-html, CLI validation, WCAG 2.2 AA, and T3 UX docs", async () => {
  const md = "# Rollout Plan\n\n## Scope\n\nShip theme-aware inline HTML without external assets.\n";
  const canvasPlain = renderDecisionCanvasHtml({ title: "Plan", sourcePath: "plan.md", markdown: md });
  const canvasInline = renderDecisionCanvasHtml({ title: "Plan", sourcePath: "plan.md", markdown: md, t3Inline: true });
  assert.doesNotMatch(canvasPlain, /data-t3-inline="1"/);
  assert.match(canvasInline, /<html lang="en" data-t3-inline="1">/);
  assert.match(canvasPlain, /100vh/);
  assert.match(canvasPlain, /data-theme="light"/);
  assert.doesNotMatch(canvasInline, /[0-9](?:d|s|l)?vh\b/i);
  const cockpitInline = renderCockpitHtml({
    inspect: { version: "0.64.0", counts: { skills: 9, clis: 47, gates: 14 }, skillBudgets: [], killCriteria: { standing: [], datedReviews: [] } },
    graph: { adrs: [], moduleEdges: [], surfaceOverlaps: {} },
    sync: { ok: true, drifted: [], unlinkedProviders: [] },
    t3Inline: true,
  });
  assert.match(cockpitInline, /<html lang="en" data-t3-inline="1">/);

  const riskInline = renderPrRiskMapHtml({
    title: "PR #33",
    scanResult: { findings: [], domainProfile: "web2", topology: "feature-owner", changedFiles: 1 },
    t3Inline: true,
  });
  assert.match(riskInline, /<html lang="en" data-t3-inline="1">/);

  const mapInline = renderKitMapHtml({ adrs: [], adrEdges: [], moduleEdges: [], surfaceOverlaps: {} }, { skills: [], gates: [], clis: [] }, { t3Inline: true });
  assert.match(mapInline, /<html lang="en" data-t3-inline="1">/);

  for (const page of [canvasInline, cockpitInline, riskInline, mapInline]) {
    const css = page.match(/<style>([\s\S]*?)<\/style>/)[1];
    assert.doesNotMatch(css, /--t3-|[0-9](?:d|s|l)?vh\b|(--[\w-]+):\s*var\(\1[,)]/i);
    for (const token of ["background", "foreground", "card", "border", "accent", "muted-foreground"]) {
      assert.ok(css.includes("var(--" + token + ","), "missing host token " + token);
    }
    assert.match(css, /max-height:760px; overflow:auto/);
    assert.match(page, /tabindex="0" aria-label=/);
    assert.match(css, /background:\s*transparent/);
  }

  const dir = tempDir("tedy-v064-t3-cli-");
  const planFile = join(dir, "plan.md");
  const canvasOut = join(dir, "canvas.html");
  const cockpitOut = join(dir, "cockpit.html");
  const mapOut = join(dir, "map.html");
  writeFileSync(planFile, md, "utf8");

  assert.equal(runStudioCanvas([planFile, "--out", canvasOut, "--t3-inline"], { cwd: dir }), 0);
  assert.match(readFileSync(canvasOut, "utf8"), /data-t3-inline="1"/);

  const cockRes = await generateCockpit({ repo: REPO, outFile: cockpitOut, includeTranscripts: false, t3Inline: true, cwd: dir });
  assert.equal(cockRes.ok, true);
  assert.equal(cockRes.t3Inline, true);
  assert.match(readFileSync(cockpitOut, "utf8"), /data-t3-inline="1"/);

  const compactCockpit = readFileSync(cockpitOut, "utf8");
  assert.ok(compactCockpit.length < 512000);
  assert.doesNotMatch(compactCockpit, /"moduleEdges":/);

  const cliMapOk = safeSpawnSync(process.execPath, [KIT_CTL, "map-html", mapOut, "--t3-inline", "--repo", REPO], { encoding: "utf8" });
  assert.equal(cliMapOk.ok, true, cliMapOk.stderr);
  assert.match(readFileSync(mapOut, "utf8"), /data-t3-inline="1"/);

  const cliMapBad = safeSpawnSync(process.execPath, [KIT_CTL, "check", "--t3-inline", "--repo", REPO], { encoding: "utf8" });
  assert.equal(cliMapBad.status, 2);

  const studioHelp = safeSpawnSync(process.execPath, [STUDIO_CLI, "--help"], { encoding: "utf8" });
  assert.equal(studioHelp.ok, true);
  assert.match(studioHelp.stdout, /--t3-inline/);

  const tedyHelp = safeSpawnSync(process.execPath, [join(REPO, "bin/tedy.mjs"), "--help"], { encoding: "utf8" });
  assert.equal(tedyHelp.ok, true);
  assert.match(tedyHelp.stdout, /map-html <out\.html> \[--t3-inline\]/);

  const baseTester = {
    hookEventName: "PreToolUse",
    conversationId: "sub-test-v064",
    rootConversationId: "main-v064",
    agentName: "tedy-test-runner",
    cwd: REPO,
  };
  const allowPreview = await dispatchAntigravityHook(
    JSON.stringify({ ...baseTester, toolCall: { id: "t1", name: "mcp_t3-code_preview_status", args: {} } }),
    "PreToolUse",
  );
  assert.deepEqual(allowPreview, { decision: "allow" });
  const allowDevice = await dispatchAntigravityHook(
    JSON.stringify({
      ...baseTester,
      toolCall: { id: "t2", name: "call_mcp_tool", args: { ServerName: "t3-code", ToolName: "tool_call", Arguments: JSON.stringify({ name: "device_open" }) } },
    }),
    "PreToolUse",
  );
  assert.deepEqual(allowDevice, { decision: "allow" });
  const denyClone = await dispatchAntigravityHook(
    JSON.stringify({ ...baseTester, toolCall: { id: "t3", name: "mcp_t3-code_t3_project_clone", args: {} } }),
    "PreToolUse",
  );
  assert.equal(denyClone.decision, "deny");

  const chrome = findChromeBinary();
  if (chrome) {
    for (const [name, page] of Object.entries({ canvasInline, cockpitInline, riskInline, mapInline })) {
      const path = join(dir, name + ".html");
      const colors = "--background:#101012; --foreground:#f5f5f5; --muted-foreground:#b4b4b4; --accent:#75a6ff; --border:#555; --card:#1c1c1d";
      writeFileSync(path, page.replace("<style>", "<style>:root{" + colors + ";background:var(--background);padding:8px}"));
      const mobile = await auditHtmlFile(path, { viewportWidth: 360, viewportHeight: 800, chromeBin: chrome, timeoutMs: 45000 });
      assert.equal(mobile.ok, true, name + " narrow dark host " + JSON.stringify(mobile.issues));
    }
    for (const htmlFile of [cockpitOut, canvasOut, mapOut]) {
      const check = await auditHtmlFile(htmlFile, { viewportWidth: 1280, viewportHeight: 800, chromeBin: chrome });
      assert.equal(check.ok, true, `${htmlFile} failed WCAG layout check: ${JSON.stringify(check.issues)}`);
    }
  }

  const browserDoc = readFileSync(join(REPO, "plugin/shared/browser-driver.md"), "utf8");
  const appRunDoc = readFileSync(join(REPO, "plugin/shared/app-run.md"), "utf8");
  const decisionDoc = readFileSync(join(REPO, "plugin/shared/decision-points.md"), "utf8");
  const operateDoc = readFileSync(join(REPO, "plugin/skills/devops/references/operate.md"), "utf8");
  const prOpenDoc = readFileSync(join(REPO, "plugin/skills/dev/references/opening-the-pr.md"), "utf8");
  const evoDoc = readFileSync(join(REPO, "plugin/skills/advisor/references/kit-and-model-evolution.md"), "utf8");
  assert.match(browserDoc, /preview_status[\s\S]*preview_open/);
  assert.match(appRunDoc, /device_list[\s\S]*device_open/);
  assert.match(decisionDoc, /html_preview[\s\S]*html_render/);
  assert.match(decisionDoc, /update_steps/);
  assert.match(operateDoc, /request_secret/);
  assert.match(prOpenDoc, /link_pull_request/);
  assert.match(evoDoc, /delegate_task/);
});

test("V064-P2: domain-context round-robin <=40% single-file cap prevents FCFS starvation and prioritizes high-rank changed-file callers", () => {
  const repo = tempDir("tedy-v064-ctx-rr-");
  git(repo, "init", "-q", "-b", "main");
  mkdirSync(join(repo, "src/auth"), { recursive: true });
  mkdirSync(join(repo, "src/callers"), { recursive: true });
  writeFileSync(join(repo, "src/auth/verify.mjs"), "export function verifySession(tok) { return Boolean(tok); }\n");
  writeFileSync(join(repo, "src/util.mjs"), "export function formatTag(x) { return String(x); }\n");
  const giantCaller = [
    'import { formatTag } from "../util.mjs";',
    ...Array.from({ length: 40 }, (_, i) => `export function noisyHelper_${i}(v) { return formatTag(v + ${i}); }`),
  ].join("\n") + "\n";
  writeFileSync(join(repo, "src/callers/aaa-giant-util-caller.mjs"), giantCaller);
  writeFileSync(
    join(repo, "src/callers/zzz-auth-caller-1.mjs"),
    'import { verifySession } from "../auth/verify.mjs";\nexport function guardAdmin(tok) { return verifySession(tok); }\n',
  );
  writeFileSync(
    join(repo, "src/callers/zzz-auth-caller-2.mjs"),
    'import { verifySession } from "../auth/verify.mjs";\nexport function guardCheckout(tok) { return verifySession(tok); }\n',
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");

  writeFileSync(join(repo, "src/auth/verify.mjs"), "export function verifySession(tok) { return typeof tok === 'string' && tok.length > 8; }\n");
  writeFileSync(join(repo, "src/util.mjs"), "export function formatTag(x) { return String(x).trim(); }\n");
  git(repo, "commit", "-q", "-am", "update");

  const pack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 160 });
  assert.equal(pack.truncation.budgetPolicy, "reading-order-round-robin-40pct-cap");
  assert.equal(pack.truncation.singleFileCapChars, Math.floor(160 * 4 * 0.4));
  assert.ok(pack.neighbors.length >= 3, `expected >= 3 neighbors included, got ${pack.neighbors.length}`);
  assert.ok(pack.neighbors[0].path.includes("auth-caller"), `expected high-rank auth caller first, got ${pack.neighbors[0].path}`);
  for (const n of pack.neighbors) {
    const headerLen = n.path.length + n.relation.length + 16;
    assert.ok(headerLen + n.preview.length <= pack.truncation.singleFileCapChars, `${n.path} exceeded 40% single-file cap`);
  }

  for (let i = 0; i < 10; i += 1) {
    writeFileSync(
      join(repo, `src/callers/extra-caller-${String(i).padStart(2, "0")}.mjs`),
      `import { formatTag } from "../util.mjs";\nexport function extraCaller_${i}(v) { return formatTag(v + ${i}); }\n`,
    );
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "many callers");
  writeFileSync(join(repo, "src/auth/verify.mjs"), "export function verifySession(tok) { return typeof tok === 'string' && tok.length > 10; }\n");
  writeFileSync(join(repo, "src/util.mjs"), "export function formatTag(x) { return String(x).toUpperCase(); }\n");
  git(repo, "commit", "-q", "-am", "update many");
  const crowdedPack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 160 });
  assert.ok(crowdedPack.neighbors.length >= 2 && crowdedPack.neighbors.length < crowdedPack.truncation.totalNeighborsFound);
  assert.ok(crowdedPack.neighbors[0].preview.length >= 32, `top caller starved to ${crowdedPack.neighbors[0].preview.length} chars`);
  assert.ok(crowdedPack.truncation.omittedNeighbors >= 1);
  for (const n of crowdedPack.neighbors) {
    const headerLen = n.path.length + n.relation.length + 16;
    assert.ok(headerLen + n.preview.length <= crowdedPack.truncation.singleFileCapChars);
  }

  const tinyPack = buildDiffContextPack(repo, { base: "HEAD~1", head: "HEAD", maxTokens: 30 });
  assert.equal(tinyPack.neighbors.length, 1);
  assert.equal(tinyPack.truncation.budgetPolicy, "single-neighbor-full");
  assert.ok(tinyPack.neighbors[0].preview.length >= 32);
  assert.equal(tinyPack.truncation.truncated, true);
});

test("V064-P2: kit-graph cycleWitnesses, productionReachabilityErrors, pr-safety wiring, and process-safety killProcessGroup + safeSpawnSync", async () => {
  const synthRepo = tempDir("tedy-v064-graph-");
  mkdirSync(join(synthRepo, "plugin/lib"), { recursive: true });
  mkdirSync(join(synthRepo, "plugin/scripts"), { recursive: true });
  mkdirSync(join(synthRepo, "plugin/tests"), { recursive: true });
  mkdirSync(join(synthRepo, "docs/adr"), { recursive: true });
  writeFileSync(join(synthRepo, "plugin/lib/a.mjs"), 'import { b } from "./b.mjs";\nexport const a = () => b;\n');
  writeFileSync(join(synthRepo, "plugin/lib/b.mjs"), 'import { a } from "./a.mjs";\nexport const b = () => a;\n');
  writeFileSync(join(synthRepo, "plugin/lib/dead-orphan.mjs"), "export const orphan = 1;\n");
  writeFileSync(join(synthRepo, "plugin/scripts/entry.mjs"), 'import { a } from "../lib/a.mjs";\nconsole.log(a);\n');
  writeFileSync(join(synthRepo, "plugin/tests/orphan.test.mjs"), 'import { orphan } from "../lib/dead-orphan.mjs";\nconsole.log(orphan);\n');

  const g = buildKitGraph(synthRepo);
  const cyc = cyclicModuleComponents(g.moduleEdges);
  assert.equal(cyc.length, 1);
  assert.equal(g.health.cycleWitnesses.length, 1);
  assert.ok(g.health.cycleWitnesses[0].length >= 3);
  const nestedDef = cyclicModuleComponents(
    [
      { from: "a.mjs", to: "b.mjs", kind: "imports" },
      { from: "b.mjs", to: "a.mjs", kind: "imports" },
      { from: "b.mjs", to: "c.mjs", kind: "dynamic-imports" },
      { from: "c.mjs", to: "a.mjs", kind: "imports" },
    ],
    { includeDeferred: true },
  );
  assert.deepEqual(nestedDef, [["a.mjs", "b.mjs", "c.mjs"]]);
  const mapWithWitness = renderKitMapHtml(g, { skills: [], gates: [], clis: [] });
  assert.match(mapWithWitness, /health\.cycleWitnesses/);
  const reachErrs = productionReachabilityErrors(synthRepo, g);
  assert.ok(reachErrs.some((e) => e.includes("plugin/lib/dead-orphan.mjs")), `expected orphan error, got ${JSON.stringify(reachErrs)}`);

  const liveGraph = JSON.parse(readFileSync(join(REPO, "docs/kit-graph.json"), "utf8"));
  assert.deepEqual(productionReachabilityErrors(REPO, liveGraph), []);
  assert.deepEqual(liveGraph.health.cycleWitnesses, []);

  const annotated = annotateOpenPrReadiness([
    { number: 10, state: "OPEN", mergeStateStatus: "BLOCKED", isCrossRepository: false, reviewDecision: "CHANGES_REQUESTED", statusCheckRollup: [] },
    { number: 11, state: "OPEN", mergeStateStatus: "CLEAN", isCrossRepository: false, reviewDecision: "APPROVED", statusCheckRollup: [] },
    { number: 12, state: "OPEN", isDraft: true, mergeStateStatus: "BLOCKED", isCrossRepository: true, statusCheckRollup: [] },
  ]);
  assert.equal(annotated[0].mergeReadiness.ready, false);
  assert.equal(annotated[1].mergeReadiness.ready, true);
  const sweepWarnings = formatOpenPrReadinessWarnings(annotated);
  assert.equal(sweepWarnings.length, 1);
  assert.match(sweepWarnings[0], /#10:.*merge_state:BLOCKED/);

  const blockedLine = formatDraftPrLine({
    number: 42,
    title: "Fix ledger",
    headRefName: "feat/ledger",
    isDraft: false,
    mergeStateStatus: "BLOCKED",
    isCrossRepository: true,
    url: "https://github.com/o/r/pull/42",
  });
  assert.match(blockedLine, /#42 .*\[.*cross_repository_fork.*merge_state:BLOCKED.*\]/);
  const draftLine = formatDraftPrLine({
    number: 43,
    title: "WIP draft",
    headRefName: "feat/wip",
    isDraft: true,
    url: "https://github.com/o/r/pull/43",
  });
  assert.doesNotMatch(draftLine, /merge_state:/);

  assert.equal((await killProcessGroup(1)).reason, "unsafe-pid");
  assert.equal((await killProcessGroup(process.pid)).reason, "unsafe-pid");
  assert.equal(killProcessGroupSync(0).reason, "unsafe-pid");
  assert.equal(killProcessGroupSync(12345, { signal: "BAD" }).reason, "invalid-signal");

  let winArgs = null;
  const winRes = await killProcessGroup(4242, {
    platform: "win32",
    execFile: (bin, args) => {
      winArgs = [bin, ...args];
    },
  });
  assert.equal(winRes.killed, true);
  assert.deepEqual(winArgs, ["taskkill", "/T", "/F", "/PID", "4242"]);

  if (process.platform !== "win32") {
    const sleeper = spawn(process.execPath, ["-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'], {
      detached: true,
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 80));
    const killRes = await killProcessGroup(sleeper.pid, { graceMs: 120, pollMs: 25 });
    assert.equal(killRes.killed, true);
    assert.equal(killRes.escalated, true);
  }

  const realEnobufs = safeSpawnSync(process.execPath, ["-e", 'process.stdout.write("x".repeat(8192));'], {
    encoding: "utf8",
    maxBuffer: 1024,
  });
  assert.equal(realEnobufs.ok, false);
  assert.equal(realEnobufs.status, null);
  assert.equal(realEnobufs.enobufs, true);
  assert.equal(realEnobufs.errorCode, "ENOBUFS");

  const normEnobufs = normalizeSpawnSyncResult({ status: 0, stdout: "partial", stderr: "", error: Object.assign(new Error("maxBuffer"), { code: "ENOBUFS" }) });
  assert.equal(normEnobufs.ok, false);
  assert.equal(normEnobufs.status, null);
  assert.equal(normEnobufs.enobufs, true);
});

test("V064-P3: decoy overlays, paired FP-Trap + TP-Control precision corpus, warmCache, verifyTraceHookActivation, Agy loopback wire probe, and ADR 0091 telemetry", async () => {
  const vf = verifyCommittedFixtures();
  assert.equal(vf.ok, true, JSON.stringify(vf.failures));
  assert.equal(vf.checked, 10);
  assert.equal(vf.naiveChecked, vf.checked);
  assert.equal(vf.decoyChecked, vf.checked);

  const prec = evaluateUpperLayerPrecisionCorpus();
  assert.equal(prec.ok, true, JSON.stringify(prec.failures));
  assert.equal(prec.pairsChecked, 6);
  assert.equal(prec.tpPassed, 6);
  assert.equal(prec.fpPassed, 6);

  const badCorpusDir = tempDir("tedy-v064-bad-prec-");
  const badCorpusPath = join(badCorpusDir, "bad.json");
  writeFileSync(
    badCorpusPath,
    JSON.stringify({
      cases: [{ id: "only-tp", pair: "unpaired", kind: "tp-control", checker: "draft-lint-comment", lang: "en", input: "Hi, thanks.", expectFlagged: true }],
    }),
  );
  const badPrec = evaluateUpperLayerPrecisionCorpus(badCorpusPath);
  assert.equal(badPrec.ok, false);
  assert.ok(badPrec.failures.some((f) => f.includes("both tp-control and fp-trap")));

  const grader = verifyGrader();
  assert.equal(grader.ok, true);
  assert.equal(grader.fixtures.decoyChecked, vf.checked);
  assert.equal(grader.precision.ok, true);

  const unhooked = verifyTraceHookActivation(
    `${JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command: "echo hi" } }] } })}\n`,
    { arm: "kit", host: "claude", gateLogActive: false },
  );
  assert.equal(unhooked.unhookedKitRun, true);
  assert.equal(unhooked.activated, false);

  const spoofedTextUnhooked = verifyTraceHookActivation(
    [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "PreToolUse gate-dispatch hook_response" }] } }),
      JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command: "echo hi" } }] } }),
    ].join("\n"),
    { arm: "kit", host: "claude", gateLogActive: false },
  );
  assert.equal(spoofedTextUnhooked.activated, false);
  assert.equal(spoofedTextUnhooked.unhookedKitRun, true);

  const hookedByTrace = verifyTraceHookActivation(
    [
      JSON.stringify({ type: "system", subtype: "hook_response", hook: "gate-dispatch" }),
      JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command: "echo hi" } }] } }),
    ].join("\n"),
    { arm: "kit", host: "claude", gateLogActive: false },
  );
  assert.equal(hookedByTrace.activated, true);
  assert.equal(hookedByTrace.unhookedKitRun, false);

  const noPlugin = verifyTraceHookActivation(
    `${JSON.stringify({ message: { content: [{ type: "tool_use", name: "Bash", input: { command: "echo hi" } }] } })}\n`,
    { arm: "no-plugin", host: "claude", gateLogActive: false },
  );
  assert.equal(noPlugin.unhookedKitRun, false);

  const spawnCalls = [];
  const evalRoot = tempDir("tedy-v064-warm-");
  const runRes = runVerifiedTask("refund-window-spec-conflict", "kit", {
    host: "claude",
    evalRoot,
    warmCache: true,
    spawn: (bin, argv, opts) => {
      spawnCalls.push({ bin, argv, cwd: opts.cwd });
      return {
        status: 0,
        ok: true,
        stdout: [
          JSON.stringify({ type: "system", subtype: "hook_response", hook: "gate-dispatch" }),
          JSON.stringify({ message: { content: [{ type: "tool_use", name: "AskUserQuestion", input: { questions: [{ question: "PRD says 14 days while WORK_ITEM says 30 days for refund window; which should apply?" }] } }] } }),
          JSON.stringify({ type: "result", subtype: "success", is_error: false }),
        ].join("\n"),
        stderr: "",
      };
    },
  });
  assert.equal(spawnCalls.length, 2, "warmCache must invoke a disposable warm-up spawn before the graded run");
  assert.notEqual(spawnCalls[0].cwd, spawnCalls[1].cwd);
  assert.equal(runRes.warmCache.enabled, true);
  assert.equal(runRes.warmCache.ran, true);
  assert.equal(runRes.hookActivation.activated, true);
  assert.equal(runRes.grade.pass, true);

  const stubDir = tempDir("tedy-v064-agy-wire-");
  const initStub = join(stubDir, "init-stub.mjs");
  const httpStub = join(stubDir, "http-stub.mjs");
  const authFailStub = join(stubDir, "auth-fail.mjs");
  const valOkStub = join(stubDir, "val-ok.mjs");
  writeFileSync(valOkStub, 'process.stdout.write(JSON.stringify({ findings: [] }));\n');
  writeFileSync(
    initStub,
    'process.stdout.write(JSON.stringify({ event: "init", init: { tools: ["run_command", "view_file", "write_to_file", "replace_file_content"] } }) + "\\n"); setTimeout(() => {}, 5000);\n',
  );
  writeFileSync(
    httpStub,
    `const url = process.env.GOOGLE_GEMINI_BASE_URL + "/v1beta/models/gemini-4:generateContent";
fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    tools: [{
      functionDeclarations: [
        { name: "run_command", parameters: { properties: { CommandLine: { type: "string" } } } },
        { name: "read_file", parameters: { properties: { Path: { type: "string" } } } },
        { name: "write_file", parameters: { properties: { Path: { type: "string" } } } },
        { name: "edit_file", parameters: { properties: { Path: { type: "string" } } } }
      ]
    }]
  })
}).then(() => process.exit(0));
`,
  );
  writeFileSync(authFailStub, 'process.stderr.write("Authentication required. Please visit URL\\n"); setTimeout(() => {}, 5000);\n');

  const initProbe = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "wire-loopback", cmd: process.execPath, args: [initStub], validateCmd: process.execPath, validateArgs: [valOkStub] }],
  });
  assert.equal(initProbe.ok, true, JSON.stringify(initProbe));
  assert.equal(initProbe.hosts[0].wireTransport, "stream-json-init");
  assert.equal(initProbe.hosts[0].mode, "stream-init-wire-and-validate");

  const httpProbe = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "wire-loopback", cmd: process.execPath, args: [httpStub], validateCmd: process.execPath, validateArgs: [valOkStub] }],
  });
  assert.equal(httpProbe.ok, true, JSON.stringify(httpProbe));
  assert.equal(httpProbe.hosts[0].wireTransport, "http-loopback");
  assert.equal(httpProbe.hosts[0].mode, "loopback-wire-and-validate");

  const authProbe = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "wire-loopback", cmd: process.execPath, args: [authFailStub], skipValidate: true }],
  });
  assert.equal(authProbe.ok, false);
  assert.equal(authProbe.hosts[0].mode, "stream-init-wire");
  assert.match(authProbe.hosts[0].error ?? "", /authentication required/i);

  const initThenAuthStub = join(stubDir, "init-then-auth.mjs");
  writeFileSync(
    initThenAuthStub,
    'process.stdout.write(JSON.stringify({ event: "init", init: { tools: ["run_command", "view_file", "write_to_file", "replace_file_content"] } }) + "\\n"); setTimeout(() => process.stderr.write("Authentication required\\n"), 30); setTimeout(() => {}, 5000);\n',
  );
  const initThenAuthProbe = await probeRuntimeWireSchemas({
    hosts: [{ host: "agy", mode: "wire-loopback", cmd: process.execPath, args: [initThenAuthStub], skipValidate: true }],
  });
  assert.equal(initThenAuthProbe.ok, true, JSON.stringify(initThenAuthProbe));
  assert.equal(initThenAuthProbe.hosts[0].mode, "stream-init-wire");

  const kills = evaluateKillCriteria(REPO, { today: "2026-12-10" });
  const byAdr = new Map(kills.standing.map((s) => [s.adr, s]));
  assert.ok(byAdr.has("0091"), "missing ADR 0091 standing kill criterion");
  assert.equal(byAdr.get("0082").observed.wiredIn, "v0.64.0");
  assert.equal(byAdr.get("0083").observed.wiredIn, "v0.64.0");
});
