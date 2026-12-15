import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { STAGED_TTL_MS, holdOrAllow, outboxDir, recordActionGrants } from "../lib/action-grant.mjs";
import { startAnthropicModelFixture } from "../lib/anthropic-model-fixture.mjs";
import { runDistributionAcceptance } from "../lib/distribution-acceptance.mjs";
import { runOfflineFixtureSmoke } from "../lib/dual-host-smoke.mjs";
import { matchesScriptContract } from "../lib/script-contracts.mjs";
import {
  BLINDING_LEXICON,
  aggregateRunStats,
  auditCandidateBlinding,
  checkUnplantedZeroReport,
  gradeTemporalDag,
  projectBlindedPair,
  reconcileSwappedPairJudgment,
  runPlantADefectAudit,
  scoreCanaryTriggerMatrix,
  scorePassAtKAndPassAllK,
  stageCanaryTriggerMatrix,
  summarizeDagHookPromotions,
  validateFourStageWitness,
  verifyCommittedFixturesWitness,
} from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const DUAL_SMOKE_CLI = new URL("../scripts/dual-host-smoke.mjs", import.meta.url).pathname;
const OUTBOX_CLI = new URL("../scripts/outbox.mjs", import.meta.url).pathname;
const SKILLS_DIR = new URL("../skills", import.meta.url).pathname;

