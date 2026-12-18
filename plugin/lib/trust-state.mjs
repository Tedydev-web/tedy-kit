import { stripInvisibleAndControls } from "./unicode-safety.mjs";

export const TRUST_STATES = Object.freeze([
  "unreviewed",
  "agent-reviewed",
  "reviewed",
  "enforced",
  "proved",
  "unknown",
]);

export const SETTLED_TRUST_STATES = Object.freeze(["reviewed", "enforced", "proved"]);
export const UNSETTLED_TRUST_STATES = Object.freeze(["unreviewed", "agent-reviewed", "unknown"]);
export const REQUIRED_REVIEW_FIELDS = Object.freeze([
  "reviewed_by",
  "reviewed_on",
  "review_evidence",
  "reviewed_diff_hash",
]);

const TRUST_STATE_SET = new Set(TRUST_STATES);
const SETTLED_SET = new Set(SETTLED_TRUST_STATES);
const RESERVED_AGENT_REVIEWERS = new Set([
  "agent",
  "ai",
  "assistant",
  "llm",
  "bot",
  "claude",
  "codex",
  "gemini",
  "antigravity",
  "copilot",
  "subagent",
  "tedy-reviewer",
  "tedy-test-runner",
  "automated",
  "auto",
]);
const AGENT_QUALIFIED_RE = /^(?:agent|bot|ai|llm|claude|codex|gemini|antigravity|copilot|subagent|tedy-reviewer|tedy-test-runner|automated)(?:[\s:/._-]|$)/i;
const BOT_SUFFIX_RE = /\[bot\]$/i;
const PLACEHOLDER_EVIDENCE = new Set(["ok", "yes", "n/a", "na", "none", "-", "tbd", "lgtm", "done"]);
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DIFF_HASH_RE = /^[0-9a-f]{7,64}$/i;

function trimmedString(value) {
  return typeof value === "string" ? stripInvisibleAndControls(value).trim() : "";
}

export function isIsoCalendarDate(value) {
  const s = trimmedString(value);
  const match = ISO_DATE_RE.exec(s);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

export function isValidDiffHash(value) {
  return DIFF_HASH_RE.test(trimmedString(value));
}

export function isReservedAgentReviewer(value) {
  const raw = trimmedString(value).toLowerCase();
  if (!raw) return false;
  const s = raw.replace(/^@+/, "");
  if (!s) return false;
  return RESERVED_AGENT_REVIEWERS.has(s) || AGENT_QUALIFIED_RE.test(s) || BOT_SUFFIX_RE.test(s);
}

function normalizeDependsOn(raw) {
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((entry) => trimmedString(String(entry ?? ""))).filter(Boolean))];
  }
  if (typeof raw === "string" && raw.trim()) {
    return [...new Set(stripInvisibleAndControls(raw).split(/[;,]/).map((entry) => entry.trim()).filter(Boolean))];
  }
  return [];
}

export function normalizeTrustRecord(input, { defaultState = "unreviewed" } = {}) {
  const obj = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const id = trimmedString(obj.id ?? obj.title ?? "") || null;
  const rawState = obj.trust_state ?? obj.trustState ?? obj.state ?? obj.status;
  const fallback = TRUST_STATE_SET.has(defaultState) ? defaultState : "unknown";

  let declaredState;
  let downgradeReason = null;
  if (rawState === undefined || rawState === null || trimmedString(String(rawState)) === "") {
    declaredState = fallback;
  } else {
    const normalizedRaw = trimmedString(String(rawState)).toLowerCase();
    if (TRUST_STATE_SET.has(normalizedRaw)) {
      declaredState = normalizedRaw;
    } else {
      declaredState = "unknown";
      downgradeReason = "invalid-trust-state";
    }
  }

  const reviewed_by = trimmedString(obj.reviewed_by ?? obj.reviewedBy ?? "");
  const reviewed_on = trimmedString(obj.reviewed_on ?? obj.reviewedOn ?? "");
  const review_evidence = trimmedString(obj.review_evidence ?? obj.reviewEvidence ?? "");
  const reviewed_diff_hash = trimmedString(obj.reviewed_diff_hash ?? obj.reviewedDiffHash ?? "").toLowerCase();
  const depends_on = normalizeDependsOn(obj.depends_on ?? obj.dependsOn);

  const missingFields = [];
  const invalidFields = [];
  let agentSelfCert = false;

  if (!reviewed_by) missingFields.push("reviewed_by");
  else if (isReservedAgentReviewer(reviewed_by)) {
    invalidFields.push("reviewed_by");
    agentSelfCert = true;
  }

  if (!reviewed_on) missingFields.push("reviewed_on");
  else if (!isIsoCalendarDate(reviewed_on)) invalidFields.push("reviewed_on");

  if (!review_evidence) missingFields.push("review_evidence");
  else if (review_evidence.length < 3 || PLACEHOLDER_EVIDENCE.has(review_evidence.toLowerCase())) {
    invalidFields.push("review_evidence");
  }

  if (!reviewed_diff_hash) missingFields.push("reviewed_diff_hash");
  else if (!isValidDiffHash(reviewed_diff_hash)) invalidFields.push("reviewed_diff_hash");

  let effectiveState = declaredState;
  let demoted = false;
  let demotedFrom = null;

  if (declaredState === "reviewed") {
    if (agentSelfCert) {
      effectiveState = "agent-reviewed";
      demoted = true;
      demotedFrom = "reviewed";
      downgradeReason = "agent-cannot-self-certify-reviewed";
    } else if (missingFields.length || invalidFields.length) {
      effectiveState = "unreviewed";
      demoted = true;
      demotedFrom = "reviewed";
      downgradeReason = "incomplete-review-record";
    }
  }

  const settled = SETTLED_SET.has(effectiveState);

  return {
    id,
    rawState: rawState === undefined || rawState === null ? null : String(rawState),
    declaredState,
    effectiveState,
    settled,
    demoted,
    demotedFrom,
    downgradeReason,
    missingFields,
    invalidFields,
    reviewed_by: reviewed_by || null,
    reviewed_on: reviewed_on || null,
    review_evidence: review_evidence || null,
    reviewed_diff_hash: reviewed_diff_hash || null,
    depends_on,
  };
}

