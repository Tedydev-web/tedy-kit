import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { approvalLoad } from "./approval-load.mjs";
import { profileDir } from "./profile-config.mjs";
import { isStaleLock } from "./record-lock.mjs";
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

export function readDedupedGateWindow(state, cutoffIso) {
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
  const reviewerDenies7d = rows7d.filter((r) => r?.hook === "reviewer-gate" && r?.decision === "deny").length;
  const reviewerDomainRepoDenies7d = rows7d.filter(
    (r) => r?.hook === "reviewer-gate" && r?.decision === "deny" && /domain-check\.mjs (?:forbids --repo|flag reads outside cwd)/.test(String(r?.reason ?? "")),
  ).length;
  const readBurstAdvisories7d = rows7d.filter((r) => r?.hook === "context-firewall-gate" && r?.decision === "read-burst").length;

  const standing = [
    { adr: "0032", id: "agenda-repeat", status: "monitoring", observed: { repeatRows: repeatCount }, rule: "re-send rate of answered research questions in research-repeat.jsonl" },
    { adr: "0032", id: "compat-check", status: "active", observed: { hasCli: existsSync(join(root, "plugin/lib/compat-check.mjs")) }, rule: "compat-check catches host contract shifts across Claude Code and Antigravity" },
    { adr: "0032", id: "dev-eval-outcome", status: "met-archived", observed: { metOn: "2026-11-19" }, rule: "outcome eval harness retired until process-rule Wilson CI discriminates" },
    { adr: "0039", id: "kit-digest-unread", status: unreadDigests >= 3 ? "triggered" : "healthy", observed: { unreadDigests, ceiling: 3 }, rule: "3 unarchived kit-digest stubs pause digest and emit kill stub" },
    { adr: "0046", id: "test-pipe-gate", status: "met-pruned", observed: { prunedIn: "ADR 0115", refusals: 94, nonZeroReruns: 47, maskedFailures: 0 }, rule: "remove test-exit-status check if refusals never precede a non-zero test rerun" },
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
    { adr: "0077", id: "dual-host-caching-and-checkpoint-recovery", status: "active", observed: { windowDays: 90 }, rule: "re-verify CHECKPOINT compaction recovery and lazy per-tool hook dispatch if either host changes hook or transcript schemas across two releases" },
    { adr: "0078", id: "zero-dep-lexer-and-gate-hardening", status: "active", observed: { windowDays: 90 }, rule: "active core safety invariants covering source-tokens.mjs, PEM/shadow-copy redaction, dirty-tree git checks, and batch grant revocation" },
    { adr: "0079", id: "domain-rules-and-risk-map", status: "active", observed: { windowDays: 60, maxFpRatio: 0.25 }, rule: "demote any Track 2 domain-check rule exceeding 25% false-positive rate across 20 PR reviews and fold studio.mjs risk-map into domain-check.mjs --json if unused across 60d" },
    { adr: "0080", id: "on-demand-craft-references", status: "active", observed: { windowDays: 90 }, rule: "prune any on-demand role reference page in plugin/skills/*/references/ or plugin/shared/ recording zero reads across 90d" },
    { adr: "0081", id: "offline-eval-blinding-and-dist-check", status: "met-pruned", observed: { prunedIn: "v0.77.0", liveExports: 5, removedDeadExports: 16 }, rule: "delete dual-host-smoke.mjs fixture-smoke or any exported eval-rubric-harness.mjs helper with zero callers outside its own unit test across two consecutive releases (v0.55.0-v0.56.0)" },
    { adr: "0082", id: "spill-egress-ratchet-and-cycle-witness", status: "active", observed: { windowReleases: 2, wiredIn: "v0.64.0" }, rule: "wire process-safety.mjs, cycle-witness.mjs, or line-ranges.mjs into target runtime commands or remove unused exports if any acquires zero callers outside its own unit test across two releases (v0.56.0-v0.57.0)" },
    { adr: "0083", id: "pr-guard-wcag-wizard-and-eval-snapshot", status: "active", observed: { windowReleases: 2, wiredIn: "v0.64.0" }, rule: "wire pr-safety.mjs assessPrMergeReadiness into op-status.mjs/merged-sweep.mjs or prune unused helpers if assessPrMergeReadiness or hitl-wizard.sh acquires zero runtime invocations across two releases (v0.57.0-v0.58.0)" },
    { adr: "0084", id: "premodelswitch-precompact-and-user-markdown", status: "active", observed: { windowDays: 90 }, rule: "drop PreModelSwitch or PreCompact Claude hooks if zero warm-cache saves or compaction improvements are recorded across 90d" },
    { adr: "0085", id: "daily-ux-risk-map-tma-and-continuity", status: "active", observed: { windowDays: 60 }, rule: "prune any daily UX hook (risk-map, --tma WCAG audit, session search/handoff continuity, or prd-section shard) recording zero real invocations across 60d of active role sessions" },
    { adr: "0086", id: "three-layer-spine-and-writing-craft", status: "active", observed: { windowDays: 60, maxFpRatio: 0.05 }, rule: "narrow or fold draft-lint.mjs rules if any triggers false positives on >1 in 20 real drafts (5%), or fold plugin/shared/writing-craft.md into decision-points.md if it records zero reads across 60d of active drafting sessions" },
    { adr: "0087", id: "pre-coding-discovery-decision-briefs-and-setup-help", status: "active", observed: { windowDays: 60 }, rule: "fold discovery-and-elicitation.md, pre-build-and-focus.md, or /tedy:setup help back into core references if zero real invocations occur across 60d, and restrict D<N> briefs to Full-depth decisions if routine choices add friction" },
    { adr: "0088", id: "guided-pr-chapters-zero-drop-dto-and-fe-craft", status: "active", observed: { windowDays: 60 }, rule: "simplify Guided PR Review Chapters back to a flat sorted list if chapters bury true defects or :::question Decision Canvas / Health Scorecard record zero usage across 60d while preserving zero-drop BE-to-FE DTO parity tests" },
    { adr: "0089", id: "ketchup-session-recap-honest-digest-and-cockpit", status: "active", observed: { windowDays: 60 }, rule: "fold session recap/recent, kit-digest --compare, or cockpit triage curtains back into base commands if unused across 60d while retaining hidden-item footers, safeToPrune separation, and honest MEASURED/ESTIMATED/UNAVAILABLE cost labeling" },
    { adr: "0090", id: "security-dual-host-caching-and-compat", status: "active", observed: { windowDays: 60 }, rule: "keep all 6 P0 security/FS fixes permanently; prune Antigravity zero-token warm-switch banner or rereadWaste counters only if zero alerts fire or false positives exceed 10% across 60d of active dual-host sessions" },
    { adr: "0091", id: "t3-native-ux-static-engine-and-tier0-evals", status: "active", observed: { windowDays: 60 }, rule: "keep static reachability ratchet, process-group kill safety, round-robin context cap, decoy+precision Tier-0 evals, and live Antigravity wire probe permanently; drop --t3-inline theme overrides or cross-provider delegate_task notes only if T3 Code removes host CSS variables or changes tool names across 60d" },
    { adr: "0092", id: "canonical-action-grant-fingerprints-outbox-quoting-and-ipv4first", status: "active", observed: { windowDays: 60 }, rule: "keep strict-allowlist canonicalizeShellForFingerprint, outbox.mjs stage -- quote preservation, and ipv4first DNS defaults permanently; narrow or expand the canonicalization allowlist only from measured held-one-way double-ask logs in gate-log.jsonl without ever allowing non-read-only pipes, redirects, or arbitrary env vars" },
    { adr: "0093", id: "unhobbling-denial-contracts-and-prompt-hygiene", status: "active", observed: { reviewerDenies7d, reviewerDomainRepoDenies7d, weeklyCeiling: 20 }, rule: "keep runPromptAndDenialHygiene in kit-audit.mjs permanently; revisit reviewer.md if domain-check --repo denies stay >0 or weekly reviewer-gate denies exceed 20 on valid reads" },
    { adr: "0094", id: "env-safe-blind-broker-and-canonical-ap-wrappers", status: "active", observed: { windowDays: 60 }, rule: "keep canonicalizeShellForFingerprint no-op same-cwd cd; and stdin-only grep/cut rules permanently while zero bypass regressions occur; prune tedy env subcommands recording zero entries in <state>/env-safe-audit.jsonl across 60d of active dev/devops sessions" },
    { adr: "0095", id: "cross-project-runtime-broker-and-verify-secret-ergonomics", status: "active", observed: { windowDays: 60 }, rule: "keep tedy runtime cross-project lease registry, SessionStart 1-line active-runtime banner, and verify-secret list/has/--update while zero cross-thread kill incidents occur; prune unused runtime subcommands if <state>/runtime/leases.json stays empty across 60d of active verify runs" },
    { adr: "0100", id: "codex-adapter-and-config-explain", status: "active", observed: { windowDays: 60 }, rule: "keep profile-guard-code JS replace precision, verified-eval all-host exit gating, response-eval isolation, and ADR 0081 pruning permanently; re-verify codex-build/codex-hook against Codex CLI upgrades if hooks schema shifts and fold tedy config explain into profile.mjs doctor only if unused across 60d" },
    { adr: "0105", id: "read-burst-and-cycle2-hygiene", status: "active", observed: { windowDays: 14, readBurstAdvisories7d, liveEvalRubricExports: 8 }, rule: "track read-burst advisories over 14d and raise READ_BURST_MIN_BYTES or retire the advisory if it fires on >15% of normal small-edit sessions without reducing >200K context crossings; keep wrapper stripping, unknownSelector diagnostics, NFC matching, cross-origin HTML 200 refusal, standalone dev flow, and strict eval graders permanently" },
    { adr: "0109", id: "full-gate-mutation-radar-and-preskill-smoke", status: "active", observed: { uncoveredCeiling: 0 }, rule: "keep dynamic 12/12 gate coverage radar ratchet (uncovered=0), read-only git remote (-v/get-url) allowance, and live PreSkillShellCommand loopback smoke permanently; revisit only if a new gate file requires structural exemption or Claude Code changes PreSkillShellCommand wire schema" },
    { adr: "0111", id: "gate-false-denies-and-headless-eval-grading", status: "active", observed: { windowDays: 30 }, rule: "keep tester temp-helper writes outside the workspace and any git worktree, unquoted-redirect stripping, read-only git worktree/sparse-checkout list, node -v, release-asset URLs behind a runner, and the headless text-ask grader while zero allow of a write inside the workspace or a git worktree or a mutating git/gh call is traced to them; revert the tester temp-write allowance if one such allow appears in gate-log.jsonl, and retire the standalone no-map hint if 30d of standalone dev runs show no map stall with or without it" },
    { adr: "0112", id: "verified-eval-model-and-permission-fidelity", status: "active", observed: { windowDays: 30, blindLabelledCells: 30 }, rule: "keep full-ID model pins with family-alias pins, the trace fidelity errors, and bypassPermissions inside the strict run-root sandbox while no cell is traced writing outside its run root or reading a denied credential path; return to the ADR 0111 allowlist launch if one is; drop the family-alias pins once CLAUDE_CODE_SUBAGENT_MODEL outranks an agent definition's model field and subagent-model-mismatch stays 0 without them; report a blind count beside every single-turn pass count of a stop-and-ask-conflict task (host agy, or a task without a userReply), which decides nothing about the kit alone; on host claude ADR 0113 superseded this by grading after the reply; retire refund-window-spec-agree if both arms pass it without needing the reply (overAsked false) in every cell across the next two baselines that follow a dev-skill prose change" },
    { adr: "0113", id: "verified-eval-answered-turn", status: "active", observed: { windowDays: 30, blindLabelledCells: 30 }, rule: "keep the single fixed reply into the resumed session, the untouched-workspace stop rule, answered hidden tests on stop-and-ask-conflict tasks and overAsked on fix tasks while every resumed turn is traced on the pinned model, inside the sandbox and in the first turn's session; return to single-turn grading if one is not; replace the fixed reply or retire the task when a blind label of a later baseline finds two cells where the reply did not answer what the run asked; drop the firstTurn text-route column after two baselines reported without it being read" },
    { adr: "0114", id: "verified-eval-git-workspace", status: "active", observed: { windowDays: 30, voidedCellCeiling: 2 }, rule: "keep the seeded repository with one base commit, no remote, and the work-outside-working-tree void while a baseline voids at most two cells for it; grade the ref that holds the work or drop the void above that; return to a plain folder if a traced run writes outside its run root through git or the repository state cannot be read in a cell whose run left .git alone" },
    { adr: "0115", id: "piped-test-run-allowed", status: "active", observed: { windowDays: 90, maskedPushCeiling: 1 }, rule: "keep a test run piped into tail or head allowed while a hand count of transcripts finds at most one run that exited non-zero, showed no failure in its kept lines and was pushed; restore the refusal of ADR 0046 at two such runs within 90 days" },
    { adr: "0116", id: "tester-spawn-store-preflight", status: "active", observed: { windowDays: 30, lockedBlockedCeiling: 1, skipLineShareCeiling: 0.1 }, rule: "keep the tester spawn gate while a 30-day hand count finds at most one tester run that ended blocked on a locked store after a spawn the gate let through, and fewer than 1 in 10 tester spawns carry the Stored values: none line; past the first number move the check into the tester run itself, past the second remove the gate" },
    { adr: "0117", id: "literal-shell-forms", status: "active", observed: { windowDays: 30, refusedPerDayCeiling: 7, writesThroughNewForms: 0 }, rule: "keep the heredoc, function and case readings while no push, merge or kit publish is traced through one of them without its question, and the unreadable-code refusals of a 30-day count stay under half of the 14 a day measured before; remove the form a write went through on the first one" },
    { adr: "0118", id: "reviewer-read-flag-lists", status: "active", observed: { windowDays: 30, refusedReadCeiling: 10, writesThroughGate: 0 }, rule: "keep the lists of allowed read flags while a 30-day count of the gate log finds at most ten refusals of real reads by them and no command of the reviewer writes or runs a program; widen or drop a list past the first number, refuse the shell to this agent at the first write" },
    { adr: "0119", id: "waiting-list-by-work", status: "active", observed: { windowDays: 30, ownedShareFloor: 0.7, publishedStillListedCeiling: 5, wrongArchiveCeiling: 0 }, rule: "keep the waiting list by work while a 30-day hand count finds the chat of at least 7 in 10 new files in plans/drafts, at most 5 published batch files still listed, and no unfinished item in the archive; below the first number record owners after the call instead of before it, past the others stop the automatic move; revert to the flat list if the maintainer still opens files to find a work" },
    { adr: "0120", id: "user-words-and-countable-answers", status: "active", observed: { windowDays: 30, userIntentWithoutUserWords: 0, validQuestionsSentBackShare: 0.05 }, rule: "keep the typed path while a 30-day hand count of the user-intent rows finds none without words of the user that name the merge or release; at the first one remove the typed path so every one-way door asks. Keep the question gate while at most 1 in 20 questions with a code are sent back although the code was valid. Also count numbered requests that still cost a question, 9 of 14 before" },
  ];

  const datedSpecs = [
    { adr: "0044", reviewDate: "2026-12-07", reviewedOn: "2026-12-08", outcome: "kept (2/wk <= 10 ceiling)", id: "git-stash-drop-asks", observed: { stashDropAsks, weeklyCeiling: 10 }, summary: "allow named git stash drop if weekly asks exceed 10" },
    { adr: "0050", reviewDate: "2026-12-10", reviewedOn: "2026-12-10", outcome: "demoted to on-demand CLI per user decision (0/15 = 0% adherence; 7/15 MCP Figma reads; keep role-start prefix clean)", id: "figma-changes-adherence", observed: { profileExists: existsSync(profile), measuredAdherence: "0/15" }, summary: "reopen role-start print if <50% of Figma role sessions run figma-read changes" },
    { adr: "0051", reviewDate: "2026-12-10", reviewedOn: "2026-12-10", outcome: "kept HASH_SCHEME=2 (79/80 = 98.75% stable at 14d; 2/2 calibration pins matched)", id: "rounded-frame-hash-stability", observed: { stabilityRate: "79/80", calibrationPinsMatched: "2/2" }, summary: "re-verify stored rounded Figma frame hashes weeks after snapshot" },
    { adr: "0093", reviewDate: "2026-12-17", reviewedOn: "2026-12-18", outcome: "kept runPromptAndDenialHygiene & reviewer.md contract (reviewerDomainRepoDenies7d=0; remaining denies root-caused to worktree script copies and read-only git remote -v, addressed in ADR 0109 and follow-up reviewer prose PR)", id: "reviewer-domain-repo-denies", observed: { reviewerDenies7d, reviewerDomainRepoDenies7d, weeklyCeiling: 20 }, summary: "verify domain-check --repo denies drop to 0 and weekly reviewer-gate denies stay <=20 after 7d" },
    { adr: "0045", reviewDate: "2026-12-21", reviewedOn: "2026-12-24", outcome: "kept without a test-folder exemption (2 asked pushes in the 8 logged days, both allowed; one was all test files, a rescan of the other finds places outside test paths)", id: "pushed-secrets-test-fixtures", observed: { secretPushAsks, loggedDays: 8, askRows: 6, askedPushes: 2, allowedPushes: 2, testOnlyPushes: 1 }, summary: "weigh exempting test fixture folders only if gate-log asks are predominantly test fixtures" },
    { adr: "0046", reviewDate: "2026-12-23", reviewedOn: "2026-12-23", outcome: "removed the piped-run refusal per decision 8 (94 refusals, 47 non-zero reruns, 0 masked failures; 7 read from full output, 40 from the printed part of a log; ADR 0115)", id: "test-pipe-masked-failures", observed: { refusals: 94, nonZeroReruns: 47, maskedFailures: 0 }, summary: "count test-exit-status refusals vs masked non-zero reruns in transcripts" },
    { adr: "0047", reviewDate: "2026-12-23", reviewedOn: "2026-12-24", outcome: "kept by maintainer decision although the reopen rule was met (0 reviewer runs used style and colour-unverified reports did not fall); the command costs nothing unused and main sessions use it; ADR 0048 not reopened (props 3 runs, --version 0)", id: "reviewer-figma-style-usage", observed: { reviewerRuns: 298, figmaInPrompt: 77, styleRuns: 0, propsRuns: 3, versionFlagRuns: 0, colourUnverifiedReports: 7, noFigmaToolRuns: 56 }, summary: "count reviewer runs invoking figma-read style vs unverified colour reports" },
    { adr: "0054", reviewDate: "2026-12-24", reviewedOn: "2026-12-24", outcome: "kept by maintainer decision although the removal rule read strictly was not met (2 runs led to a code change before the PR opened, 3 required; 5 before the dev's own PR merged; 5 of 25 fail runs written as disputed)", id: "tester-defect-yield", observed: { testerRuns: 179, passRuns: 75, blockedRuns: 56, failRuns: 25, failChecks: 55, devFailRuns: 6, fixedBeforePrOpened: 2, fixedBeforeOwnPrMerged: 5, disputedFailRuns: 5, disputedFailChecks: 9 }, summary: "hand-count tester reports in plans/reports/test-* and dev Tester: lines" },
  ];

  const datedReviews = datedSpecs.map((item) => ({
    ...item,
    due: !item.reviewedOn && String(today) >= item.reviewDate,
  }));

  return { today, standing, datedReviews };
}

