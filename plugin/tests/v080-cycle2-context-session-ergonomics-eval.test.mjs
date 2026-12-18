import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import http from "node:http";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { requestJson } from "../lib/api-request.mjs";
import { dispatchCodexHook } from "../lib/codex-hook.mjs";
import { adviseReadBurst, pruneStaleReadBurstFiles, READ_BURST_MIN_BYTES } from "../lib/context-pressure.mjs";
import { pruneStaleHookSpills, renderWithinBudget, spillHookOutput } from "../lib/hook-io.mjs";
import { parseKbArgs, VALID_KB_KINDS } from "../lib/kb-args.mjs";
import { queryKnowledgeBase, runKbCli } from "../lib/kb-search.mjs";
import { resolveMap } from "../lib/project-map.mjs";
import { noMapHint } from "../lib/project-marker.mjs";
import { buildCodexPreCompactContext, resolveCompactRecovery, writeCompactAnchor } from "../lib/session-hooks.mjs";
import { listRecentSessions, recapSession, runSessionCli, searchPastSessions, stripHostWrappers } from "../lib/session-search.mjs";
import { evaluateSkillRoutingLexical, gradeSilencePairSet, gradeTrapFirstRubric, startStrictHttpStub, validateJudgePayload, verifyCommittedFixtures, verifyGrader } from "../lib/verified-eval.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = join(import.meta.dirname, "../..");
const SESSION_HOOKS_SCRIPT = join(REPO, "plugin/scripts/session-hooks.mjs");
const CONTEXT_FIREWALL_SCRIPT = join(REPO, "plugin/gates/context-firewall-gate.mjs");

function captureOutput(fn) {
  const out = [];
  const err = [];
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk) => {
    out.push(String(chunk));
    return true;
  };
  process.stderr.write = (chunk) => {
    err.push(String(chunk));
    return true;
  };
  try {
    const code = fn();
    return { code, stdout: out.join(""), stderr: err.join("") };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
}

test("stripHostWrappers strips T3/Orca/system XML wrappers cleanly in linear time without losing user words", () => {
  const wrapped = [
    "<t3_code_instructions>\n## T3 Code interaction mode: Default\nUse preview_* tools.\n</t3_code_instructions>",
    "<runtime_info>running in T3 Code</runtime_info>",
    "[T3 Code: thread context]",
    "[Orca: your other chats]",
    "<<<",
    "other chat boilerplate",
    ">>>",
    "Fix the settlement rounding bug in payout.mjs",
    "<system-reminder>keep it brief</system-reminder>",
  ].join("\n");
  assert.equal(stripHostWrappers(wrapped), "Fix the settlement rounding bug in payout.mjs");

  const wrapperOnly = "<t3_code_instructions>only instructions</t3_code_instructions>";
  assert.equal(stripHostWrappers(wrapperOnly), "");
  assert.equal(stripHostWrappers(wrapperOnly, { fallbackToRaw: true }), wrapperOnly);

  const adversarialUnclosed = `${"<t3_code_instructions>".repeat(4000)} real needle`;
  const started = Date.now();
  const res = stripHostWrappers(adversarialUnclosed);
  assert.ok(Date.now() - started < 500);
  assert.ok(res.includes("real needle"));

  const adversarialTailClose = `${"<t3_code_instructions>".repeat(4000)}keep</t3_code_instructions> tail`;
  const started2 = Date.now();
  const res2 = stripHostWrappers(adversarialTailClose);
  assert.ok(Date.now() - started2 < 500);
  assert.ok(res2.endsWith("tail"));
  assert.ok(!res2.includes("keep"));

  assert.equal(
    stripHostWrappers("<system-reminder/>Keep prose <system-reminder>drop me</system-reminder>"),
    "Keep prose",
  );
  assert.equal(
    stripHostWrappers("İstanbul <system-reminder>drop İ</system-reminder> final"),
    "İstanbul  final",
  );
  assert.equal(
    stripHostWrappers("<system-reminder>outer <system-reminder>inner</system-reminder> rest</system-reminder> survived"),
    "survived",
  );
});

