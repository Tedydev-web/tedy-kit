import { collapseDisplayPadding, stripInvisibleAndControls } from "./unicode-safety.mjs";

const FAILING_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"]);
const FAILING_STATES = new Set(["FAILURE", "ERROR"]);
const PENDING_STATES = new Set(["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", "REQUESTED"]);
const BLOCKED_MERGE_STATES = new Set(["BLOCKED", "DIRTY", "BEHIND", "UNSTABLE", "DRAFT", "UNKNOWN"]);

function stripHiddenHtmlCommentsOnce(src) {
  let out = "";
  let cursor = 0;
  while (cursor < src.length) {
    const start = src.indexOf("<!--", cursor);
    if (start === -1) {
      out += src.slice(cursor);
      break;
    }
    out += src.slice(cursor, start);
    if (src.startsWith("<!-->", start)) {
      cursor = start + 5;
      continue;
    }
    if (src.startsWith("<!--->", start)) {
      cursor = start + 6;
      continue;
    }
    const end = src.indexOf("-->", start + 4);
    if (end === -1) break;
    cursor = end + 3;
  }
  return out;
}

export function stripHiddenHtmlComments(text) {
  let cur = String(text ?? "");
  for (let pass = 0; pass < 16; pass += 1) {
    const next = stripHiddenHtmlCommentsOnce(cur);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

export function sanitizeUntrustedPrText(text, { maxChars = 4000, stripHiddenHtml = true, collapsePadding = false } = {}) {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  let cleaned = stripHiddenHtml ? stripHiddenHtmlComments(normalized) : normalized;
  cleaned = stripInvisibleAndControls(cleaned);
  if (stripHiddenHtml) cleaned = stripHiddenHtmlComments(cleaned);
  if (collapsePadding) cleaned = collapseDisplayPadding(cleaned);
  const stripped = cleaned !== normalized;
  let truncated = false;
  if (Number.isInteger(maxChars) && maxChars > 0 && cleaned.length > maxChars) {
    cleaned = `${cleaned.slice(0, maxChars)}…`;
    truncated = true;
  }
  return { text: cleaned, stripped, truncated };
}

export function sanitizePrCommentBody(text, opts = {}) {
  return sanitizeUntrustedPrText(text, opts).text;
}

export function assessPrMergeReadiness(pr) {
  const data = pr && typeof pr === "object" ? pr : {};
  const blockedReasons = [];
  const failedChecks = [];
  const pendingChecks = [];
  const rollupFailed = [];
  const rollupPending = [];

  const isFork = data.isCrossRepository === true;
  if (isFork) blockedReasons.push("cross_repository_fork");

  const state = typeof data.state === "string" ? data.state.toUpperCase() : "";
  if (state && state !== "OPEN") blockedReasons.push(`not_open:${state}`);
  if (data.isDraft === true) blockedReasons.push("draft");

  const mergeable = typeof data.mergeable === "string" ? data.mergeable.toUpperCase() : "";
  if (mergeable === "CONFLICTING") blockedReasons.push("merge_conflicts");
  else if (mergeable === "UNKNOWN") blockedReasons.push("mergeable:UNKNOWN");

  const mergeState = typeof data.mergeStateStatus === "string" ? data.mergeStateStatus.toUpperCase() : "";
  if (BLOCKED_MERGE_STATES.has(mergeState)) blockedReasons.push(`merge_state:${mergeState}`);

  const reviewDecision = typeof data.reviewDecision === "string" ? data.reviewDecision.toUpperCase() : "";
  if (reviewDecision === "CHANGES_REQUESTED" || reviewDecision === "REVIEW_REQUIRED") {
    blockedReasons.push(`review:${reviewDecision}`);
  }

  const headRollup = typeof data.headRollupState === "string" ? data.headRollupState.toUpperCase() : "";
  if (FAILING_STATES.has(headRollup)) {
    failedChecks.push(`headRollupState:${headRollup}`);
    blockedReasons.push(`head_rollup:${headRollup}`);
  } else if (PENDING_STATES.has(headRollup)) {
    pendingChecks.push(`headRollupState:${headRollup}`);
    blockedReasons.push(`head_rollup:${headRollup}`);
  }

  const rollup = Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : [];
  for (const item of rollup) {
    if (!item || typeof item !== "object") continue;
    const name = String(item.name || item.context || "unnamed-check");
    const conclusion = typeof item.conclusion === "string" ? item.conclusion.toUpperCase() : "";
    const status = typeof item.status === "string" ? item.status.toUpperCase() : "";
    const itemState = typeof item.state === "string" ? item.state.toUpperCase() : "";
    if (FAILING_CONCLUSIONS.has(conclusion) || FAILING_STATES.has(itemState)) {
      rollupFailed.push(name);
      failedChecks.push(name);
    } else if ((status && status !== "COMPLETED") || PENDING_STATES.has(itemState)) {
      rollupPending.push(name);
      pendingChecks.push(name);
    }
  }

  if (rollupFailed.length) blockedReasons.push(`checks_failed:${rollupFailed.length}`);
  if (rollupPending.length) blockedReasons.push(`checks_pending:${rollupPending.length}`);

  const checksGreen = failedChecks.length === 0 && pendingChecks.length === 0 && !FAILING_STATES.has(headRollup) && !PENDING_STATES.has(headRollup);
  const ready = blockedReasons.length === 0 && checksGreen;
  const safeToAutoTrust = !isFork && !data.isDraft && (!state || state === "OPEN");

  return {
    ready,
    safeToAutoTrust,
    isFork,
    checksGreen,
    blockedReasons,
    failedChecks,
    pendingChecks,
  };
}