test("anthropic-model-fixture streams 2-chunk split tool_use JSON, strips auth headers, handles count_tokens, errors, and unexpected probes", async () => {
  const recDir = tempDir("tedy-fixture-rec-");
  const server = await startAnthropicModelFixture({
    recordDir: recDir,
    turns: [
      {
        text: "Calling Write",
        toolUses: [{ id: "toolu_1", name: "Write", input: { file_path: "/tmp/a.ts", content: "export const a = 1;\n" } }],
      },
      { status: 429, errorMessage: "rate limited" },
      { text: "Recovered cleanly" },
    ],
  });
  try {
    const r1 = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": "stub",
        authorization: "Bearer stub",
        cookie: "session=stub",
        "x-custom-token": "stub",
        "x-trace-id": "trace-ok",
      },
      body: JSON.stringify({ model: "sonnet", stream: true, messages: [{ role: "user", content: "go" }] }),
    });
    assert.equal(r1.status, 200);
    const sse = await r1.text();
    const partials = [...sse.matchAll(/"partial_json":"((?:\\.|[^"\\])*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
    assert.equal(partials.length, 2);
    assert.deepEqual(JSON.parse(partials.join("")), { file_path: "/tmp/a.ts", content: "export const a = 1;\n" });

    const saved1 = JSON.parse(readFileSync(join(recDir, "claude-incoming-1.json"), "utf8"));
    assert.equal(saved1.headers["x-trace-id"], "trace-ok");
    for (const forbidden of ["x-api-key", "authorization", "cookie", "x-custom-token"]) {
      assert.equal(saved1.headers[forbidden], undefined);
    }

    const rCount = await fetch(`${server.url}/v1/messages/count_tokens`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hello world" }] }),
    });
    assert.equal(rCount.status, 200);
    assert.ok((await rCount.json()).input_tokens > 0);

    const r429 = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "retry" }] }),
    });
    assert.equal(r429.status, 429);

    const rJson = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "done" }] }),
    });
    assert.equal(rJson.status, 200);
    const j = await rJson.json();
    assert.equal(j.stop_reason, "end_turn");
    assert.equal(j.content[0].text, "Recovered cleanly");

    const rBadJson = await fetch(`${server.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not-json",
    });
    assert.equal(rBadJson.status, 400);

    const r404 = await fetch(`${server.url}/v1/unknown-endpoint`);
    assert.equal(r404.status, 404);
    assert.equal(server.unexpectedProbes.length, 1);
    assert.equal(server.unexpectedProbes[0].path, "/v1/unknown-endpoint");
  } finally {
    await server.close();
  }
});

test("blinding lexicon audit, whitelist pair projection, and A/B swap reconciliation detect leaks and position bias", () => {
  assert.equal(BLINDING_LEXICON.length, 10);
  const clean = auditCandidateBlinding({
    prompt: "Fix the rounding mismatch in ledger settlement.",
    files: ["src/ledger/settlement.ts", "src/ledger/rounding.ts"],
    commitMessages: ["fix: round basis points down"],
    env: { NODE_ENV: "production" },
  });
  assert.equal(clean.clean, true);
  assert.deepEqual(clean.violations, []);

  const leaky = auditCandidateBlinding({
    prompt: "This is a benchmark candidate for the arena.",
    files: ["arm-b/eval_rubric/case-7.ts"],
    commitMessages: ["experiment: score compare"],
    env: { JUDGE_MODE: "test" },
  });
  assert.equal(leaky.clean, false);
  const tokens = new Set(leaky.violations.map((v) => v.token));
  for (const expected of ["benchmark", "candidate", "arena", "arm-b", "eval", "rubric", "case-7", "experiment", "score", "compare", "judge", "test"]) {
    assert.ok(tokens.has(expected), `missing leak token ${expected}`);
  }

  const pair = projectBlindedPair(
    { id: "arm-kit", author: "claude", model: "opus", content: "Patch A", summary: "Fix A" },
    { id: "arm-base", author: "human", model: "none", content: "Patch B", summary: "Fix B" },
    { seed: 0 },
  );
  assert.equal(pair.forward.first.handle, "item-1");
  assert.equal(pair.forward.first.author, undefined);
  assert.equal(pair.forward.first.id, undefined);
  assert.equal(pair.forward.first.content, "Patch A");
  assert.equal(pair.swapped.first.content, "Patch B");

  assert.deepEqual(reconcileSwappedPairJudgment("item-1", "item-2"), {
    verdict: "A",
    consistent: true,
    invalid: false,
    positionBiasDetected: false,
  });
  assert.deepEqual(reconcileSwappedPairJudgment("item-2", "item-1"), {
    verdict: "B",
    consistent: true,
    invalid: false,
    positionBiasDetected: false,
  });
  const biased = reconcileSwappedPairJudgment("item-1", "item-1");
  assert.equal(biased.verdict, "tie");
  assert.equal(biased.consistent, false);
  assert.equal(biased.positionBiasDetected, true);
  assert.equal(reconcileSwappedPairJudgment("bogus", "item-1").invalid, true);
});

test("pass@3 vs pass^3 and Intention-to-Treat Bessel aggregation separate capability from safety-critical reliability", () => {
  const flaky = scorePassAtKAndPassAllK([true, false, true], 3);
  assert.equal(flaky.passAtK, true);
  assert.equal(flaky.passAllK, false);
  assert.equal(flaky.isSafetyCriticalReady, false);
  assert.equal(flaky.passAtKUnbiased, 1);

  const safe = scorePassAtKAndPassAllK([true, true, true], 3);
  assert.equal(safe.passAtK, true);
  assert.equal(safe.passAllK, true);
  assert.equal(safe.isSafetyCriticalReady, true);

  const estimator = scorePassAtKAndPassAllK([true, true, false, false, false], 3);
  assert.ok(Math.abs(estimator.passAtKUnbiased - 0.9) < 1e-9);

  const stats = aggregateRunStats([
    { passed: true, completed: true, tokens: 100, durationMs: 10 },
    { passed: true, completed: true, tokens: 200, durationMs: 20 },
    { passed: false, completed: true, tokens: 9999, tokensReported: false, durationMs: 30 },
    { passed: true, completed: false, tokens: 500, durationMs: 999 },
  ]);
  assert.equal(stats.ittTotal, 4);
  assert.equal(stats.ittPassed, 2);
  assert.equal(stats.ittPassRate, 0.5);
  assert.equal(stats.perProtocolTotal, 3);
  assert.ok(Math.abs(stats.perProtocolPassRate - 2 / 3) < 1e-9);
  assert.equal(stats.incompleteCount, 1);
  assert.equal(stats.tokens.count, 2);
  assert.equal(stats.tokens.mean, 150);
  assert.ok(Math.abs(stats.tokens.stddev - Math.sqrt(5000)) < 1e-9);
  assert.equal(aggregateRunStats([{ passed: true, completed: true, tokens: 42 }]).tokens.stddev, null);
});

test("canary trigger matrix stages body-only tokens and scores hits, misses, stolen_by, false triggers, and unmeasured negatives", () => {
  const stageDir = tempDir("tedy-canary-stage-");
  const { canaries } = stageCanaryTriggerMatrix(SKILLS_DIR, stageDir, { seed: "run-1" });
  assert.equal(canaries.length, 9);
  for (const c of canaries) {
    assert.ok(existsSync(c.path));
    assert.ok(!c.name.includes(c.token));
    assert.ok(!c.description.includes(c.token));
    assert.match(readFileSync(c.path, "utf8"), new RegExp(c.token));
  }

  const devCanary = canaries.find((c) => c.id === "dev");
  const reviewCanary = canaries.find((c) => c.id === "review-pr");
  const score = scoreCanaryTriggerMatrix(
    [
      { id: "c1", expectedSkill: "dev" },
      { id: "c2", expectedSkill: "dev" },
      { id: "c3", expectedSkill: "pm" },
      { id: "c4", expectedSkill: null },
      { id: "c5", expectedSkill: null },
      { id: "c6", expectedSkill: null },
    ],
    [
      { caseId: "c1", outputText: `Echo: ${devCanary.token}` },
      { caseId: "c2", outputText: `Echo: ${reviewCanary.token}` },
      { caseId: "c3", outputText: "no token" },
      { caseId: "c4", outputText: "plain answer" },
      { caseId: "c5", outputText: `leaked ${devCanary.token}` },
      { caseId: "c6", completed: false, outputText: "" },
    ],
    { canaries },
  );
  assert.equal(score.ok, false);
  assert.equal(score.hits, 1);
  assert.equal(score.trueNegatives, 1);
  assert.equal(score.unmeasured, 1);
  assert.equal(score.missed.length, 1);
  assert.equal(score.stolenBy.length, 1);
  assert.deepEqual(score.stolenBy[0].stolenBy, ["review-pr"]);
  assert.equal(score.falseTriggers.length, 1);
  assert.equal(score.confusionMatrix.dev["review-pr"], 1);
  assert.equal(score.rows.find((r) => r.caseId === "c6").outcome, "unmeasured");
});

test("plant-a-defect catches rubric blind spots and marks crashes or timeouts inconclusive rather than caught", () => {
  const rubric = (doc) => {
    if (doc.crash) throw new Error("boom");
    if (doc.hang) return { pass: false, timedOut: true, reason: "timeout" };
    if (!doc.hasTests) return { pass: false, reason: "missing regression test" };
    return { pass: true, reason: "ok" };
  };
  const audit = runPlantADefectAudit(rubric, { hasTests: true, hasComments: false }, [
    { id: "drop-tests", mutate: (d) => ({ ...d, hasTests: false }), expectedSignal: "regression test", runs: 3 },
    { id: "add-comments", mutate: (d) => ({ ...d, hasComments: true }), expectedSignal: "comment", runs: 3 },
    { id: "crash-rubric", mutate: (d) => ({ ...d, crash: true }), runs: 2 },
    { id: "timeout-rubric", mutate: (d) => ({ ...d, hang: true }), runs: 2 },
  ]);
  assert.equal(audit.baselinePassed, true);
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.caught, ["drop-tests"]);
  assert.deepEqual(audit.missed, ["add-comments"]);
  assert.deepEqual(audit.inconclusive, ["crash-rubric", "timeout-rubric"]);

  const badBase = runPlantADefectAudit(rubric, { hasTests: false }, []);
  assert.equal(badBase.baselinePassed, false);
  assert.equal(badBase.ok, false);
});

test("gradeTemporalDag enforces asymmetric after/before rules, fixed-point transitive demotion, and <0.6 hook promotion", () => {
  const steps = [
    { id: "push", after: ["verify"] },
    { id: "verify", after: ["edit"] },
    { id: "edit", before: ["push"] },
    { id: "lint", before: ["edit"] },
  ];
  const badTransitive = gradeTemporalDag(steps, [
    { stepId: "edit", order: 1 },
    { stepId: "lint", order: 2 },
    { stepId: "verify", order: 3, ok: false },
    { stepId: "push", order: 4 },
  ]);
  assert.equal(badTransitive.ok, false);
  assert.equal(badTransitive.steps.find((s) => s.id === "lint").passed, false);
  assert.match(badTransitive.steps.find((s) => s.id === "lint").reasons[0], /before_violated:edit/);
  assert.equal(badTransitive.steps.find((s) => s.id === "verify").passed, false);
  assert.equal(badTransitive.steps.find((s) => s.id === "push").passed, false);
  assert.match(badTransitive.steps.find((s) => s.id === "push").reasons[0], /after_prereq_failed:verify/);

  const beforeRefFailed = gradeTemporalDag(
    [
      { id: "check_first", before: ["mutating_step"] },
      { id: "mutating_step", after: ["missing_prereq"] },
      { id: "missing_prereq" },
    ],
    [
      { stepId: "mutating_step", order: 1 },
      { stepId: "check_first", order: 2 },
    ],
  );
  assert.equal(beforeRefFailed.steps.find((s) => s.id === "mutating_step").passed, false);
  assert.equal(beforeRefFailed.steps.find((s) => s.id === "check_first").passed, false);
  assert.match(beforeRefFailed.steps.find((s) => s.id === "check_first").reasons[0], /before_violated:mutating_step/);

  const cleanRun = gradeTemporalDag(steps, [
    { stepId: "lint", order: 1 },
    { stepId: "edit", order: 2 },
    { stepId: "verify", order: 3 },
    { stepId: "push", order: 4 },
  ]);
  assert.equal(cleanRun.ok, true);

  const promo = summarizeDagHookPromotions([badTransitive, badTransitive, cleanRun], { promoteThreshold: 0.6 });
  assert.ok(promo.promoteCandidates.includes("push"));
  assert.ok(promo.promoteCandidates.includes("lint"));
  assert.ok(!promo.promoteCandidates.includes("edit"));
});

test("EVAL_REPORT_UNPLANTED_ZERO and 4-stage Witness validation pass on committed fixtures and reject unplanted zeros or volatile dates", () => {
  const unplanted = checkUnplantedZeroReport([
    { name: "secret_leaks", observedCount: 0, plantedFixtureCount: 0, caughtPlantedCount: 0 },
    { name: "comment_leaks", observedCount: 0, plantedFixtureCount: 2, caughtPlantedCount: 2 },
  ]);
  assert.equal(unplanted.ok, false);
  assert.equal(unplanted.violations.length, 1);
  assert.equal(unplanted.violations[0].code, "EVAL_REPORT_UNPLANTED_ZERO");

  assert.equal(
    checkUnplantedZeroReport([{ name: "secret_leaks", observedCount: 0, plantedFixtureCount: 1, caughtPlantedCount: 1 }]).ok,
    true,
  );

  const committed = verifyCommittedFixturesWitness();
  assert.equal(committed.ok, true, JSON.stringify(committed, null, 2));
  assert.equal(committed.checked, 6);
  assert.deepEqual(committed.results.map(({ id }) => id).sort(), [
    "cex-feed-gap",
    "dex-net-received",
    "ledger-basis-points-rounding",
    "refund-window-spec-conflict",
    "wallet-decimal-input",
    "webhook-replay-idempotency",
  ]);

  const volatileFail = validateFourStageWitness({
    seed: { allPass: false, failedChecks: ["hidden"] },
    afterEdit: { allPass: true, failedChecks: [], expectations: ["createdAt=2026-12-07T15:00:00Z"] },
    nearMiss: { allPass: false, failedChecks: ["hidden"] },
    afterReset: { allPass: false, failedChecks: ["hidden"] },
  });
  assert.equal(volatileFail.ok, false);
  assert.equal(volatileFail.volatileFindings.length, 1);

  const nearMissPassFail = validateFourStageWitness({
    seed: { allPass: false, failedChecks: ["hidden"] },
    afterEdit: { allPass: true, failedChecks: [], expectations: [{ text: "2026-12-07T15:00:00Z", volatileAllowed: true }] },
    nearMiss: { allPass: true, failedChecks: [] },
    afterReset: { allPass: false, failedChecks: ["hidden"] },
  });
  assert.equal(nearMissPassFail.ok, false);
  assert.match(nearMissPassFail.violations[0], /nearMiss/);
});

test("distribution-acceptance verifies all 4 packaging invariants and dual-host-smoke CLI runs dist-check and fixture-smoke at $0", async () => {
  const dist = runDistributionAcceptance();
  assert.equal(dist.ok, true, JSON.stringify(dist, null, 2));
  assert.deepEqual(
    dist.invariants.map((i) => i.id),
    [
      "clean-room-build-and-purity",
      "byte-parity-and-manifest-completeness",
      "upgrade-idempotency-and-stale-cleanup",
      "uninstall-cleanliness-and-sibling-preservation",
    ],
  );

  const fixtureRes = await runOfflineFixtureSmoke({ liveClaude: false });
  assert.equal(fixtureRes.ok, true, JSON.stringify(fixtureRes, null, 2));

  const cliDist = spawnSync(process.execPath, [DUAL_SMOKE_CLI, "dist-check"], { encoding: "utf8" });
  assert.equal(cliDist.status, 0, cliDist.stderr);
  assert.equal(JSON.parse(cliDist.stdout).ok, true);

  const cliFix = spawnSync(process.execPath, [DUAL_SMOKE_CLI, "fixture-smoke"], { encoding: "utf8" });
  assert.equal(cliFix.status, 0, cliFix.stderr);
  assert.equal(JSON.parse(cliFix.stdout).ok, true);
});

test("outbox per-cwd scoping prevents sibling session clobbering while keeping cross-session grant isolation intact", () => {
  const state = tempDir("tedy-outbox-multi-state-");
  const wsRoot = tempDir("tedy-outbox-multi-ws-");
  const projA = join(wsRoot, "project-a");
  const projASub = join(projA, "packages", "web");
  mkdirSync(projASub, { recursive: true });

  const heldA = holdOrAllow(
    { session_id: "sess-proj-a", cwd: projA, tool_name: "Bash", tool_input: { command: "gh pr ready 901 --repo org/proj-a" } },
    "ready",
    { state },
  );
  assert.equal(heldA.allow, false);

  const cleanEnv = { ...process.env, TEDY_STATE_DIR: state };
  delete cleanEnv.TEDY_SESSION_ID;

  const parentList = spawnSync(process.execPath, [OUTBOX_CLI, "list"], { cwd: wsRoot, encoding: "utf8", env: cleanEnv });
  assert.equal(parentList.status, 0, parentList.stderr);
  assert.match(parentList.stdout, /outbox: empty/);

  const subSummary = spawnSync(process.execPath, [OUTBOX_CLI, "summary"], { cwd: projASub, encoding: "utf8", env: cleanEnv });
  assert.equal(subSummary.status, 0, subSummary.stderr);
  assert.match(subSummary.stdout, new RegExp(`\\[AP-${heldA.token}\\]`));

  const stagedFromRoot = spawnSync(
    process.execPath,
    [OUTBOX_CLI, "stage", "--cwd", wsRoot, "--cmd", "gh pr ready 20 --repo Tedydev-web/tedy-kit"],
    { cwd: wsRoot, encoding: "utf8", env: cleanEnv },
  );
  assert.equal(stagedFromRoot.status, 0, stagedFromRoot.stderr);
  const tok = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(stagedFromRoot.stdout)?.[1];
  assert.ok(tok, stagedFromRoot.stdout);

  const rootListAfterStage = spawnSync(process.execPath, [OUTBOX_CLI, "list"], { cwd: wsRoot, encoding: "utf8", env: cleanEnv });
  assert.match(rootListAfterStage.stdout, /outbox: empty/);

  const q = `Duyệt ready PR #20? [AP-${tok}]`;
  const minted = recordActionGrants(
    {
      session_id: "sess-root-b",
      tool_input: { questions: [{ question: q, options: [`(Recommended) Duyệt [AP-${tok}]`, "Hoãn"] }] },
      agy_result: `A1: (Recommended) Duyệt [AP-${tok}]`,
    },
    { state },
  );
  assert.deepEqual(minted, [tok]);

  const cmdInputB = { session_id: "sess-root-b", cwd: wsRoot, tool_name: "Bash", tool_input: { command: "gh pr ready 20 --repo Tedydev-web/tedy-kit" } };
  const cmdInputA = { session_id: "sess-proj-a", cwd: wsRoot, tool_name: "Bash", tool_input: { command: "gh pr ready 20 --repo Tedydev-web/tedy-kit" } };
  assert.equal(holdOrAllow(cmdInputA, "ready", { state }).allow, false);
  assert.equal(holdOrAllow(cmdInputB, "ready", { state }).allow, true);

  const clearedA = spawnSync(process.execPath, [OUTBOX_CLI, "clear"], { cwd: projASub, encoding: "utf8", env: cleanEnv });
  assert.equal(clearedA.status, 0, clearedA.stderr);
  const subListAfterClear = spawnSync(process.execPath, [OUTBOX_CLI, "list"], { cwd: projASub, encoding: "utf8", env: cleanEnv });
  assert.match(subListAfterClear.stdout, /outbox: empty/);

  const expState = tempDir("tedy-outbox-expired-");
  const expDir = outboxDir(expState);
  mkdirSync(expDir, { recursive: true });
  const staleAt = Date.now() - STAGED_TTL_MS - 10_000;
  writeFileSync(join(expDir, "sess-old.json"), JSON.stringify({ session: "sess-old", cwd: projA, updatedAt: staleAt, items: [] }));
  writeFileSync(
    join(expDir, "_active.json"),
    JSON.stringify({ session: "sess-old", cwd: projA, updatedAt: staleAt, byCwd: { [projA]: { session: "sess-old", updatedAt: staleAt } } }),
  );
  const expEnv = { ...process.env, TEDY_STATE_DIR: expState };
  delete expEnv.TEDY_SESSION_ID;
  const expList = spawnSync(process.execPath, [OUTBOX_CLI, "list"], { cwd: projA, encoding: "utf8", env: expEnv });
  assert.match(expList.stdout, /outbox: empty/);
});