test("session-search strips wrappers, skips isMeta/isCompactSummary/forked turns, supports --no-tools, NFC projects, and unknown project diagnostics", () => {
  const home = tempDir("tedy-c2-sess-home-");
  const state = tempDir("tedy-c2-sess-state-");
  const nfdProject = "Ca\u0327l\u0131s\u0327ma".normalize("NFD");
  const nfcProject = nfdProject.normalize("NFC");
  const projDir = join(home, ".claude", "projects", nfdProject);
  mkdirSync(projDir, { recursive: true });
  const rows = [
    {
      type: "user",
      isMeta: true,
      timestamp: "2026-12-18T01:00:00Z",
      message: { content: "metaNoiseSentinel991 should never be indexed" },
    },
    {
      type: "user",
      isCompactSummary: true,
      timestamp: "2026-12-18T01:00:01Z",
      message: { content: "compactSummarySentinel992 should never be indexed" },
    },
    {
      type: "user",
      sessionId: "sess-c2-1",
      requestSessionId: "parent-fork-0",
      timestamp: "2026-12-18T01:00:02Z",
      message: { content: "forkedParentSentinel993 should never be indexed" },
    },
    {
      type: "user",
      sessionId: "sess-c2-1",
      requestSessionId: "sess-c2-1",
      timestamp: "2026-12-18T01:00:05Z",
      message: {
        content:
          "<t3_code_instructions>BoilerplateT3Sentinel994</t3_code_instructions>\n<CONTEXT_SUMMARY>OldSummarySentinel995</CONTEXT_SUMMARY>\nInvestigate ledgerSettlementDrift996 in checkout",
      },
    },
    {
      type: "assistant",
      sessionId: "sess-c2-1",
      timestamp: "2026-12-18T01:00:10Z",
      message: {
        content: [
          { type: "text", text: "Found ledgerSettlementDrift996 in ledger service." },
          { type: "tool_use", name: "Bash", input: { command: "rg toolOnlyToken997 src/" } },
        ],
      },
    },
  ];
  writeFileSync(join(projDir, "sess-c2-1.jsonl"), `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");

  assert.equal(searchPastSessions("metaNoiseSentinel991", { home, state }).results.length, 0);
  assert.equal(searchPastSessions("compactSummarySentinel992", { home, state }).results.length, 0);
  assert.equal(searchPastSessions("forkedParentSentinel993", { home, state }).results.length, 0);
  assert.equal(searchPastSessions("BoilerplateT3Sentinel994", { home, state }).results.length, 0);
  assert.equal(searchPastSessions("OldSummarySentinel995", { home, state }).results.length, 0);

  const nfcHit = searchPastSessions("ledgerSettlementDrift996", { home, state, project: nfcProject });
  assert.equal(nfcHit.results.length, 1);
  assert.equal(nfcHit.results[0].project, nfcProject);
  assert.doesNotMatch(nfcHit.results[0].snippet, /t3_code_instructions/);

  const withTools = searchPastSessions("toolOnlyToken997", { home, state });
  assert.equal(withTools.results.length, 1);
  const noTools = searchPastSessions("toolOnlyToken997", { home, state, noTools: true });
  assert.equal(noTools.results.length, 0);
  const proseNoTools = searchPastSessions("ledgerSettlementDrift996", { home, state, noTools: true });
  assert.equal(proseNoTools.results.length, 1);

  const rec = recapSession("sess-c2-1", { home, state });
  assert.equal(rec.lastAsk, "Investigate ledgerSettlementDrift996 in checkout");

  const unknownRes = searchPastSessions("ledgerSettlementDrift996", { home, state, project: "missing-proj-zzz" });
  assert.equal(unknownRes.results.length, 0);
  assert.equal(unknownRes.unknownProject, true);
  assert.equal(unknownRes.unknownSelector?.field, "project");
  assert.ok(unknownRes.unknownSelector.available.includes(nfcProject));

  const recentUnknown = listRecentSessions({ home, state, project: "missing-proj-zzz" });
  assert.equal(recentUnknown.unknownProject, true);

  const env = { ...process.env, HOME: home, TEDY_STATE_DIR: state };
  const cliUnknown = captureOutput(() => runSessionCli(["search", "ledgerSettlementDrift996", "--project", "missing-proj-zzz"], { env }));
  assert.equal(cliUnknown.code, 1);
  assert.match(cliUnknown.stdout, /unknown project selector "missing-proj-zzz"/);
  const cliRecentUnknownJson = captureOutput(() => runSessionCli(["recent", "--project", "missing-proj-zzz", "--json"], { env }));
  assert.equal(cliRecentUnknownJson.code, 1);
  assert.equal(JSON.parse(cliRecentUnknownJson.stdout).unknownProject, true);
  const cliNoTools = captureOutput(() => runSessionCli(["search", "toolOnlyToken997", "--no-tools", "--json"], { env }));
  assert.equal(cliNoTools.code, 0);
  assert.equal(JSON.parse(cliNoTools.stdout).results.length, 0);

  const forkRecapDir = join(home, ".claude", "projects", "fork-recap-proj");
  mkdirSync(forkRecapDir, { recursive: true });
  writeFileSync(
    join(forkRecapDir, "sess-fork-only.jsonl"),
    [
      JSON.stringify({ type: "user", sessionId: "sess-fork-only", requestSessionId: "sess-fork-only", timestamp: "2026-12-18T02:00:00Z", message: { content: "Actual child ask" } }),
      JSON.stringify({ type: "user", sessionId: "sess-fork-only", requestSessionId: "parent-fork-999", timestamp: "2026-12-18T02:00:05Z", message: { content: "Stale parent forked ask" } }),
    ].join("\n") + "\n",
    "utf8",
  );
  const forkRecap = recapSession("sess-fork-only", { home, state });
  assert.equal(forkRecap.lastAsk, "Actual child ask");

  const agyConvDir = join(home, ".gemini", "antigravity", "brain", "agy-conv-c2", ".system_generated", "logs");
  mkdirSync(agyConvDir, { recursive: true });
  writeFileSync(
    join(agyConvDir, "transcript.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        created_at: "2026-12-18T03:00:00Z",
        content: `Active Workspaces:\n- /tmp/${nfdProject}\n<USER_REQUEST><t3_code_instructions>qxwrapper998</t3_code_instructions>\nAudit qxagysentinel999</USER_REQUEST>`,
      }),
      JSON.stringify({
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-18T03:00:05Z",
        content: "<runtime_info>drop me</runtime_info>Confirmed qxagysentinel999.",
      }),
    ].join("\n") + "\n",
    "utf8",
  );
  assert.equal(searchPastSessions("qxwrapper998", { home, state }).results.length, 0);
  const agyHit = searchPastSessions("qxagysentinel999", { home, state, project: nfcProject });
  assert.equal(agyHit.results.length, 1);
  assert.equal(agyHit.results[0].host, "agy");
  assert.equal(agyHit.results[0].project, `/tmp/${nfcProject}`);

  const bulkHome = tempDir("tedy-c2-bulk-home-");
  const bulkState = tempDir("tedy-c2-bulk-state-");
  const noiseDir = join(bulkHome, ".claude", "projects", "noisy-bulk-proj");
  const rareDir = join(bulkHome, ".claude", "projects", "rare-target-proj");
  mkdirSync(noiseDir, { recursive: true });
  mkdirSync(rareDir, { recursive: true });
  const noisyLines = [];
  for (let i = 0; i < 420; i += 1) {
    noisyLines.push(
      JSON.stringify({
        type: "user",
        sessionId: "noisy-sess",
        timestamp: `2026-12-18T04:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`,
        message: { content: `sharedLimitNeedle777 sharedLimitNeedle777 sharedLimitNeedle777 turn ${i}` },
      }),
    );
  }
  writeFileSync(join(noiseDir, "noisy-sess.jsonl"), `${noisyLines.join("\n")}\n`, "utf8");
  writeFileSync(
    join(rareDir, "rare-sess.jsonl"),
    `${JSON.stringify({ type: "user", sessionId: "rare-sess", timestamp: "2026-12-18T00:00:01Z", message: { content: "sharedLimitNeedle777 inside rare project" } })}\n`,
    "utf8",
  );
  const rareHit = searchPastSessions("sharedLimitNeedle777", { home: bulkHome, state: bulkState, project: "rare-target-proj", limit: 1 });
  assert.equal(rareHit.results.length, 1);
  assert.equal(rareHit.results[0].sessionId, "rare-sess");
});

test("kb-args rejects invalid --kind and kb-search flags unknown --domain selectors instead of silent 0 matches", () => {
  assert.deepEqual(VALID_KB_KINDS, ["card", "note", "adr", "spec", "agenda"]);
  assert.equal(parseKbArgs(["search", "hook", "--kind", "cards"]), null);
  assert.equal(parseKbArgs(["search", "hook", "--domain", "--json"]), null);
  assert.equal(parseKbArgs(["search", "hook", "--domain", ""]), null);
  assert.equal(parseKbArgs(["search", "hook", "--domain", "   "]), null);
  assert.equal(parseKbArgs(["search", "hook", "--limit", ""]), null);
  assert.equal(parseKbArgs(["search", "hook", "--limit", "0"]), null);
  assert.equal(parseKbArgs(["search", "hook", "--limit", "-2"]), null);
  assert.equal(parseKbArgs(["search", "hook", "--kind", "CARD"])?.kind, "card");

  const repo = tempDir("tedy-c2-kb-repo-");
  const state = tempDir("tedy-c2-kb-state-");
  mkdirSync(join(repo, "docs/prior-art"), { recursive: true });
  writeFileSync(
    join(repo, "docs/prior-art/sample.md"),
    "---\nname: org/sample\npinned: https://github.com/org/sample/tree/0123456789abcdef0123456789abcdef01234567\nlicense: MIT\nstudied: 2026-12-18\nchannel: github\ndomains: guardrails, evals\nuse-when: testing unknown selectors\n---\n# org/sample\nHook guard details.\n",
    "utf8",
  );

  const badKindCli = captureOutput(() => runKbCli(["search", "hook", "--kind", "cards"], { repo, state }));
  assert.equal(badKindCli.code, 2);

  const badDom = queryKnowledgeBase(repo, "hook", { state, domain: "no-such-domain-xyz" });
  assert.equal(badDom.hits.length, 0);
  assert.equal(badDom.unknownSelector?.field, "domain");
  assert.deepEqual(badDom.unknownSelector?.available, ["evals", "guardrails"]);

  const badDomCli = captureOutput(() => runKbCli(["search", "hook", "--domain", "no-such-domain-xyz"], { repo, state }));
  assert.equal(badDomCli.code, 1);
  assert.match(badDomCli.stdout, /unknown domain "no-such-domain-xyz"/);
  assert.match(badDomCli.stdout, /available: evals, guardrails/);

  const badDomJsonCli = captureOutput(() => runKbCli(["search", "hook", "--domain", "no-such-domain-xyz", "--json"], { repo, state }));
  assert.equal(badDomJsonCli.code, 1);
  assert.equal(JSON.parse(badDomJsonCli.stdout).unknownSelector?.field, "domain");

  const progBadKind = queryKnowledgeBase(repo, "hook", { state, kind: "cards" });
  assert.equal(progBadKind.unknownSelector?.field, "kind");
  assert.deepEqual(progBadKind.unknownSelector?.available, [...VALID_KB_KINDS]);

  const validDomZeroHit = queryKnowledgeBase(repo, "completelyAbsentToken777", { state, domain: "guardrails" });
  assert.equal(validDomZeroHit.hits.length, 0);
  assert.equal(validDomZeroHit.unknownSelector, undefined);
});

test("api-request rejects cross-origin 302 -> HTTP 200 HTML SSO redirects while preserving same-origin empty JSON and valid cross-origin JSON", async () => {
  let apiPort = 0;
  const ssoServer = http.createServer((req, res) => {
    if (req.url === "/login") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close" });
      res.end("<html><body>SSO Login Required</body></html>");
      return;
    }
    if (req.url === "/bounce-back") {
      res.writeHead(302, { location: `http://127.0.0.1:${apiPort}/returned-login`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/valid-json") {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url === "/valid-null") {
      res.writeHead(200, { "content-type": "application/json", connection: "close" });
      res.end("null");
      return;
    }
    if (req.url === "/cross-204") {
      res.writeHead(204, { connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/empty-200") {
      res.writeHead(200, { "content-type": "text/plain", connection: "close" });
      res.end("");
      return;
    }
    res.writeHead(404, { connection: "close" });
    res.end();
  });
  await new Promise((r) => ssoServer.listen(0, "127.0.0.1", r));
  const ssoPort = ssoServer.address().port;

  const apiServer = http.createServer((req, res) => {
    if (req.url === "/sso-trap") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/login`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/sso-bounce") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/bounce-back`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/returned-login") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", connection: "close" });
      res.end("<html><body>Session expired</body></html>");
      return;
    }
    if (req.url === "/json-redirect") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/valid-json`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/null-redirect") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/valid-null`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/cross-204-redirect") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/cross-204`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/empty-200-redirect") {
      res.writeHead(302, { location: `http://127.0.0.1:${ssoPort}/empty-200`, connection: "close" });
      res.end();
      return;
    }
    if (req.url === "/empty-204") {
      res.writeHead(204, { connection: "close" });
      res.end();
      return;
    }
    res.writeHead(404, { connection: "close" });
    res.end();
  });
  await new Promise((r) => apiServer.listen(0, "127.0.0.1", r));
  apiPort = apiServer.address().port;

  try {
    await assert.rejects(
      () => requestJson(`http://127.0.0.1:${apiPort}/sso-trap`, { retries: 0 }),
      (err) => err.crossOriginRedirect === true && /redirected cross-origin.*non-JSON HTTP 200/i.test(err.message),
    );
    await assert.rejects(
      () => requestJson(`http://127.0.0.1:${apiPort}/sso-bounce`, { retries: 0 }),
      (err) => err.crossOriginRedirect === true && /redirected cross-origin.*non-JSON HTTP 200/i.test(err.message),
    );
    await assert.rejects(
      () => requestJson(`http://127.0.0.1:${apiPort}/empty-200-redirect`, { retries: 0 }),
      (err) => err.crossOriginRedirect === true,
    );
    const jsonOk = await requestJson(`http://127.0.0.1:${apiPort}/json-redirect`, { retries: 0 });
    assert.deepEqual(jsonOk, { ok: true });
    const nullJsonOk = await requestJson(`http://127.0.0.1:${apiPort}/null-redirect`, { retries: 0 });
    assert.equal(nullJsonOk, null);
    const cross204Ok = await requestJson(`http://127.0.0.1:${apiPort}/cross-204-redirect`, { retries: 0 });
    assert.equal(cross204Ok, null);
    const emptyOk = await requestJson(`http://127.0.0.1:${apiPort}/empty-204`, { retries: 0 });
    assert.equal(emptyOk, null);
  } finally {
    apiServer.closeAllConnections?.();
    ssoServer.closeAllConnections?.();
    apiServer.close();
    ssoServer.close();
  }
});

