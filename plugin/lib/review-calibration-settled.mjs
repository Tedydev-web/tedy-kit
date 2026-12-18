import { formatPriorRulingApplied, parseCalibration, sourceTerm } from "./review-calibration.mjs";

const nested = (a, b) => a === b || (a.startsWith("prd:") && b.startsWith("prd:") && (a.startsWith(`${b} `) || b.startsWith(`${a} `)));

export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

export const sourceQueries = (value) => value.split(/;\s+/).map((part) => part.trim()).filter(Boolean).map((part) => {
  const term = sourceTerm(part);
  if (!term) throw new Error(`--source takes prd:<use case id> [locator] or figma:<node id> terms separated by "; ", not ${JSON.stringify(part)}`);
  return term;
});

export function sourceHits(text, queries) {
  const terms = queries.map((query) => sourceTerm(query) ?? query);
  return parseCalibration(text).items.filter((item) => item.sources.some((source) => terms.some((term) => nested(source, term))));
}

export function pinVerdict(item, readings) {
  const notes = [];
  let status = "live";
  if (item.hasExplicitTrust && !item.trust?.effectiveSettled) {
    const demote = item.trust?.demoted ? ` (demoted from ${item.trust.demotedFrom}: ${item.trust.downgradeReason})` : "";
    const deps = item.trust?.trustingOn?.length ? ` (trusting unsettled: ${item.trust.trustingOn.join(", ")})` : "";
    notes.push(`trust state is ${item.trust?.effectiveState ?? "unknown"}${demote}${deps}`);
    status = "unsettled";
  }
  for (const [term, pin] of Object.entries(item.pins)) {
    const now = readings[term];
    if (!now || now.error) {
      notes.push(`\`${term}\` could not be read (${now?.error ?? "not read"})`);
      if (status === "live") status = "unverified";
    } else if (now.pin !== pin) {
      notes.push(`\`${term}\` was ${pin}, now ${now.pin ?? `gone (${now.reason})`}`);
      status = "reopen";
    }
  }
  return { status, notes };
}

const ADVICE = {
  live: "apply it and cite it, do not ask again",
  reopen: "show the old decision beside the new source text and let the user choose",
  unverified: "ask the user",
  unsettled: "do not apply silently; requires human review fields or explicit user confirmation",
};

export function verdictLine(item, { status, notes }) {
  const head = `${status}: ### ${item.title} (${item.kind}${item.sourceDate ? `, settled ${item.sourceDate}` : ""})${item.decision ? `: ${item.decision}` : ""}`;
  return [head, ...notes, ADVICE[status]].join("; ");
}

const readPinsOf = async (terms, map) => (await import("./review-calibration-sources.mjs")).readPins(terms, map);

export async function matchBySource(text, label, queries, map) {
  const { lines } = parseCalibration(text);
  const fired = sourceHits(text, queries);
  const readings = await readPinsOf([...queries, ...fired.flatMap((item) => Object.keys(item.pins))], map);
  const { describeReading } = await import("./review-calibration-sources.mjs");
  return [
    `calibration: ${label}: ${plural(fired.length, "item fires", "items fire")} for ${queries.join("; ")}`,
    ...queries.map((term) => describeReading(term, readings[term])),
    ...fired.map((item) => {
      const verdict = pinVerdict(item, readings);
      const appliedLine = verdict.status === "live" && item.kind !== "lesson" ? `\n${formatPriorRulingApplied(item)}` : "";
      return `\n${verdictLine(item, verdict)}${appliedLine}\n${lines.slice(item.start, item.end).join("\n")}`;
    }),
  ];
}

export async function settledStale(text, listed, map) {
  const entries = listed.filter((item) => item.reason === "revisit").map((item) => ({ title: item.title, line: `revisit: ### ${item.title} (${item.kind}, revisit ${item.revisit} passed); show it to the user with its source as it reads now` }));
  const pinned = parseCalibration(text).items.filter((item) => item.kind !== "lesson" && item.sources.length);
  if (pinned.length) {
    const readings = await readPinsOf(pinned.flatMap((item) => Object.keys(item.pins)), map);
    for (const item of pinned) {
      const verdict = pinVerdict(item, readings);
      if (verdict.status !== "live") entries.push({ title: item.title, line: verdictLine(item, verdict) });
    }
  }
  const count = new Set(entries.map((entry) => entry.title)).size;
  return [...entries.map((entry) => entry.line), ...(count ? [`${plural(count, "settled item", "settled items")} to show the user (revisit date passed or source changed); the user decides each one, and nothing is deleted without their yes`] : [])];
}
