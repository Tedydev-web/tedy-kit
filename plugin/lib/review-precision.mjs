import { verifyFindingQuotes } from "./domain-context.mjs";

const LENS_PRIORITY = { bugs: 0, spec: 1, infra: 2, standards: 3 };
const STYLE_OR_SPECULATION_RE =
  /\b(?:consider\s+renaming|for\s+readability|minor\s+style|could\s+be\s+cleaner|personal\s+preference|might\s+theoretically|stylistic\s+nit)\b/i;

export function verifyReviewerFindings(repoDir, findings = [], { ref = "" } = {}) {
  const checked = verifyFindingQuotes(repoDir, findings, { ref });
  const kept = [];
  const demoted = [];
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
    const reachability = `${item.trigger ?? ""} ${item.precondition ?? ""}`.trim();
    if (STYLE_OR_SPECULATION_RE.test(summaryText) || (item.severity === "BLOCKER" && !reachability)) {
      demoted.push({
        ...item,
        demotedReason: STYLE_OR_SPECULATION_RE.test(summaryText) ? "style-or-speculation" : "missing-trigger-precondition",
      });
      continue;
    }
    const lineNum = Number(item.line) || 0;
    const dupOf = kept.find(
      (k) => k.path === item.path && Math.abs((Number(k.line) || 0) - lineNum) <= 1,
    );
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
    retracted,
    auditLines: retracted.map((r) => r.auditLine),
  };
}