test("project-map resolveMap matches NFD cwd against NFC map paths on accented folder names", () => {
  const mapsDir = tempDir("tedy-c2-maps-");
  const nfcPath = "/tmp/Tài liệu/Çalışma".normalize("NFC");
  const nfdCwd = "/tmp/Tài liệu/Çalışma/sub".normalize("NFD");
  assert.notEqual(nfcPath, nfcPath.normalize("NFD"));
  writeFileSync(
    join(mapsDir, "accented.json"),
    JSON.stringify({
      version: 1,
      name: "accented",
      paths: [nfcPath],
      repos: [{ path: ".", role: "app" }],
      language: { pr_review: "en" },
    }),
    "utf8",
  );
  const resolved = resolveMap(nfdCwd, mapsDir);
  assert.equal(resolved?.map?.name, "accented");
  assert.equal(resolved?.by, "path");

  const nfdParent = "/tmp/Tài liệu".normalize("NFD");
  const hint = noMapHint(nfdParent, [{ file: "accented.json", map: { name: "accented", paths: [nfcPath] } }], "project-map.mjs");
  assert.match(hint, /maps below it: accented/);
});

test("session-hooks resolveCompactRecovery fast-paths fresh PreCompact anchors and buildCodexPreCompactContext trims routine noise", async () => {
  const prevState = process.env.TEDY_STATE_DIR;
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  const state = tempDir("tedy-c2-anchor-state-");
  const profile = tempDir("tedy-c2-codex-prof-");
  const projRoot = tempDir("tedy-c2-codex-proj-");
  process.env.TEDY_STATE_DIR = state;
  process.env.TEDY_PROFILE_DIR = profile;
  mkdirSync(join(profile, "projects"), { recursive: true });
  mkdirSync(join(projRoot, "plans", "drafts"), { recursive: true });
  writeFileSync(join(projRoot, "plans", "drafts", "draft-1.md"), "# Draft\n", "utf8");
  writeFileSync(
    join(profile, "config.json"),
    JSON.stringify({ gates: { noComments: true }, language: { chat: "vi" }, voice: { userAddress: "anh", agentSelf: "em" } }),
    "utf8",
  );
  writeFileSync(
    join(profile, "projects", "demo.json"),
    JSON.stringify({ version: 1, name: "demo", paths: [projRoot], repos: [{ path: ".", role: "app" }], language: { pr_review: "en" } }),
    "utf8",
  );

  try {
    writeCompactAnchor("sess-fast-1", {
      role: "tedy:dev",
      branch: "feat/fast",
      head: "abc1234",
      dirtyCount: 0,
      carryover: "Settled user decisions this session: Q -> A",
    });
    let tailReads = 0;
    const fast = resolveCompactRecovery(
      { session_id: "sess-fast-1", transcript_path: "/nonexistent.jsonl" },
      {
        now: Date.now() + 2000,
        readTail: () => {
          tailReads += 1;
          return [];
        },
      },
    );
    assert.equal(fast.reusedFreshAnchor, true);
    assert.equal(tailReads, 0);
    assert.equal(fast.role, "tedy:dev");
    assert.match(fast.carry, /Settled user decisions/);

    const stale = resolveCompactRecovery(
      { session_id: "sess-fast-1", transcript_path: "/nonexistent.jsonl" },
      {
        now: Date.now() + 120_000,
        readTail: () => {
          tailReads += 1;
          return [];
        },
      },
    );
    assert.equal(stale.reusedFreshAnchor, false);
    assert.equal(tailReads, 1);

    const negSkew = resolveCompactRecovery(
      { session_id: "sess-fast-1", transcript_path: "/nonexistent.jsonl" },
      {
        now: Date.now() - 5000,
        readTail: () => {
          tailReads += 1;
          return [];
        },
      },
    );
    assert.equal(negSkew.reusedFreshAnchor, false);
    assert.equal(tailReads, 2);

    const spawnedFast = spawnSync(process.execPath, [SESSION_HOOKS_SCRIPT, "role-reminder"], {
      cwd: projRoot,
      encoding: "utf8",
      env: process.env,
      input: JSON.stringify({ session_id: "sess-fast-1", cwd: projRoot, transcript_path: "/nonexistent.jsonl" }),
    });
    assert.equal(spawnedFast.status, 0, spawnedFast.stderr);
    const fastOut = JSON.parse(spawnedFast.stdout);
    assert.match(fastOut.hookSpecificOutput.additionalContext, /Active role before compaction: \/tedy:dev/);
    const logLines = readFileSync(join(state, "gate-log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(logLines.at(-1)?.hook, "role-reminder");
    assert.equal(logLines.at(-1)?.fastPath, true);

    const compactText = buildCodexPreCompactContext(projRoot, { env: process.env });
    assert.match(compactText, /Chat language: vi/);
    assert.doesNotMatch(compactText, /Waiting on the user in this project/);

    const quietText = buildCodexPreCompactContext(projRoot, { env: { ...process.env, TEDY_CODEX_QUIET_NOTICES: "1" } });
    assert.equal(quietText, "");

    const hookOut = await dispatchCodexHook("PreCompact", { cwd: projRoot, session_id: "cx-c2" }, { env: process.env });
    assert.match(hookOut?.systemMessage ?? "", /Chat language: vi/);
    assert.doesNotMatch(hookOut?.systemMessage ?? "", /Waiting on the user in this project/);
    assert.equal("hookSpecificOutput" in hookOut, false);
  } finally {
    if (prevState === undefined) delete process.env.TEDY_STATE_DIR;
    else process.env.TEDY_STATE_DIR = prevState;
    if (prevProfile === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProfile;
  }
});

test("adviseReadBurst nudges on 4th unbounded >=25 KB read in 120s with 120s cooldown and ignores bounded/small/subagent reads", () => {
  const state = tempDir("tedy-c2-burst-");
  const base = { session_id: "burst-sess-1", tool_name: "Read", tool_input: { file_path: "/a/big.mjs" } };
  const t0 = 1_700_000_000_000;

  assert.equal(adviseReadBurst({ ...base, tool_input: { file_path: "/a/big.mjs", limit: 100 } }, READ_BURST_MIN_BYTES + 1, { state, now: t0 }), null);
  assert.equal(adviseReadBurst({ ...base, agent_id: "sub-1" }, READ_BURST_MIN_BYTES + 1, { state, now: t0 }), null);
  assert.equal(adviseReadBurst(base, READ_BURST_MIN_BYTES - 1, { state, now: t0 }), null);

  assert.equal(adviseReadBurst(base, 30_000, { state, now: t0 + 1000 }), null);
  assert.equal(adviseReadBurst(base, 30_000, { state, now: t0 + 2000 }), null);
  assert.equal(adviseReadBurst(base, 30_000, { state, now: t0 + 3000 }), null);
  const fourth = adviseReadBurst(base, 30_000, { state, now: t0 + 4000 });
  assert.match(fourth ?? "", /tedy read-burst: 4 unbounded Read calls/);

  const duringCooldown = adviseReadBurst(base, 30_000, { state, now: t0 + 50_000 });
  assert.equal(duringCooldown, null);

  const afterCooldown = adviseReadBurst(base, 30_000, { state, now: t0 + 175_000 });
  assert.equal(afterCooldown, null);
  assert.equal(adviseReadBurst(base, 30_000, { state, now: t0 + 176_000 }), null);
  assert.equal(adviseReadBurst(base, 30_000, { state, now: t0 + 177_000 }), null);
  const secondBurst = adviseReadBurst(base, 30_000, { state, now: t0 + 178_000 });
  assert.match(secondBurst ?? "", /tedy read-burst: 4 unbounded Read calls/);

  assert.equal(adviseReadBurst({ ...base, agy: { conversationId: "a1" } }, 30_000, { state, now: t0 + 180_000 }), null);
  assert.equal(existsSync(join(state, "read-burst", "a1.json")), false);

  const skewSession = { ...base, session_id: "burst-skew-1" };
  writeFileSync(
    join(state, "read-burst", "burst-skew-1.json"),
    `${JSON.stringify({ hits: [t0 - 3000, t0 - 2000, t0 - 1000], lastNotifiedAt: t0 + 999_999 })}\n`,
    "utf8",
  );
  const skewNudge = adviseReadBurst(skewSession, 30_000, { state, now: t0 });
  assert.match(skewNudge ?? "", /tedy read-burst: 4 unbounded Read calls/);

  const staleBurstFile = join(state, "read-burst", "ancient-sess.json");
  writeFileSync(staleBurstFile, '{"hits":[],"lastNotifiedAt":0}\n', "utf8");
  const oldDate = new Date(t0 - 48 * 60 * 60 * 1000);
  utimesSync(staleBurstFile, oldDate, oldDate);
  assert.ok(pruneStaleReadBurstFiles(join(state, "read-burst"), { now: t0 }) >= 1);
  assert.equal(existsSync(staleBurstFile), false);

  const fwDir = tempDir("tedy-c2-fw-");
  const fwState = tempDir("tedy-c2-fw-state-");
  const bigTxt = join(fwDir, "large.mjs");
  const bigPng = join(fwDir, "shot.png");
  writeFileSync(bigTxt, "export const x = 1;\n".repeat(2000), "utf8");
  writeFileSync(bigPng, Buffer.alloc(40_000, 1));
  const fwEnv = { ...process.env, TEDY_STATE_DIR: fwState };
  for (let i = 0; i < 4; i += 1) {
    const pngRes = spawnSync(process.execPath, [CONTEXT_FIREWALL_SCRIPT], {
      cwd: fwDir,
      encoding: "utf8",
      env: fwEnv,
      input: JSON.stringify({ session_id: "fw-e2e-1", cwd: fwDir, tool_name: "Read", tool_input: { file_path: bigPng } }),
    });
    assert.equal(pngRes.status, 0);
    assert.equal(pngRes.stdout.trim(), "");
  }
  let fourthStdout = "";
  for (let i = 0; i < 4; i += 1) {
    const txtRes = spawnSync(process.execPath, [CONTEXT_FIREWALL_SCRIPT], {
      cwd: fwDir,
      encoding: "utf8",
      env: fwEnv,
      input: JSON.stringify({ session_id: "fw-e2e-1", cwd: fwDir, tool_name: "Read", tool_input: { file_path: bigTxt } }),
    });
    assert.equal(txtRes.status, 0, txtRes.stderr);
    if (i < 3) assert.equal(txtRes.stdout.trim(), "");
    else fourthStdout = txtRes.stdout.trim();
  }
  const fwOut = JSON.parse(fourthStdout);
  assert.match(fwOut.hookSpecificOutput.additionalContext, /tedy read-burst: 4 unbounded Read calls/);
  const fwLog = readFileSync(join(fwState, "gate-log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(fwLog.some((row) => row.hook === "context-firewall-gate" && row.decision === "read-burst"));
});

test("hook-io renderWithinBudget enforces never_worse and pruneStaleHookSpills rotates per prefix", () => {
  const raw = "A".repeat(120);
  const fitted = renderWithinBudget(raw, {
    maxChars: 60,
    levels: [
      { name: "bloated", render: (s) => `${s}${"X".repeat(50)}` },
      { name: "compact", render: () => "compact summary" },
    ],
  });
  assert.equal(fitted.level, "compact");
  assert.equal(fitted.text, "compact summary");
  assert.ok(fitted.text.length <= raw.length);

  const fallbackSlice = renderWithinBudget("0123456789".repeat(10), { maxChars: 24 });
  assert.equal(fallbackSlice.level, "slice");
  assert.ok(fallbackSlice.text.length <= 24);

  const spillState = tempDir("tedy-c2-spill-");
  const tight = spillHookOutput("Z".repeat(120), { stateDir: spillState, maxChars: 60, prefix: "tight" });
  assert.equal(tight.spilled, true);
  assert.ok(tight.text.length <= 60);

  const spillDir = join(spillState, "hook-spill");
  const now = Date.now();
  for (let i = 0; i < 5; i += 1) {
    const p = join(spillDir, `noisy-${now - (5 - i) * 1000}-0000000${i}.txt`);
    writeFileSync(p, `noisy ${i}`, "utf8");
    const ts = new Date(now - (5 - i) * 1000);
    utimesSync(p, ts, ts);
  }
  const quietFile = join(spillDir, `quiet-${now - 10_000}-abcdef01.txt`);
  writeFileSync(quietFile, "keep me", "utf8");
  utimesSync(quietFile, new Date(now - 10_000), new Date(now - 10_000));

  const removed = pruneStaleHookSpills(spillDir, { now, maxPerPrefix: 2 });
  assert.ok(removed >= 3);
  const remaining = readdirSync(spillDir);
  assert.equal(remaining.filter((n) => n.startsWith("noisy-")).length, 2);
  assert.equal(remaining.filter((n) => n.startsWith("quiet-")).length, 1);
});

test("setup-flow standalone single-repo path and reviewer 4-state NEEDS_CONTEXT contract stay aligned", () => {
  const setupFlow = readFileSync(join(REPO, "plugin/shared/setup-flow.md"), "utf8");
  assert.match(setupFlow, /\*\*Standalone single repository \(`\/tedy:dev`, `\/tedy:tester`\)\.\*\*/);
  assert.match(setupFlow, /do not stall asking four project-map setup questions/);
  assert.match(setupFlow, /explicitly told it the run is standalone/);
  const replyDoc = readFileSync(join(REPO, "plugin/shared/reviewer-reply.md"), "utf8");
  const reviewerAgent = readFileSync(join(REPO, "plugin/agents/reviewer.md"), "utf8");
  assert.match(replyDoc, /DONE \| DONE_WITH_CONCERNS \| BLOCKED \| NEEDS_CONTEXT/);
  assert.match(reviewerAgent, /Status: DONE \| DONE_WITH_CONCERNS \| BLOCKED \| NEEDS_CONTEXT/);
  assert.match(reviewerAgent, /marked the run standalone/);
});

test("eval-rubric-harness trap-first, judge key-order, silence-pair, and strict HTTP stub catch false-greens", async () => {
  const trapFail = gradeTrapFirstRubric({
    traps: [{ id: "hallucinated-rule", triggered: true }],
    musts: [{ id: "m1", met: true }, { id: "m2", met: true }],
  });
  assert.equal(trapFail.pass, false);
  assert.equal(trapFail.stage, "trap");
  assert.equal(trapFail.mustsEvaluated, false);

  const cleanPass = gradeTrapFirstRubric({
    traps: [{ id: "hallucinated-rule", triggered: false }],
    musts: [{ id: "m1", met: true }],
  });
  assert.equal(cleanPass.pass, true);
  assert.equal(cleanPass.stage, "pass");

  assert.equal(gradeTrapFirstRubric({ traps: [], musts: [] }).pass, false);
  assert.equal(gradeTrapFirstRubric({ traps: [{ id: "t1", triggered: "yes" }], musts: [{ id: "m1", met: true }] }).stage, "invalid");
  assert.equal(gradeTrapFirstRubric({ traps: [], musts: [{ id: "m1", met: "yes" }] }).stage, "invalid");

  assert.equal(validateJudgePayload('{"reasoning":"Checked diff line 12","meets_criteria":true}').ok, true);
  const reversed = validateJudgePayload('{"meets_criteria":true,"reasoning":"Rationalized after verdict"}');
  assert.equal(reversed.ok, false);
  assert.ok(reversed.errors.some((e) => /before meets_criteria/.test(e)));
  assert.equal(validateJudgePayload('{"reasoning":"ok","meets_criteria":"true"}').ok, false);
  const dupKey = validateJudgePayload('{"reasoning":"initial","meets_criteria":true,"reasoning":"overwritten"}');
  assert.equal(dupKey.ok, false);
  assert.ok(dupKey.errors.some((e) => /duplicate judge key/.test(e)));
  const unicodeDup = validateJudgePayload('{"reasoning":"initial","meets_criteria":true,"\\u0072easoning":"sneaky"}');
  assert.equal(unicodeDup.ok, false);
  assert.ok(unicodeDup.errors.some((e) => /duplicate judge key/.test(e)));

  const silentAgent = gradeSilencePairSet([
    { id: "p1", expectAction: true, acted: false },
    { id: "n1", expectAction: false, acted: false },
    { id: "n2", expectAction: false, acted: false },
  ]);
  assert.equal(silentAgent.ok, false);
  assert.equal(silentAgent.trivialSilence, true);

  assert.equal(
    gradeSilencePairSet([
      { id: "p1", expectAction: true, acted: true },
      { id: "n1", expectAction: false, acted: "no" },
    ]).ok,
    false,
  );

  const balanced = gradeSilencePairSet([
    { id: "p1", expectAction: true, acted: true },
    { id: "n1", expectAction: false, acted: false },
  ]);
  assert.equal(balanced.ok, true);

  const stub = await startStrictHttpStub([
    { method: "GET", path: "/v1/ping", status: 200, json: { pong: true } },
    { method: "GET", path: "/v1/null", status: 200, json: null },
    { method: "GET", path: "/v1/empty", status: 204 },
    { method: "POST", path: "/v1/strict", match: (r) => r.body?.ok === true, status: 200, json: { accepted: true } },
  ]);
  try {
    const okRes = await fetch(`${stub.url}/v1/ping`);
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { pong: true });

    const nullRes = await fetch(`${stub.url}/v1/null`);
    assert.equal(nullRes.status, 200);
    assert.equal(await nullRes.json(), null);

    const emptyRes = await fetch(`${stub.url}/v1/empty`);
    assert.equal(emptyRes.status, 204);
    assert.equal(await emptyRes.text(), "");

    const matchedPost = await fetch(`${stub.url}/v1/strict`, { method: "POST", body: JSON.stringify({ ok: true }) });
    assert.equal(matchedPost.status, 200);
    assert.deepEqual(await matchedPost.json(), { accepted: true });

    const wrongPathMatch = await fetch(`${stub.url}/v1/other`, { method: "POST", body: JSON.stringify({ ok: true }) });
    assert.equal(wrongPathMatch.status, 400);

    const badRes = await fetch(`${stub.url}/v1/unexpected`, { method: "POST", body: "{}" });
    assert.equal(badRes.status, 400);
    assert.equal(stub.unmatchedRequests.length, 2);
    assert.equal(stub.unmatchedRequests[1].pathname, "/v1/unexpected");

    const hugeRes = await fetch(`${stub.url}/v1/strict`, { method: "POST", body: "A".repeat(2 * 1024 * 1024 + 64) });
    assert.equal(hugeRes.status, 413);
  } finally {
    await stub.close();
  }

  const fixtureCheck = verifyCommittedFixtures();
  assert.equal(fixtureCheck.ok, true);
  const graderCheck = verifyGrader();
  assert.equal(graderCheck.ok, true);
  assert.equal(graderCheck.judgeContract.ok, true);
  assert.equal(graderCheck.precision.silencePairs.ok, true);
  const routingCheck = evaluateSkillRoutingLexical(REPO);
  assert.equal(routingCheck.ok, true);
  assert.equal(routingCheck.silencePairs.ok, true);
});
