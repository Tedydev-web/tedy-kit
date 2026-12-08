import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isReadOnlyTedyArgs } from "../lib/cli-registry.mjs";
import { checkKit, loadManifest } from "../lib/kit-ctl.mjs";
import { activeSessionMs, check as runKitDigest, classifyCostMetrics, compareDigestWindows, formatCompactCount, formatCompactDuration, prOutcomes } from "../lib/kit-digest.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { classifyPendingActionability, collectPendingSummary, formatPendingSummary, shortenHomePath, waitingText } from "../lib/pending.mjs";
import { getSessionTurnWindow, listRecentSessions, recapSession, runSessionCli, searchPastSessions } from "../lib/session-search.mjs";
import { renderCockpitHtml } from "../lib/studio.mjs";
import { runTedyCli } from "../lib/tedy-cli.mjs";
import { auditHtmlFile, findChromeBinary } from "../lib/ui-layout-check.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function extractJsonScript(html, id) {
  const re = new RegExp(`<script id="${id}" type="application/json">([\\s\\S]*?)</script>`);
  const m = re.exec(html);
  assert.ok(m, `missing JSON script #${id}`);
  return JSON.parse(m[1]);
}

function initTempGitRepo(dir) {
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: dir, stdio: "ignore" });
  writeFileSync(join(dir, "README.md"), "# demo\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "chore: init"], { cwd: dir, stdio: "ignore" });
}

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
  let code;
  try {
    code = fn();
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
  }
  return { code, stdout: out.join(""), stderr: err.join("") };
}