export function summarizeTrustGraph(rawRecords, { defaultState = "unreviewed" } = {}) {
  const list = Array.isArray(rawRecords) ? rawRecords : [];
  const normalized = list.map((rec, index) => {
    const norm = normalizeTrustRecord(rec, { defaultState });
    return { ...norm, id: norm.id ?? `record-${index + 1}` };
  });

  const byId = new Map();
  const duplicateIds = [];
  for (const rec of normalized) {
    if (!byId.has(rec.id)) {
      byId.set(rec.id, [rec]);
    } else {
      duplicateIds.push(rec.id);
      byId.get(rec.id).push(rec);
    }
  }

  const unresolvedPremisesFor = (root) => {
    const unsettled = new Set();
    if ((byId.get(root.id)?.length ?? 0) > 1) {
      unsettled.add(`duplicate:${root.id}`);
    }
    const pathStack = new Set([root.id]);
    const doneNodes = new Set();
    const walk = (currId, depsList) => {
      for (const depId of depsList) {
        if (!byId.has(depId)) {
          unsettled.add(`missing:${depId}`);
          continue;
        }
        if (depId === currId) {
          unsettled.add(`self:${depId}`);
          continue;
        }
        if (pathStack.has(depId)) {
          unsettled.add(`cycle:${depId}`);
          continue;
        }
        const deps = byId.get(depId);
        if (deps.length > 1) unsettled.add(`duplicate:${depId}`);
        for (const dep of deps) {
          if (!dep.settled) unsettled.add(depId);
        }
        if (doneNodes.has(depId)) continue;
        pathStack.add(depId);
        for (const dep of deps) {
          walk(depId, dep.depends_on);
        }
        pathStack.delete(depId);
        doneNodes.add(depId);
      }
    };
    walk(root.id, root.depends_on);
    return [...unsettled].sort();
  };

  const counts = Object.fromEntries(TRUST_STATES.map((state) => [state, 0]));
  const records = normalized.map((rec) => {
    counts[rec.effectiveState] += 1;
    const trustingOn = unresolvedPremisesFor(rec);
    const effectiveSettled = rec.settled && trustingOn.length === 0;
    return { ...rec, trustingOn, effectiveSettled };
  });

  const settledCount = records.filter((rec) => rec.effectiveSettled).length;
  const unsettledCount = records.filter((rec) => !rec.settled).length;
  const trustingCount = records.filter((rec) => rec.settled && !rec.effectiveSettled).length;
  const demotedCount = records.filter((rec) => rec.demoted).length;
  const uniqueDupIds = [...new Set(duplicateIds)].sort();
  const totalUnsettled = records.length - settledCount;

  const verdict = records.length === 0 ? "empty" : totalUnsettled === 0 && uniqueDupIds.length === 0 ? "clean" : "trusting";
  let summaryLine;
  if (verdict === "empty") {
    summaryLine = "empty (0 records)";
  } else if (verdict === "clean") {
    summaryLine = `clean (${settledCount} settled, 0 unsettled)`;
  } else {
    const parts = UNSETTLED_TRUST_STATES
      .filter((state) => counts[state] > 0)
      .map((state) => `${counts[state]} ${state}`);
    if (trustingCount > 0) parts.push(`${trustingCount} transitive`);
    if (uniqueDupIds.length > 0) parts.push(`${uniqueDupIds.length} duplicate-id`);
    summaryLine = `trusting (${totalUnsettled} unsettled: ${parts.join(", ")})`;
  }

  return {
    verdict,
    summaryLine,
    total: records.length,
    counts,
    settledCount,
    unsettledCount,
    trustingCount,
    totalUnsettled,
    demotedCount,
    duplicateIds: uniqueDupIds,
    records,
  };
}
