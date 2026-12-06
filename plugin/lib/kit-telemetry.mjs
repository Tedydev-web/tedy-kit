import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { approvalLoad } from "./approval-load.mjs";
import { profileDir } from "./profile-config.mjs";
import { stateDir } from "./state-dir.mjs";

const STOP_WORDS = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "only", "when", "never", "every", "before", "after", "through"]);

export function ruleOverlapWarnings(repo, threshold = 0.55) {
  const manifestFile = join(resolve(repo), "kit.manifest.json");
  if (!existsSync(manifestFile)) return [];
  const m = JSON.parse(readFileSync(manifestFile, "utf8"));
  const laws = [];
  for (const s of m.skills ?? []) {
    const abs = join(resolve(repo), s.path);
    if (!existsSync(abs)) continue;
    const body = readFileSync(abs, "utf8");
    const block = body.split(/^## Iron laws\n/m)[1]?.split(/^## /m)[0] ?? "";
    for (const line of block.split("\n")) {
      const mLine = /^\d+\.\s+(.+)$/.exec(line.trim());
      if (!mLine) continue;
      const tokens = new Set((mLine[1].toLowerCase().match(/[a-z][a-z0-9-]{3,}/g) ?? []).filter((w) => !STOP_WORDS.has(w)));
      if (tokens.size >= 4) laws.push({ skill: s.id, text: mLine[1].slice(0, 90), tokens });
    }
  }
  const overlaps = [];
  for (let i = 0; i < laws.length; i += 1) {
    for (let j = i + 1; j < laws.length; j += 1) {
      if (laws[i].skill === laws[j].skill) continue;
      const shared = [...laws[i].tokens].filter((t) => laws[j].tokens.has(t)).length;
      const union = laws[i].tokens.size + laws[j].tokens.size - shared;
      const score = union ? shared / union : 0;
      if (score >= threshold) {
        overlaps.push(`${laws[i].skill} <-> ${laws[j].skill} (${Math.round(score * 100)}%): "${laws[i].text}"`);
      }
    }
  }
  return overlaps;
}

const DISPATCH_RESOLUTION = new Set(["held-one-way", "granted-one-way", "deny-shape"]);

function isSupersededAsk(row, next) {
  return (
    row?.decision === "ask" &&
    next &&
    next.hook === "gate-dispatch" &&
    DISPATCH_RESOLUTION.has(next.decision) &&
    (next.tool ?? "") === (row.tool ?? "") &&
    Math.abs(Date.parse(next.at) - Date.parse(row.at)) <= 1000
  );
}

export function traceSlice(state = stateDir(), { days = 7, limit = 25, includeApprovalTotals = true, projects, agyBrains } = {}) {
  const cutoffIso = new Date(Date.now() - days * 86_400_000).toISOString();
  const sinceDate = cutoffIso.slice(0, 10);
  const logFiles = ["gate-log.1.jsonl", "gate-log.jsonl"].map((n) => join(state, n)).filter((f) => existsSync(f));
  const parsedRows = [];
  for (const file of logFiles) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (typeof row?.at !== "string" || row.at < cutoffIso) continue;
        if (!["deny", "deny-shape", "held-one-way", "granted-one-way", "ask", "ask-on-error"].includes(row.decision)) continue;
        parsedRows.push(row);
      } catch {}
    }
  }
  const countsByHook = {};
  const recentFailures = [];
  for (let i = 0; i < parsedRows.length; i += 1) {
    const row = parsedRows[i];
    if (isSupersededAsk(row, parsedRows[i + 1]) || row.decision === "granted-one-way") continue;
    const key = `${row.hook}:${row.decision}`;
    countsByHook[key] = (countsByHook[key] ?? 0) + 1;
    recentFailures.push({
      at: row.at,
      hook: row.hook,
      decision: row.decision,
      tool: row.tool ?? "",
      reason: String(row.reason ?? row.error ?? "").slice(0, 200),
    });
  }
  let loadSummary = null;
  if (includeApprovalTotals) {
    try {
      const load = approvalLoad({
        state,
        since: sinceDate,
        ...(projects !== undefined ? { projects } : {}),
        ...(agyBrains !== undefined ? { agyBrains } : {}),
      });
      const totals = { hookAsks: 0, questions: 0, asked: 0, prompts: 0 };
      for (const dayRow of Object.values(load.days ?? {})) {
        totals.hookAsks += dayRow.hookAsks ?? 0;
        totals.questions += dayRow.questions ?? 0;
        totals.asked += dayRow.asked ?? 0;
        totals.prompts += dayRow.prompts ?? 0;
      }
      loadSummary = totals;
    } catch {}
  }
  return {
    windowDays: days,
    since: sinceDate,
    countsByHook,
    approvalTotals: loadSummary,
    rawFailureEvents: recentFailures.slice(-limit),
  };
}