test("v0.62.0 pending.mjs separates blocked by vs gated by, auto-tags publish drafts, isolates safeToPrune worktrees, and prints Hidden scheduled footer", () => {
  const root = tempDir("tedy-v062-pending-");
  const repo = join(root, "repo");
  const wtMerged = join(root, "wt-merged");
  const wtDirty = join(root, "wt-dirty");
  mkdirSync(join(repo, "plans", "drafts"), { recursive: true });
  initTempGitRepo(repo);

  execFileSync("git", ["worktree", "add", "-b", "feat/done-branch", wtMerged, "main"], { cwd: repo, stdio: "ignore" });
  execFileSync("git", ["worktree", "add", "-b", "feat/dirty-branch", wtDirty, "main"], { cwd: repo, stdio: "ignore" });
  writeFileSync(join(wtDirty, "dirty.txt"), "uncommitted\n", "utf8");

  const blockedDraft = join(repo, "plans", "drafts", "blocked-api.md");
  const gatedDraft = join(repo, "plans", "drafts", "gated-review.md");
  const publishDraft = join(repo, "plans", "drafts", "review-pr42-line-comments.md");
  const oldDraft = join(repo, "plans", "drafts", "aging-note.md");
  const futureDraft = join(repo, "plans", "drafts", "future-followup.md");
  writeFileSync(blockedDraft, "blocked by: backend schema merge\n", "utf8");
  writeFileSync(gatedDraft, "gated by: human approval\n", "utf8");
  writeFileSync(publishDraft, "# PR 42 line comments\n- src/a.ts:1 fix race\n", "utf8");
  writeFileSync(oldDraft, "Waiting note from last week.\n", "utf8");
  writeFileSync(futureDraft, "due: 2099-05-01\nCheck adoption after 30 days.\n", "utf8");

  const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000);
  utimesSync(oldDraft, fiveDaysAgo, fiveDaysAgo);

  const actBlocked = classifyPendingActionability("blocked by: API schema\n", "blocked.md");
  assert.equal(actBlocked.category, "blocked");
  assert.equal(actBlocked.blockedBy, "API schema");
  assert.equal(actBlocked.gatedBy, "");

  const actGated = classifyPendingActionability("gated by: human approval\n", "gated.md");
  assert.equal(actGated.category, "gated");
  assert.equal(actGated.blockedBy, "");
  assert.equal(actGated.gatedBy, "human approval");

  const actPublish = classifyPendingActionability("# Comments\n", "review-pr42-line-comments.md");
  assert.equal(actPublish.category, "gated");
  assert.equal(actPublish.gatedBy, "human approval");

  assert.equal(shortenHomePath(join(root, "projects", "app"), root), "~/projects/app");
  assert.equal(shortenHomePath(root, root), "~");

  const map = { name: "demo", paths: [repo], repos: [] };
  const summary = collectPendingSummary(map, { offline: true, today: "2026-12-08", home: root });
  assert.equal(summary.drafts.length, 4);
  assert.equal(summary.agingDrafts.length, 1);
  assert.ok(summary.agingDrafts[0].ageDays >= 4);
  assert.equal(summary.scheduled.length, 1);
  assert.equal(summary.hiddenScheduledCount, 1);
  assert.equal(summary.footer, "Hidden: 1 scheduled (--all)");
  assert.equal(summary.safeToPruneWorktrees.length, 1);
  assert.equal(summary.hazardousWorktrees.length, 1);

  const text = formatPendingSummary(summary);
  assert.equal(text, waitingText(map, { offline: true, today: "2026-12-08" }));
  assert.match(text, /blocked-api\.md \(blocked by: backend schema merge\)/);
  assert.match(text, /gated-review\.md \(gated by: human approval\)/);
  assert.match(text, /review-pr42-line-comments\.md \(gated by: human approval\)/);
  assert.doesNotMatch(text, /gated-review\.md \(blocked by:/);
  assert.match(text, /Dirty or detached worktrees:/);
  assert.match(text, /Safe-to-prune worktrees:/);
  assert.match(text, /Hidden: 1 scheduled \(--all\)/);
  assert.doesNotMatch(text, /Draft PRs/);

  const allText = waitingText(map, { offline: true, today: "2026-12-08", includeScheduled: true });
  assert.match(allText, /Scheduled follow-ups \(not yet due\):/);
  assert.doesNotMatch(allText, /Hidden: 1 scheduled/);

  const projDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(join(projDir, "demo-status.json"), JSON.stringify({ name: "demo-status", paths: [repo], repos: [] }), "utf8");
  const prevCwd = process.cwd();
  process.chdir(repo);
  let statusRes;
  try {
    statusRes = captureOutput(() => runTedyCli(["status", "--offline", "--json"], process.env));
  } finally {
    process.chdir(prevCwd);
  }
  assert.equal(statusRes.code, 0);
  const statusJson = JSON.parse(statusRes.stdout);
  assert.equal(statusJson.project, "demo-status");
  assert.equal(statusJson.summary.safeToPruneWorktrees.length, 1);
});