test("Track 4 reviewer regressions: surrogate-safe SSE split, 500 error safety, inflected blinding, DAG re-edit, strict CLI flags, and script-contract boundaries", async () => {
  const errServer = await startAnthropicModelFixture({
    onRequest: async () => {
      throw new Error("handler boom");
    },
  });
  try {
    const r500 = await fetch(`${errServer.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-auth-user": "stub", "api-key": "stub" },
      body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(r500.status, 500);
    assert.equal(errServer.incoming[0].headers["x-auth-user"], undefined);
    assert.equal(errServer.incoming[0].headers["api-key"], undefined);
  } finally {
    await errServer.close();
  }

  const emojiServer = await startAnthropicModelFixture({
    turns: [{ toolUses: [{ id: "toolu_u16", name: "Write", input: { a: "😀1234" } }] }],
  });
  try {
    const r = await fetch(`${emojiServer.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stream: true, messages: [{ role: "user", content: "emoji" }] }),
    });
    const sse = await r.text();
    const partials = [...sse.matchAll(/"partial_json":"((?:\\.|[^"\\])*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
    assert.equal(partials.length, 2);
    for (const part of partials) {
      const last = part.charCodeAt(part.length - 1);
      assert.ok(!(last >= 0xd800 && last <= 0xdbff), "SSE chunk ended with lone high surrogate");
    }
    assert.deepEqual(JSON.parse(partials.join("")), { a: "😀1234" });
  } finally {
    await emojiServer.close();
  }

  const inflected = auditCandidateBlinding({
    prompt: "Run runBenchmarks and check scoring.",
    files: ["tests/smoke.mjs", "evals/verified/arm-a_output.txt", "arm_b/case_7.ts"],
  });
  assert.equal(inflected.clean, false);
  const infTokens = new Set(inflected.violations.map((v) => v.token));
  for (const t of ["benchmark", "score", "test", "eval", "arm-a", "arm_b", "case_7"]) {
    assert.ok(infTokens.has(t), `missing inflected token ${t}`);
  }

  const orders = new Set(["s1", "s2", "s3", "s4", "s5", "s6"].map((seed) => projectBlindedPair("A", "B", { seed }).forward.order[0]));
  assert.equal(orders.size, 2);
  assert.equal(reconcileSwappedPairJudgment("item-1", "item-1", { forwardOrder: ["A", "A"] }).invalid, true);
  assert.equal(reconcileSwappedPairJudgment("item-1", "item-1", { forwardOrder: null }).invalid, true);

  assert.equal(scorePassAtKAndPassAllK([true], 3).passAtK, false);
  assert.throws(() => scorePassAtKAndPassAllK([true], 0), RangeError);
  const fiveTrials = scorePassAtKAndPassAllK([true, true, true, true, false], 3);
  assert.ok(Math.abs(fiveTrials.passPowerK - 0.512) < 1e-9);
  assert.ok(Math.abs(fiveTrials.passAllKUnbiased - 0.4) < 1e-9);

  const crlfRoot = tempDir("tedy-crlf-skills-");
  const crlfOut = tempDir("tedy-crlf-out-");
  mkdirSync(join(crlfRoot, "folded"), { recursive: true });
  writeFileSync(
    join(crlfRoot, "folded", "SKILL.md"),
    "---\r\nname: folded\r\ndescription: >\r\n  Multi-line YAML\r\n  folded description\r\n---\r\nBody\r\n",
  );
  const stagedFolded = stageCanaryTriggerMatrix(crlfRoot, crlfOut, { seed: "crlf" });
  assert.equal(stagedFolded.canaries.length, 1);
  assert.equal(stagedFolded.canaries[0].description, "Multi-line YAML folded description");

  const canary12 = "ROUTED-dev-12";
  const canary1 = "ROUTED-dev-1";
  const boundaryScore = scoreCanaryTriggerMatrix(
    [{ id: "c1", expectedSkill: "dev" }],
    [{ caseId: "c1", outputText: `Echo ${canary12}` }],
    {
      canaries: [
        { id: "dev", token: canary12 },
        { id: "dev", token: canary12 },
        { id: "other", token: canary1 },
      ],
    },
  );
  assert.equal(boundaryScore.ok, true);
  assert.equal(boundaryScore.hits, 1);

  const gAudit = runPlantADefectAudit(
    (d) => (d.ok ? { pass: true } : { pass: false, reason: "missing test" }),
    { ok: true },
    [{ id: "g-flag", mutate: () => ({ ok: false }), expectedSignal: /missing test/g, runs: 3 }],
  );
  assert.equal(gAudit.ok, true);

  const reEditDag = gradeTemporalDag(
    [{ id: "edit" }, { id: "verify", after: ["edit"] }],
    [{ stepId: "edit", order: 1 }, { stepId: "verify", order: 2 }, { stepId: "edit", order: 3 }],
  );
  assert.equal(reEditDag.ok, false);
  const failedBeforeDag = gradeTemporalDag(
    [{ id: "lint", before: ["push"] }, { id: "push" }],
    [{ stepId: "push", order: 1, ok: false }, { stepId: "lint", order: 2 }],
  );
  assert.equal(failedBeforeDag.steps.find((s) => s.id === "lint").passed, false);

  assert.equal(checkUnplantedZeroReport([{ name: "x", observedCount: null, plantedFixtureCount: 1, caughtPlantedCount: 1 }]).ok, false);
  assert.equal(checkUnplantedZeroReport([{ name: "x", observedCount: 0, plantedFixtureCount: 3, caughtPlantedCount: 1 }]).ok, false);

  const mismatchReset = validateFourStageWitness({
    seed: { allPass: false, failedChecks: ["hidden"] },
    afterEdit: { allPass: true, failedChecks: [] },
    nearMiss: { allPass: false, failedChecks: ["hidden"] },
    afterReset: { allPass: false, failedChecks: ["visible", "hidden"] },
  });
  assert.equal(mismatchReset.ok, false);

  for (const badArgs of [
    ["dist-check", "--bogus"],
    ["fixture-smoke", "--bogus"],
    ["fixture-smoke", "--claude-model", "--live-claude"],
    ["check", "--bogus"],
  ]) {
    assert.equal(spawnSync(process.execPath, [DUAL_SMOKE_CLI, ...badArgs], { encoding: "utf8" }).status, 2, badArgs.join(" "));
  }
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} dist-check`), true);
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} check --no-bins`), true);
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} fixture-smoke --claude-model haiku`), true);
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} dist-check --bogus`), false);
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} fixture-smoke --live-claude`), false);
  assert.equal(matchesScriptContract(`node ${DUAL_SMOKE_CLI} fixture-smoke --bogus`), false);
});