function readDedupedGateWindow(state, cutoffIso) {
  const files = ["gate-log.1.jsonl", "gate-log.jsonl"].map((n) => join(state, n)).filter((f) => existsSync(f));
  const rawRows = [];
  for (const f of files) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line) continue;
      try {
        const row = JSON.parse(line);
        if (!cutoffIso || (typeof row?.at === "string" && row.at >= cutoffIso)) rawRows.push(row);
      } catch {}
    }
  }
  const deduped = [];
  for (let i = 0; i < rawRows.length; i += 1) {
    const row = rawRows[i];
    if (isSupersededAsk(row, rawRows[i + 1])) continue;
    deduped.push(row);
  }
  return deduped;
}

export function evaluateKillCriteria(repo, { state = stateDir(), profile = profileDir(), today = new Date().toISOString().slice(0, 10) } = {}) {
  const root = resolve(repo);
  const weekCutoff = new Date(Date.parse(`${String(today).slice(0, 10)}T23:59:59Z`) - 7 * 86_400_000).toISOString();
  const rows7d = readDedupedGateWindow(state, weekCutoff);
  const rowsAll = readDedupedGateWindow(state, "");
  const draftsDir = join(root, "plans/drafts");
  const draftNames = existsSync(draftsDir) ? readdirSync(draftsDir) : [];
  const unreadDigests = draftNames.filter((n) => n.includes("kit-digest") && !n.includes("kill")).length;
  const repeatFile = join(state, "research-repeat.jsonl");
  const repeatCount = existsSync(repeatFile)
    ? readFileSync(repeatFile, "utf8").split("\n").filter(Boolean).length
    : 0;
  const stashDropAsks = rows7d.filter((r) => String(r?.command ?? "").includes("git stash drop") && (r?.decision === "ask" || r?.decision === "held-one-way")).length;
  const secretPushAsks = rowsAll.filter((r) => String(r?.reason ?? "").includes("secret-looking")).length;
  const testPipeDenies = rowsAll.filter((r) => String(r?.reason ?? "").includes("test-exit-status")).length;

  const standing = [
    { adr: "0032", id: "agenda-repeat", status: "monitoring", observed: { repeatRows: repeatCount }, rule: "re-send rate of answered research questions in research-repeat.jsonl" },
    { adr: "0032", id: "compat-check", status: "active", observed: { hasCli: existsSync(join(root, "plugin/lib/compat-check.mjs")) }, rule: "compat-check catches host contract shifts across Claude Code and Antigravity" },
    { adr: "0032", id: "dev-eval-outcome", status: "met-archived", observed: { metOn: "2026-11-19" }, rule: "outcome eval harness retired until process-rule Wilson CI discriminates" },
    { adr: "0039", id: "kit-digest-unread", status: unreadDigests >= 3 ? "triggered" : "healthy", observed: { unreadDigests, ceiling: 3 }, rule: "3 unarchived kit-digest stubs pause digest and emit kill stub" },
    { adr: "0046", id: "test-pipe-gate", status: "monitoring", observed: { refusals: testPipeDenies }, rule: "remove test-exit-status check if refusals never precede a non-zero test rerun" },
    { adr: "0049", id: "weekly-research-schedule", status: "monitoring", observed: { repeatRows: repeatCount }, rule: "remove schedule if 4 weekly runs move zero agenda.md rows" },
    { adr: "0049", id: "outside-trial-lane", status: "monitoring", observed: { reviewBy: "2027-01-26" }, rule: "remove trial-lane paragraph if zero trials start or all trials are reverted" },
    { adr: "0069", id: "advisor-sweep-trace", status: "active", observed: { windowDays: 90 }, rule: "collapse unused advisor/sweep/trace-slice subcommands if unused across 10 kit sessions" },
    { adr: "0070", id: "kit-graph", status: "active", observed: { hasGraph: existsSync(join(root, "docs/kit-graph.json")) }, rule: "collapse kit-graph.json to in-memory scan if 10 kit changes surface zero overlaps" },
    { adr: "0071", id: "tedy-kb-handoff-sync", status: "active", observed: { windowDays: 30 }, rule: "fold unused kb/handoff/sync subcommands back into kit-ctl if unused for 30d" },
    { adr: "0072", id: "tedy-studio", status: "active", observed: { windowDays: 45 }, rule: "archive studio.mjs if cockpit/canvas sees zero invocations across 45d" },
    { adr: "0073", id: "domain-and-ui-check-fp", status: "active", observed: { maxFpRatio: 0.25 }, rule: "narrow or demote domain-check/ui-check rule if false-positive rate exceeds 1 in 4 across 20 runs" },
    { adr: "0074", id: "kit-audit", status: "active", observed: { windowDays: 90 }, rule: "fold tedy audit into release-only test suite if zero regressions are caught across 90d" },
    { adr: "0075", id: "verified-beta-evals", status: "active", observed: { windowDays: 90 }, rule: "fold verified-eval.mjs into plugin/tests/ as offline fixtures only if plugin/evals/verified/ and twoSidedBetaCompare record zero runs across two model upgrades or 90d" },
    { adr: "0076", id: "session-search-and-plan-diff", status: "active", observed: { windowDays: 90 }, rule: "fold session-search.mjs into kb-search.mjs and drop studio.mjs canvas --prev if zero invocations are recorded across 90d" },
  ];

  const datedSpecs = [
    { adr: "0044", reviewDate: "2026-12-07", id: "git-stash-drop-asks", observed: { stashDropAsks, weeklyCeiling: 10 }, summary: "allow named git stash drop if weekly asks exceed 10" },
    { adr: "0050", reviewDate: "2026-12-10", id: "figma-changes-adherence", observed: { profileExists: existsSync(profile) }, summary: "reopen role-start print if <50% of Figma role sessions run figma-read changes" },
    { adr: "0051", reviewDate: "2026-12-10", id: "rounded-frame-hash-stability", observed: {}, summary: "re-verify stored rounded Figma frame hashes weeks after snapshot" },
    { adr: "0045", reviewDate: "2026-12-21", id: "pushed-secrets-test-fixtures", observed: { secretPushAsks }, summary: "weigh exempting test fixture folders only if gate-log asks are predominantly test fixtures" },
    { adr: "0046", reviewDate: "2026-12-23", id: "test-pipe-masked-failures", observed: { testPipeDenies }, summary: "count test-exit-status refusals vs masked non-zero reruns in transcripts" },
    { adr: "0047", reviewDate: "2026-12-23", id: "reviewer-figma-style-usage", observed: {}, summary: "count reviewer runs invoking figma-read style vs unverified colour reports" },
    { adr: "0054", reviewDate: "2026-12-24", id: "tester-defect-yield", observed: {}, summary: "hand-count tester reports in plans/reports/test-* and dev Tester: lines" },
  ];

  const datedReviews = datedSpecs.map((item) => ({
    ...item,
    due: String(today) >= item.reviewDate,
  }));

  return { today, standing, datedReviews };
}