test("v0.62.0 session-search handles zero-LLM recap, SQL sort/exclude across >40 turns & 4-hop lineages, Agy compact args, pre-slice redaction, unreadable files, and CLI validation", () => {
  const fakeHome = tempDir("tedy-v062-sess-home-");
  const fakeState = tempDir("tedy-v062-sess-state-");
  const claudeProj = join(fakeHome, ".claude", "projects", "demo-proj");
  const agyConvDir = join(fakeHome, ".gemini", "antigravity", "brain", "agy-compact-1", ".system_generated", "logs");
  mkdirSync(claudeProj, { recursive: true });
  mkdirSync(agyConvDir, { recursive: true });

  const synthUrlCred = ["https://", "demo", ":", "pw" + "9876", "@example.com/secret-endpoint"].join("");
  const paddedAsk = `${"a".repeat(205)} check ${synthUrlCred} reconciliation`;

  const s1Path = join(claudeProj, "sess-alpha.jsonl");
  const sHeavyPath = join(claudeProj, "sess-heavy.jsonl");
  const sChain1 = join(claudeProj, "chain-1.jsonl");
  const sChain2 = join(claudeProj, "chain-2.jsonl");
  const sChain3 = join(claudeProj, "chain-3.jsonl");
  const sChain4 = join(claudeProj, "chain-4.jsonl");

  writeFileSync(
    s1Path,
    [
      JSON.stringify({
        type: "user",
        timestamp: "2026-12-01T10:00:00Z",
        message: { content: paddedAsk },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-12-01T10:01:00Z",
        message: {
          content: [
            { type: "tool_use", name: "Read", input: { file_path: join(fakeHome, "repo/src/ledger.ts") } },
            { type: "tool_use", name: "Edit", input: { file_path: join(fakeHome, "repo/src/ledger.ts") } },
            { type: "tool_use", name: "Read", input: { file_path: join(fakeHome, "repo/src/balance.ts") } },
            { type: "tool_use", name: "Read", input: { file_path: synthUrlCred } },
            { type: "text", text: `Fixed reconciliation drift ${"b".repeat(190)} ${synthUrlCred}` },
          ],
        },
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  const heavyTurns = [];
  for (let i = 0; i < 45; i += 1) {
    heavyTurns.push(
      JSON.stringify({
        type: "user",
        timestamp: `2026-12-05T10:${String(i).padStart(2, "0")}:00Z`,
        message: { content: `reconciliation reconciliation reconciliation turn ${i}` },
      }),
    );
  }
  writeFileSync(sHeavyPath, heavyTurns.join("\n") + "\n", "utf8");

  writeFileSync(sChain1, JSON.stringify({ type: "user", timestamp: "2026-12-02T01:00:00Z", message: { content: "reconciliation hop 1" } }) + "\n", "utf8");
  writeFileSync(sChain2, JSON.stringify({ type: "user", continuedFromSessionId: "chain-1", timestamp: "2026-12-03T01:00:00Z", message: { content: "reconciliation hop 2" } }) + "\n", "utf8");
  writeFileSync(sChain3, JSON.stringify({ type: "user", continuedFromSessionId: "chain-2", timestamp: "2026-12-04T01:00:00Z", message: { content: "reconciliation hop 3" } }) + "\n", "utf8");
  writeFileSync(sChain4, JSON.stringify({ type: "user", continuedFromSessionId: "chain-3", timestamp: "2026-12-08T12:00:00Z", message: { content: "reconciliation hop 4 newest" } }) + "\n", "utf8");

  const agyPath = join(agyConvDir, "transcript.jsonl");
  writeFileSync(
    agyPath,
    [
      JSON.stringify({ type: "USER_INPUT", created_at: "2026-12-06T08:00:00Z", content: "<USER_REQUEST>Inspect Agy compact path</USER_REQUEST>" }),
      JSON.stringify({
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-06T08:01:00Z",
        content: "Checked compact args.",
        tool_calls: [{ name: "view_file", args: { Path: JSON.stringify(join(fakeHome, "repo/src/agy-file.mjs")) } }],
      }),
    ].join("\n") + "\n",
    "utf8",
  );

  const rec = recapSession("sess-alpha", { home: fakeHome, state: fakeState });
  assert.ok(rec);
  assert.equal(rec.mode, "zero-llm");
  assert.equal(rec.status, "COMPLETE");
  assert.equal(rec.sessionId, "sess-alpha");
  assert.ok(rec.displayPath.startsWith("~/.claude/"));
  assert.ok(rec.estimatedTokens > 0);
  assert.equal(rec.topTools[0].name, "Read");
  assert.equal(rec.topTools[0].count, 3);
  assert.ok(!rec.lastAsk.includes("pw9876"), "lastAsk must redact credential spanning offset 220 before slicing");
  assert.ok(!rec.lastReply.includes("pw9876"), "lastReply must redact credential spanning offset 220 before slicing");
  assert.ok(rec.filesTouched.every((f) => !f.includes("pw9876")), "filesTouched must redact credentials");
  assert.ok(rec.filesTouched.includes("~/repo/src/balance.ts"));
  assert.ok(rec.filesTouched.includes("~/repo/src/ledger.ts"));

  const agyRec = recapSession("agy-compact-1", { home: fakeHome, state: fakeState });
  assert.ok(agyRec);
  assert.equal(agyRec.filesTouched[0], "~/repo/src/agy-file.mjs");

  const newest = searchPastSessions("reconciliation", { home: fakeHome, state: fakeState, sort: "newest" });
  assert.equal(newest.results[0].sessionId, "chain-4");

  const oldest = searchPastSessions("reconciliation", { home: fakeHome, state: fakeState, sort: "oldest" });
  assert.equal(oldest.results[0].sessionId, "sess-alpha");

  const excludedHeavyAndMid = searchPastSessions("reconciliation", { home: fakeHome, state: fakeState, exclude: ["sess-heavy,chain-2"] });
  assert.equal(excludedHeavyAndMid.results.length, 1);
  assert.equal(excludedHeavyAndMid.results[0].sessionId, "sess-alpha");

  const recentExcluded = listRecentSessions({ home: fakeHome, state: fakeState, exclude: ["sess-heavy,chain-2"] });
  assert.ok(!recentExcluded.sessions.some((s) => s.sessionId === "sess-heavy" || s.sessionId.startsWith("chain-")));

  const winPastEnd = getSessionTurnWindow("sess-alpha", 99, { home: fakeHome, state: fakeState });
  assert.ok(winPastEnd);
  assert.equal(winPastEnd.turns.length, 0);
  assert.equal(winPastEnd.turnsBefore, winPastEnd.turnCount);
  assert.equal(winPastEnd.turnsAfter, 0);
  assert.ok(winPastEnd.displayPath.startsWith("~/"));

  assert.equal(isReadOnlyTedyArgs(["session", "recap", "sess-alpha"]), true);
  assert.equal(isReadOnlyTedyArgs(["session", "recent", "--limit", "5"]), true);

  const env = { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: fakeState };
  const cliRecap = captureOutput(() => runSessionCli(["recap", "sess-alpha"], { env }));
  assert.equal(cliRecap.code, 0);
  assert.match(cliRecap.stdout, /Session recap \(0-LLM\):/);
  assert.match(cliRecap.stdout, /Read×3/);

  const cliCommaExclude = captureOutput(() => runSessionCli(["search", "reconciliation", "--exclude", "sess-heavy,chain-2", "--json"], { env }));
  assert.equal(cliCommaExclude.code, 0);
  assert.deepEqual(JSON.parse(cliCommaExclude.stdout).results.map((r) => r.sessionId), ["sess-alpha"]);

  assert.equal(captureOutput(() => runSessionCli(["recent", "--project", "--json"], { env })).code, 2);
  assert.equal(captureOutput(() => runSessionCli(["recent", "--limit", "--json"], { env })).code, 2);
  assert.equal(captureOutput(() => runSessionCli(["search", "reconciliation", "--sort"], { env })).code, 2);

  if (typeof process.getuid === "function" && process.getuid() !== 0) {
    chmodSync(s1Path, 0);
    try {
      const brokenRec = recapSession("sess-alpha", { home: fakeHome, state: fakeState });
      assert.ok(brokenRec);
      assert.equal(brokenRec.status, "INCOMPLETE");
      assert.ok(brokenRec.readErrors.length > 0);
    } finally {
      chmodSync(s1Path, 0o644);
    }
  }
});

test("v0.62.0 kit-digest formats compact units, active duration, sub-cent MEASURED cost, and accurate --compare PR/open deltas", async () => {
  assert.equal(formatCompactCount(1_540_000), "1.5M");
  assert.equal(formatCompactCount(999_950), "1M");
  assert.equal(formatCompactCount(999_950_000), "1B");
  assert.equal(formatCompactCount(-0.4), "0");
  assert.equal(formatCompactCount(2_000), "2K");
  assert.equal(formatCompactDuration(135_000), "2m15s");
  assert.equal(formatCompactDuration(3_720_000), "1h2m");

  const unavail = classifyCostMetrics({
    "claude-opus": { calls: 10, subagentCalls: 2, unpricedCalls: 8, input: 1000, cacheRead: 9000, output: 500, errors: 1 },
  });
  assert.equal(unavail.costStatus, "UNAVAILABLE");
  assert.match(unavail.qualityNote, /never treat missing billing rows as \$0/);

  const tinyMeasured = classifyCostMetrics({
    "gemini-flash": { calls: 1, subagentCalls: 0, unpricedCalls: 0, costUsd: 0.00004, input: 100, cacheRead: 0, output: 50, errors: 0 },
  });
  assert.equal(tinyMeasured.costStatus, "MEASURED");
  assert.match(tinyMeasured.label, /MEASURED \(<\$0\.0001 across 1\/1 main calls\)/);

  const estimated = classifyCostMetrics({
    "claude-opus": { calls: 10, subagentCalls: 0, unpricedCalls: 4, costUsd: 1.25, input: 1000, cacheRead: 9000, output: 500, errors: 0 },
  });
  assert.equal(estimated.costStatus, "ESTIMATED");
  assert.match(estimated.label, /\$1\.25 partial/);

  const measured = classifyCostMetrics({
    "claude-opus": { calls: 5, subagentCalls: 1, unpricedCalls: 0, costUsd: 2.5, input: 1000, cacheRead: 9000, output: 500, errors: 0 },
  });
  assert.equal(measured.costStatus, "MEASURED");
  assert.match(measured.label, /MEASURED \(\$2\.50/);

  const cmp = compareDigestWindows(
    { commits: 8, merged: 3, reworked: 1, output: 1_500_000, cacheHitPct: 88 },
    { commits: 5, merged: 1, reworked: 2, output: 1_250_000, cacheHitPct: 84 },
  );
  assert.equal(cmp.commitsDelta, 3);
  assert.equal(cmp.mergedDelta, 2);
  assert.equal(cmp.reworkedDelta, -1);
  assert.match(cmp.summaryLine, /output 1\.5M \(\+250K\)/);

  const now = Date.parse("2026-12-08T12:00:00Z");
  const since = now - 7 * 86_400_000;
  const prevSince = since - 7 * 86_400_000;
  const prFixture = [
    { state: "MERGED", createdAt: "2026-12-06T10:00:00Z", updatedAt: "2026-12-07T10:00:00Z", mergedAt: "2026-12-07T10:00:00Z", author: { login: "me" }, reviews: [] },
    { state: "MERGED", createdAt: "2026-11-26T10:00:00Z", updatedAt: "2026-11-28T10:00:00Z", mergedAt: "2026-11-28T10:00:00Z", author: { login: "me" }, reviews: [] },
    { state: "OPEN", createdAt: "2026-11-25T10:00:00Z", updatedAt: "2026-11-26T10:00:00Z", author: { login: "me" }, reviews: [] },
  ];
  assert.equal(prOutcomes(prFixture, since).merged, 1);
  assert.equal(prOutcomes(prFixture, since).open, 0);
  assert.equal(prOutcomes(prFixture, prevSince, since).merged, 1);
  assert.equal(prOutcomes(prFixture, prevSince, since).open, 1);

  const sampleItems = [
    {
      id: "m-new-1",
      at: "2026-12-07T10:00:00Z",
      cwd: "/tmp/demo",
      sessionKey: "s1",
      model: "claude-opus-5-5",
      isSubagent: false,
      errors: 0,
      usage: { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 4500, output_tokens: 2000 },
    },
    {
      id: "m-new-2",
      at: "2026-12-07T10:02:15Z",
      cwd: "/tmp/demo",
      sessionKey: "s1",
      model: "claude-opus-5-5",
      isSubagent: false,
      errors: 0,
      usage: { input_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 4500, output_tokens: 3000 },
    },
    {
      id: "m-old",
      at: "2026-11-27T10:00:00Z",
      cwd: "/tmp/demo",
      sessionKey: "s0",
      model: "claude-opus-5-5",
      isSubagent: false,
      errors: 0,
      usage: { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 4000, output_tokens: 2000 },
    },
  ];
  assert.equal(activeSessionMs(sampleItems, since), 135_000);

  const kitRoot = tempDir("tedy-v062-digest-kit-");
  const clientRoot = tempDir("tedy-v062-digest-client-");
  const projDir = join(process.env.TEDY_PROFILE_DIR, "projects");
  mkdirSync(projDir, { recursive: true });
  writeFileSync(join(projDir, "v062-kit.json"), JSON.stringify({ name: "v062-kit", paths: [kitRoot], repos: [] }), "utf8");
  writeFileSync(join(projDir, "v062-client.json"), JSON.stringify({ name: "v062-client", paths: [clientRoot], repos: [] }), "utf8");
  const origLog = console.log;
  console.log = () => {};
  try {
    const code = await runKitDigest(["--repo", kitRoot, "--compare"], {
      now: () => now,
      commits: (fromMs) => (fromMs < since ? ["feat: old", "feat: new1", "fix: new2"] : ["feat: new1", "fix: new2"]),
      tags: () => ["v0.62.0"],
      prs: (dir) => (dir === clientRoot ? { items: prFixture } : { items: [] }),
      entries: async () => ({
        items: sampleItems.map((it) => ({ ...it, cwd: kitRoot })),
        prompts: [],
        skipped: 0,
      }),
      researchLog: () => null,
    });
    assert.equal(code, 0);
  } finally {
    console.log = origLog;
  }
  const digestReport = readFileSync(join(kitRoot, "plans", "reports", "digest-261208.md"), "utf8");
  assert.match(digestReport, /^Hero: 2 kit commits · 1 merged PR\(s\) · 0 reworked · 15K tokens \(90% cache hit\) · active 2m15s/m);
  assert.match(digestReport, /Week-over-week \(--compare, prior 7d from 2026-11-24\): commits \+1 · merged 0 · reworked 0 · output 5K \(\+3K\) · cacheHit \+10%/);
  assert.match(digestReport, /## Worth Your Attention/);
  assert.match(digestReport, /## Cost Data Quality/);
  assert.match(digestReport, /Status: UNAVAILABLE/);
});

test("v0.62.0 Cockpit HTML handles supplied and unmapped pending states and passes live headless Chrome WCAG 2.2 AA across tabs, themes, and open curtains", async () => {
  const pendingSummary = {
    drafts: [
      { path: "/tmp/p/plans/drafts/a.md", displayPath: "~/p/plans/drafts/a.md", ageDays: 4, aging: true, category: "gated", blockedBy: "", gatedBy: "human approval", explicit: true },
      { path: "/tmp/p/plans/drafts/b.md", displayPath: "~/p/plans/drafts/b.md", ageDays: 1, aging: false, category: "blocked", blockedBy: "API contract", gatedBy: "", explicit: true },
    ],
    agingDrafts: [
      { path: "/tmp/p/plans/drafts/a.md", displayPath: "~/p/plans/drafts/a.md", ageDays: 4, aging: true, category: "gated", blockedBy: "", gatedBy: "human approval", explicit: true },
    ],
    scheduled: [{ path: "/tmp/p/plans/drafts/s.md", displayPath: "~/p/plans/drafts/s.md", due: "2099-01-15" }],
    hiddenScheduledCount: 1,
    unpushed: [". feat/demo: 2 commits on no remote"],
    hazardousWorktrees: [{ path: "/tmp/wt-dirty", displayPath: "~/wt-dirty", branch: "feat/wip", tags: ["dirty working tree"], detail: "/tmp/wt-dirty (dirty working tree)" }],
    safeToPruneWorktrees: [{ path: "/tmp/wt-merged", displayPath: "~/wt-merged", branch: "feat/old", detail: "/tmp/wt-merged (merged, safe-to-prune)" }],
    draftPrs: [],
    unchecked: [],
    footer: "Hidden: 1 scheduled (--all)",
  };
  const models = {
    "claude-opus-5-5": { calls: 12, subagentCalls: 2, unpricedCalls: 10, cacheWrite: 250000, sawtoothCalls: 1, cacheRead: 1800000, cacheHitPct: 88, output: 145000, errors: 1 },
  };
  const costQuality = classifyCostMetrics(models);
  const html = renderCockpitHtml({
    inspect: {
      version: "0.62.0",
      counts: { publicCards: 120 },
      staleKnowledgeCount: 1,
      skillBudgets: [
        { id: "dev", chars: 7900, capChars: 8100, headroom: 200 },
        { id: "pending", chars: 2400, capChars: 9000, headroom: 6600 },
      ],
      recentGateFriction: { "git-gate:held-one-way": 2 },
    },
    graph: { adrs: [{ id: "0089", authority: "governing", title: "Ketchup & Honest Telemetry", governingHeads: ["0089"] }] },
    sync: { ok: false },
    models,
    pendingText: "Drafts waiting on the user:\n- /tmp/p/plans/drafts/a.md\n\nHidden: 1 scheduled (--all)",
    pendingSummary,
    costQuality,
    activeMs: 135_000,
  });

  const payload = extractJsonScript(html, "cockpit-data");
  assert.equal(payload.pendingSummary.supplied, true);
  assert.equal(payload.pendingSummary.footer, "Hidden: 1 scheduled (--all)");
  assert.equal(payload.pendingSummary.safeToPruneWorktrees.length, 1);
  assert.equal(payload.costQuality.costStatus, "UNAVAILABLE");
  assert.equal(payload.activeLabel, "2m15s");
  assert.match(html, /id="incident-banner"/);
  assert.match(html, /id="kpi-strip"/);
  assert.match(html, /Needs You Now/);
  assert.match(html, /Aging &gt;3d/);
  assert.match(html, /Scheduled \(Not Yet Due\)/);
  assert.match(html, /Safe-to-Prune Worktrees/);
  assert.match(html, /Cost Data Quality/);
  assert.doesNotMatch(html, /<script[^>]+src=["']https?:/i);

  const unmappedHtml = renderCockpitHtml({
    inspect: { version: "0.62.0", counts: { publicCards: 10 }, staleKnowledgeCount: 0, skillBudgets: [] },
    graph: { adrs: [] },
    sync: { ok: true },
    models: {},
    pendingText: "No project map resolved for cwd.",
  });
  const unmappedPayload = extractJsonScript(unmappedHtml, "cockpit-data");
  assert.equal(unmappedPayload.pendingSummary.supplied, false);
  assert.match(unmappedHtml, /No structured pending summary supplied/);
  assert.match(unmappedHtml, /Pending Status \(Unstructured \/ Unmapped\)/);

  const chromeBin = findChromeBinary();
  if (!chromeBin) return;

  const outDir = tempDir("tedy-v062-cockpit-wcag-");
  const darkOverview = join(outDir, "cockpit-dark-overview.html");
  const lightOverviewAllOpen = join(outDir, "cockpit-light-overview-open.html");
  const darkModels = join(outDir, "cockpit-dark-models.html");
  const lightModels = join(outDir, "cockpit-light-models.html");
  const darkAdrs = join(outDir, "cockpit-dark-adrs.html");
  const unmappedDark = join(outDir, "cockpit-unmapped-dark.html");
  writeFileSync(darkOverview, html, "utf8");
  writeFileSync(
    lightOverviewAllOpen,
    html.replace('<html lang="en">', '<html lang="en" data-theme="light">').replaceAll('<details class="curtain">', '<details class="curtain" open>'),
    "utf8",
  );
  writeFileSync(darkModels, html.replace('let tab = "overview";', 'let tab = "models";'), "utf8");
  writeFileSync(
    lightModels,
    html.replace('<html lang="en">', '<html lang="en" data-theme="light">').replace('let tab = "overview";', 'let tab = "models";'),
    "utf8",
  );
  writeFileSync(darkAdrs, html.replace('let tab = "overview";', 'let tab = "adrs";'), "utf8");
  writeFileSync(unmappedDark, unmappedHtml, "utf8");

  for (const [label, filePath] of [
    ["cockpit-dark-overview", darkOverview],
    ["cockpit-light-overview-open", lightOverviewAllOpen],
    ["cockpit-dark-models", darkModels],
    ["cockpit-light-models", lightModels],
    ["cockpit-dark-adrs", darkAdrs],
    ["cockpit-unmapped-dark", unmappedDark],
  ]) {
    const desktop = await auditHtmlFile(filePath, { chromeBin, viewportWidth: 1280, viewportHeight: 800, timeoutMs: 45000 });
    assert.equal(desktop.ok, true, `${label} desktop WCAG issues: ${JSON.stringify(desktop.issues)}`);
    const mobile = await auditHtmlFile(filePath, { chromeBin, viewportWidth: 390, viewportHeight: 844, timeoutMs: 45000 });
    assert.equal(mobile.ok, true, `${label} mobile WCAG issues: ${JSON.stringify(mobile.issues)}`);
  }
});

test("v0.62.0 Layer 1 telemetry kill criteria (ADRs 0085-0089), Layer 3 FE references, GLOSSARY, and governance invariants hold", () => {
  const telemetry = evaluateKillCriteria(REPO);
  const standingAdrs = new Set(telemetry.standing.map((r) => r.adr));
  for (const adr of ["0085", "0086", "0087", "0088", "0089"]) {
    assert.ok(standingAdrs.has(adr), `kit-telemetry missing standing kill criterion for ADR ${adr}`);
  }
  const adr86 = telemetry.standing.find((r) => r.adr === "0086");
  assert.equal(adr86?.observed?.maxFpRatio, 0.05);
  assert.match(adr86?.rule ?? "", /writing-craft\.md/);
  assert.equal(telemetry.standing.length + telemetry.datedReviews.length, 35);

  const ketchup = readFileSync(join(REPO, "plugin/skills/pending/references/ketchup.md"), "utf8");
  assert.match(ketchup, /<= 100/);
  assert.match(ketchup, /\[merged #N\]/);
  assert.match(ketchup, /\[in flight\]/);
  assert.match(ketchup, /\[blocked by:/);
  assert.match(ketchup, /\[gated by: human\]/);
  assert.match(ketchup, /\[waiting on external\]/);
  assert.match(ketchup, /\[done\]/);
  assert.match(ketchup, /session recap/);

  const pendingSkill = readFileSync(join(REPO, "plugin/skills/pending/SKILL.md"), "utf8");
  assert.match(pendingSkill, /references\/ketchup\.md/);
  assert.match(pendingSkill, /session recap/);
  assert.doesNotMatch(pendingSkill, /card|job|cockpit|approve/i);

  const research = readFileSync(join(REPO, "plugin/skills/advisor/references/research-and-distill.md"), "utf8");
  assert.match(research, /Source × Theme/);
  assert.match(research, /Pairwise Orthogonal Tension Ledger/);
  assert.match(research, /Zero-Quota Honesty/);

  const revReply = readFileSync(join(REPO, "plugin/shared/reviewer-reply.md"), "utf8");
  assert.match(revReply, /Dispatch Ledger/);
  assert.match(revReply, /No-Restatement Synthesis/);

  const openPr = readFileSync(join(REPO, "plugin/skills/dev/references/opening-the-pr.md"), "utf8");
  assert.match(openPr, /5-Tier Ordering/);
  assert.match(openPr, /HEAD\^\{tree\}/);
  assert.match(openPr, /1 task = 1 branch = 1 PR/);

  const glossary = readFileSync(join(REPO, "GLOSSARY.md"), "utf8");
  for (const term of ["Ketchup", "Recall Capsule", "Blocked vs Gated", "Cost Data Quality", ".out-of-scope/", "Status Delete-Zone"]) {
    assert.ok(glossary.includes(term), `GLOSSARY.md missing term ${term}`);
  }

  const manifest = loadManifest(REPO);
  assert.equal(manifest.clis.length, 47);
  assert.equal(manifest.skills.length, 9);
  for (const id of ["dev", "review-pr", "pm"]) {
    const s = manifest.skills.find((x) => x.id === id);
    assert.equal(s?.capChars, 8100);
  }
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8"));
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0);
  assert.deepEqual(checkKit(REPO), []);
});
