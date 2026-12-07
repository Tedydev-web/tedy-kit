import { verifyFindingQuotes } from "./domain-context.mjs";

const LENS_PRIORITY = { bugs: 0, spec: 1, infra: 2, standards: 3 };
const STYLE_OR_SPECULATION_RE =
  /\b(?:consider\s+renaming|for\s+readability|minor\s+style|could\s+be\s+cleaner|personal\s+preference|might\s+theoretically|stylistic\s+nit)\b/i;
const EXTERNAL_SOURCE_RE = /(?:\bPRD\b|\bEPIC\s+\d+|\bUC_[A-Z0-9_]+\b|\bFigma\b|node-id=)/i;
const STOP_TOKENS = new Set([
  "the", "and", "for", "with", "from", "into", "that", "this", "when", "where", "which",
  "line", "file", "code", "function", "const", "let", "var", "return", "returns", "instead",
  "missing", "should", "would", "could", "have", "has", "does", "not", "only", "same",
]);

export function stripQuotedSpans(text) {
  return String(text ?? "").replace(/`[^`]*`|"[^"]*"|'[^']*'/g, " ");
}

function extractEvidenceQuote(evidenceRaw, findingPath) {
  const raw = String(evidenceRaw ?? "").trim();
  if (!raw) return { quote: "", evidenceSource: "none" };
  const clauses = raw.split(/\s+\|\s+/);
  const baseName = String(findingPath ?? "").split("/").pop() || "";
  for (const clause of clauses) {
    if (EXTERNAL_SOURCE_RE.test(clause) && (!baseName || !clause.includes(baseName))) continue;
    const trimmed = clause.trim();
    const afterLoc = /^(?:`?[^\s:`]+:\d+(?:-\d+)?(?:@[^\s`]+)?`?\s+)(.+)$/.exec(trimmed);
    const body = afterLoc?.[1]?.trim() ?? trimmed;
    const tick = /`([^`]+)`/.exec(body);
    if (tick?.[1]?.trim()) return { quote: tick[1].trim(), evidenceSource: "repo" };
    const dbl = /"([^"]+)"/.exec(body);
    if (dbl?.[1]?.trim()) return { quote: dbl[1].trim(), evidenceSource: "repo" };
    if (afterLoc && body) return { quote: body, evidenceSource: "repo" };
  }
  if (EXTERNAL_SOURCE_RE.test(raw)) {
    return { quote: "", evidenceSource: "external" };
  }
  const anyTick = /`([^`]+)`/.exec(raw);
  if (anyTick?.[1]?.trim()) return { quote: anyTick[1].trim(), evidenceSource: "repo" };
  const anyDbl = /"([^"]+)"/.exec(raw);
  if (anyDbl?.[1]?.trim()) return { quote: anyDbl[1].trim(), evidenceSource: "repo" };
  return { quote: "", evidenceSource: "none" };
}

export function parseReviewerDeclined(markdown) {
  const full = String(markdown ?? "").replace(/\r\n/g, "\n");
  const m = /^#{0,3}\s*Declined\s+to\s+judge\s*:\s*([\s\S]*?)(?=^#{0,3}\s*(?:Read|Status|Pre-existing)\s*:|\n\n|$)/im.exec(full);
  if (!m) return [];
  const raw = m[1].trim();
  if (!raw || /^none\.?$/i.test(raw)) return [];
  return raw
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
    .filter((line) => line && !/^none\.?$/i.test(line));
}

export function parseReviewerMarkdown(markdown, { lens = "bugs" } = {}) {
  const full = String(markdown ?? "").replace(/\r\n/g, "\n");
  const stopIdx = full.search(/^#{0,3}\s*(?:Pre-existing|Declined\s+to\s+judge)\s*:/im);
  const activeText = stopIdx === -1 ? full : full.slice(0, stopIdx);
  const headerRe = /^###\s+(\d+)\.\s*(?:\[(bugs|spec|infra|standards)\]\s*)?(CONFIRMED|PLAUSIBLE)\s*[·|-]\s*`?([^`:\s]+):(\d+)(?:-\d+)?`?\s*$/gm;
  const matches = [...activeText.matchAll(headerRe)];
  const findings = [];
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    const blockStart = m.index + m[0].length;
    const blockEnd = i + 1 < matches.length ? matches[i + 1].index : activeText.length;
    const body = activeText.slice(blockStart, blockEnd);
    const readField = (label) => {
      const re = new RegExp(`^${label}:\\s*(.+)$`, "im");
      return re.exec(body)?.[1]?.trim() ?? "";
    };
    const itemLens = m[2] || lens;
    const severity = m[3];
    const path = m[4];
    const line = Number(m[5]);
    const state = readField("State");
    const precondition = readField("Precondition");
    const evidence = readField("Evidence");
    const uncheckedLink = readField("Unchecked link");
    const { quote, evidenceSource } = extractEvidenceQuote(evidence, path);
    findings.push({
      id: `${itemLens}#${m[1]}`,
      severity,
      lens: itemLens,
      path,
      line,
      state,
      precondition,
      evidence,
      ...(uncheckedLink ? { uncheckedLink } : {}),
      quote,
      evidenceSource,
    });
  }
  return findings;
}