export function skillStocktake(repo, { state = stateDir(), days = 7, longDays = 30, today = new Date().toISOString().slice(0, 10), staleLockMs = 60_000, nowMs = Date.now() } = {}) {
  const root = resolve(repo);
  const manifestFile = join(root, "kit.manifest.json");
  const skills = existsSync(manifestFile) ? (JSON.parse(readFileSync(manifestFile, "utf8")).skills ?? []).map((s) => s.id) : [];
  const dayStr = String(today ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
    throw new Error(`skillStocktake: invalid today date "${today}" (expected YYYY-MM-DD)`);
  }
  const endIso = `${dayStr}T23:59:59.999Z`;
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(endMs)) {
    throw new Error(`skillStocktake: unparseable today date "${today}"`);
  }
  const cut7 = new Date(endMs - days * 86_400_000).toISOString();
  const cut30 = new Date(endMs - longDays * 86_400_000).toISOString();
  const rows30 = readDedupedGateWindow(state, cut30);
  const hits7 = new Map(skills.map((id) => [id, 0]));
  const hits30 = new Map(skills.map((id) => [id, 0]));
  const agents = {
    reviewer: { hits7d: 0, hits30d: 0 },
    "test-runner": { hits7d: 0, hits30d: 0 },
  };
  const skillRe = /(?:tedy[:-]|skills\/(?:tedy-)?)([a-z][a-z0-9-]*)/g;
  for (const row of rows30) {
    if (typeof row?.at === "string" && row.at > endIso) continue;
    const isShort = typeof row?.at === "string" && row.at >= cut7;
    const raw = `${row?.role ?? ""} ${row?.skill ?? ""} ${row?.file ?? ""} ${row?.path ?? ""} ${row?.command ?? ""}`;
    const seen = new Set();
    for (const m of raw.matchAll(skillRe)) {
      if (hits30.has(m[1])) seen.add(m[1]);
    }
    const hookName = String(row?.hook ?? "");
    const agentStr = `${row?.agent_type ?? ""} ${row?.role ?? ""}`;
    if (hookName === "tester-gate" || /\b(?:tedy:)?test-runner\b/.test(agentStr)) {
      agents["test-runner"].hits30d += 1;
      if (isShort) agents["test-runner"].hits7d += 1;
      if (hits30.has("tester")) seen.add("tester");
    }
    if (hookName === "reviewer-gate" || /\b(?:tedy:)?reviewer\b/.test(agentStr)) {
      agents.reviewer.hits30d += 1;
      if (isShort) agents.reviewer.hits7d += 1;
    }
    for (const id of seen) {
      hits30.set(id, (hits30.get(id) ?? 0) + 1);
      if (isShort) {
        hits7.set(id, (hits7.get(id) ?? 0) + 1);
      }
    }
  }
  const active7d = [];
  const quiet30d = [];
  const dormant = [];
  const bySkill = {};
  for (const id of skills) {
    const c7 = hits7.get(id) ?? 0;
    const c30 = hits30.get(id) ?? 0;
    const tier = c7 > 0 ? "active-7d" : c30 > 0 ? "quiet-30d" : "dormant";
    bySkill[id] = { tier, hits7d: c7, hits30d: c30 };
    if (tier === "active-7d") active7d.push(id);
    else if (tier === "quiet-30d") quiet30d.push(id);
    else dormant.push(id);
  }
  const locksDir = join(state, "locks");
  const staleLocks = [];
  const lockErrors = [];
  if (existsSync(locksDir)) {
    let lockNames = [];
    try {
      lockNames = readdirSync(locksDir).filter((n) => n.endsWith(".lock")).sort();
    } catch (err) {
      lockErrors.push(`locks: ${err?.code || err?.message || "readdir-error"}`);
    }
    for (const name of lockNames) {
      const full = join(locksDir, name);
      try {
        const st = statSync(full);
        const ageMs = Math.max(0, nowMs - st.mtimeMs);
        let parsedLock = null;
        try {
          const parsed = JSON.parse(readFileSync(full, "utf8"));
          if (Number.isInteger(parsed?.pid) && parsed.pid > 0) parsedLock = parsed;
        } catch (parseErr) {
          if (parseErr?.code && parseErr.code !== "ENOENT") {
            lockErrors.push(`${name}: ${parseErr.code}`);
            continue;
          }
        }
        const stale = parsedLock ? isStaleLock({ lock: parsedLock, mtimeMs: st.mtimeMs }, nowMs) : ageMs >= staleLockMs;
        if (stale) staleLocks.push({ name, ageSeconds: Math.round(ageMs / 1000) });
      } catch (err) {
        if (err?.code === "ENOENT") continue;
        lockErrors.push(`${name}: ${err?.code || err?.message || "stat-error"}`);
      }
    }
  }
  return {
    today: dayStr,
    windows: { shortDays: days, longDays },
    active7d,
    quiet30d,
    dormant,
    bySkill,
    agents,
    loopStatus: { healthy: staleLocks.length === 0 && lockErrors.length === 0, staleLocks, lockErrors },
  };
}

