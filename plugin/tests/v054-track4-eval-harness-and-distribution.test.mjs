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
  validateFourStageWitness,
  verifyCommittedFixturesWitness,
} from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const DUAL_SMOKE_CLI = new URL("../scripts/dual-host-smoke.mjs", import.meta.url).pathname;
const OUTBOX_CLI = new URL("../scripts/outbox.mjs", import.meta.url).pathname;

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

test("4-stage Witness validation passes on committed fixtures and rejects volatile dates or nearMiss passes", () => {
  const committed = verifyCommittedFixturesWitness();
  assert.equal(committed.ok, true, JSON.stringify(committed, null, 2));
  assert.equal(committed.checked, 10);
  assert.deepEqual(committed.results.map(({ id }) => id).sort(), [
    "cex-feed-gap",
    "dex-net-received",
    "ledger-basis-points-rounding",
    "payment-payout-timeout",
    "readonly-quote-timeout",
    "refund-window-spec-agree",
    "refund-window-spec-conflict",
    "undocumented-payment-timeout",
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

test("Track 4 reviewer regressions: surrogate-safe SSE split, 500 error safety, witness reset mismatch, strict CLI flags, and script-contract boundaries", async () => {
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