function mechanismTokens(item) {
  const raw = `${item?.harm ?? ""} ${item?.state ?? ""} ${item?.message ?? ""} ${item?.quote ?? ""}`.toLowerCase();
  const words = raw.match(/[a-z0-9_]{3,}/g) ?? [];
  return new Set(words.filter((w) => !STOP_TOKENS.has(w)));
}

function jaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const tok of setA) if (setB.has(tok)) inter += 1;
  return inter / (setA.size + setB.size - inter);
}

const normQuote = (q) => String(q ?? "").replace(/\s+/g, " ").trim();

export function verifyReviewerFindings(repoDir, findingsInput = [], { ref = "", baseRef = "", lens = "bugs" } = {}) {
  const isMd = typeof findingsInput === "string";
  const rawFindings = isMd ? parseReviewerMarkdown(findingsInput, { lens }) : findingsInput;
  const declinedToJudge = isMd ? parseReviewerDeclined(findingsInput) : [];
  const checked = verifyFindingQuotes(repoDir, rawFindings, { ref, baseRef });
  const kept = [];
  const demoted = [];
  const needsEvidence = [];
  const retracted = [];

  const ordered = [...checked].sort(
    (a, b) => (LENS_PRIORITY[a?.lens] ?? 9) - (LENS_PRIORITY[b?.lens] ?? 9),
  );

  for (const item of ordered) {
    const label = item?.id || `${item?.path ?? "unknown"}:${item?.line ?? 0}`;
    if (!item.quoteVerified) {
      retracted.push({
        ...item,
        retractReason: "quote-or-line-unverified",
        auditLine: `Retracted: ${label} (${item.path}:${item.line}) — cited quote or line did not match repository source`,
      });
      continue;
    }
    const summaryText = `${item.harm ?? ""} ${item.state ?? ""} ${item.message ?? ""}`.trim();
    const unquotedSummary = stripQuotedSpans(summaryText);
    const reachability = `${item.trigger ?? ""} ${item.precondition ?? ""}`.trim();
    const highConfidence = item.severity === "BLOCKER" || item.severity === "CONFIRMED";
    if (STYLE_OR_SPECULATION_RE.test(unquotedSummary) || (highConfidence && !reachability)) {
      demoted.push({
        ...item,
        demotedReason: STYLE_OR_SPECULATION_RE.test(unquotedSummary) ? "style-or-speculation" : "missing-trigger-precondition",
      });
      continue;
    }
    if (item.quoteVerified === "external") {
      needsEvidence.push(item);
      continue;
    }
    const lineNum = Number(item.line) || 0;
    const itemTokens = mechanismTokens(item);
    const itemQuote = normQuote(item.quote);
    const dupOf = kept.find((k) => {
      if (k.path !== item.path) return false;
      const kLine = Number(k.line) || 0;
      const dist = Math.abs(kLine - lineNum);
      if (dist > 5) return false;
      if (kLine === lineNum && k.lens !== item.lens && itemQuote && itemQuote === normQuote(k.quote)) return true;
      return jaccardSimilarity(mechanismTokens(k), itemTokens) >= 0.35;
    });
    if (dupOf) {
      const winner = dupOf?.id || `${dupOf?.path ?? "unknown"}:${dupOf?.line ?? 0}`;
      retracted.push({
        ...item,
        retractReason: "duplicate-root-cause",
        mergedInto: winner,
        auditLine: `Retracted: ${label} (${item.path}:${item.line}) — duplicate root cause already covered by ${winner}`,
      });
      continue;
    }
    kept.push(item);
  }

  return {
    kept,
    demoted,
    needsEvidence,
    retracted,
    declinedToJudge,
    auditLines: retracted.map((r) => r.auditLine),
  };
}