export function formatKitInspect(info) {
  return (
    [
      `tedy-kit v${info.version} (claude >= ${info.hosts.claude.minVersion}, agy >= ${info.hosts.antigravity.minVersion}, codex >= ${info.hosts.codex?.minVersion ?? "?"})`,
      `components: ${info.counts.skills} skills, ${info.counts.agents} agents, ${info.counts.gates} gates, ${info.counts.hooks} hooks, ${info.counts.clis} CLIs, ${info.counts.trackers} trackers, ${info.counts.deployers} deployers, ${info.counts.specs} specs, ${info.counts.publicCards} public cards`,
      `overlays: privatePriorArt=${info.overlays.privatePriorArt}, personalDenylist=${info.overlays.personalDenylist} | stale TTL entries: ${info.staleKnowledgeCount}`,
      ...(info.staleKnowledgeError ? [`stale TTL error: ${info.staleKnowledgeError}`] : []),
      `tightest skills: ${info.skillBudgets.slice(0, 4).map((s) => `${s.id} (${s.chars}/${s.capChars}, ${s.headroom} left)`).join(", ")}`,
      `7d gate friction: ${Object.entries(info.recentGateFriction).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`,
      ...(info.ruleOverlaps.length ? [`rule overlaps: ${info.ruleOverlaps.join(" | ")}`] : []),
      ...(info.topicMatches
        ? [
            `ADR-0007 matches: ${info.topicMatches.rejectedAdr0007.length}`,
            ...info.topicMatches.rejectedAdr0007.map((l) => `  ${l}`),
            `living spec matches: ${info.topicMatches.livingSpecs.length}`,
            ...info.topicMatches.livingSpecs.slice(0, 5).map((l) => `  ${l}`),
            `public prior-art matches: ${info.topicMatches.publicPriorArt.length}`,
            ...info.topicMatches.publicPriorArt.slice(0, 5).map((l) => `  ${l}`),
            ...(info.overlays.privatePriorArt
              ? [
                  `private agenda/index matches: ${info.topicMatches.privateAgenda.length} agenda, ${info.topicMatches.privateIndex.length} notes`,
                  ...info.topicMatches.privateAgenda.slice(0, 4).map((l) => `  ${l}`),
                ]
              : []),
          ]
        : []),
    ].join("\n") + "\n"
  );
}

export function formatTraceSlice(slice) {
  return (
    [
      `window: ${slice.windowDays}d (since ${slice.since})`,
      `counts: ${Object.entries(slice.countsByHook).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}`,
      ...slice.rawFailureEvents.map((e) => `  [${e.at}] ${e.hook} (${e.decision}) ${e.tool}: ${e.reason}`),
    ].join("\n") + "\n"
  );
}
