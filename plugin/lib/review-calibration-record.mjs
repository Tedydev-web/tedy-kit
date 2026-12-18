import { atomicWriteSync } from "./hook-io.mjs";
import { parseCalibration, sourceTerm } from "./review-calibration.mjs";
import { TRUST_STATES, normalizeTrustRecord } from "./trust-state.mjs";

const SECTION = "## Settled decisions";
const oneLine = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const parts = (value) => value.split(/;\s+/).map((part) => part.trim()).filter(Boolean);

function field(options, name, required = true) {
  const value = oneLine(options[name]);
  if (required && !value) throw new Error(`--${name} is required`);
  if (value.includes("`")) throw new Error(`--${name} cannot hold a backtick; the record adds them to trigger terms itself`);
  return value;
}

function triggerTerm(part) {
  if (/^\/.+\/[a-z]*$/.test(part)) return part;
  return `\`${sourceTerm(part) ?? part}\``;
}

function pinEntry(part) {
  const [, raw, hash] = part.match(/^(.+?)\s+([0-9a-f]{12})$/) ?? [];
  if (!raw) throw new Error(`--pin takes "<term> <12-hex pin>" entries separated by "; ", as match --source prints them, not ${JSON.stringify(part)}`);
  return `\`${sourceTerm(raw) ?? raw}\` ${hash}`;
}

const triggerKey = (item) => [...item.trigger.paths.map((path) => `\`${path}\``), ...item.trigger.patterns.map((pattern) => `/${pattern.source}/${pattern.flags}`), ...item.sources.map((term) => `\`${term}\``)].sort().join("; ");

function insert(text, block) {
  const lines = (text.trim() ? text : "# Calibration\n").replace(/\n+$/, "").split("\n");
  const heading = lines.indexOf(SECTION);
  if (heading === -1) return `${lines.join("\n")}\n\n${SECTION}\n\n${block.join("\n")}\n`;
  const next = lines.findIndex((line, index) => index > heading && /^#{1,2} /.test(line));
  const end = next === -1 ? lines.length : next;
  const before = lines.slice(0, end);
  while (before.at(-1) === "") before.pop();
  const after = lines.slice(end);
  return `${[...before, "", ...block, ...(after.length ? ["", ...after] : [])].join("\n")}\n`;
}

export function recordItem(text, options) {
  if (options.kind === "lesson") throw new Error("a lesson needs two real occurrences, a trigger and the user's yes; after that yes, edit the file by hand");
  if (!["decision", "dismissal"].includes(options.kind)) throw new Error("--kind takes decision or dismissal");
  const title = field(options, "title");
  const trigger = parts(field(options, "trigger")).map(triggerTerm);
  const answer = field(options, "decision");
  const source = field(options, "source");
  const pins = parts(field(options, "pin", false)).map(pinEntry);
  const revisit = field(options, "revisit", false);
  const rawTrust = field(options, "trust", false);
  const reviewedBy = oneLine(options["reviewed-by"] ?? options.reviewedBy);
  const reviewedOn = oneLine(options["reviewed-on"] ?? options.reviewedOn);
  const reviewEvidence = oneLine(options["review-evidence"] ?? options.reviewEvidence);
  const reviewedDiffHash = oneLine(options["reviewed-diff-hash"] ?? options.reviewedDiffHash);
  const dependsOn = oneLine(options["depends-on"] ?? options.dependsOn);
  const hasTrustInput = Boolean(rawTrust || reviewedBy || reviewedOn || reviewEvidence || reviewedDiffHash || dependsOn);
  const trustLines = [];
  if (hasTrustInput) {
    const stateValue = rawTrust ? rawTrust.toLowerCase() : "unreviewed";
    if (!TRUST_STATES.includes(stateValue)) {
      throw new Error(`--trust must be one of ${TRUST_STATES.join(", ")}, not ${JSON.stringify(rawTrust)}`);
    }
    const norm = normalizeTrustRecord({
      state: stateValue,
      reviewed_by: reviewedBy,
      reviewed_on: reviewedOn,
      review_evidence: reviewEvidence,
      reviewed_diff_hash: reviewedDiffHash,
      depends_on: dependsOn,
    });
    if (stateValue === "reviewed" && norm.demoted) {
      if (norm.downgradeReason === "agent-cannot-self-certify-reviewed") {
        throw new Error(`--trust reviewed cannot be certified by agent/bot ${JSON.stringify(reviewedBy)}; use agent-reviewed or a human reviewer`);
      }
      const details = [
        ...norm.missingFields.map((f) => `missing ${f}`),
        ...norm.invalidFields.map((f) => `invalid ${f}`),
      ].join(", ");
      throw new Error(`--trust reviewed requires valid human review fields (${details})`);
    }
    trustLines.push(`- Trust: ${norm.effectiveState}`);
    if (norm.reviewed_by) trustLines.push(`- Reviewed-by: ${norm.reviewed_by}`);
    if (norm.reviewed_on) trustLines.push(`- Reviewed-on: ${norm.reviewed_on}`);
    if (norm.review_evidence) trustLines.push(`- Review-evidence: ${norm.review_evidence}`);
    if (norm.reviewed_diff_hash) trustLines.push(`- Reviewed-diff-hash: ${norm.reviewed_diff_hash}`);
    if (norm.depends_on.length) trustLines.push(`- Depends-on: ${norm.depends_on.join("; ")}`);
  }
  const block = [
    `### ${title}`,
    `- Kind: ${options.kind}`,
    `- Trigger: ${trigger.join("; ")}`,
    `- Decision: ${/^".*"$/.test(answer) ? answer : `"${answer}"`}`,
    `- Source: ${/\d{4}-\d{2}-\d{2}/.test(source) ? source : `${source}, ${options.today}`}`,
    ...(pins.length ? [`- Pin: ${pins.join("; ")}`] : []),
    ...(revisit ? [`- Revisit: ${revisit}`] : []),
    ...trustLines,
  ];
  const [item] = parseCalibration(`${block.join("\n")}\n`).items;
  const duplicate = parseCalibration(text).items.find((existing) => triggerKey(existing) === triggerKey(item));
  if (duplicate) throw new Error(`### ${duplicate.title} already has the trigger ${triggerKey(item)}; show it to the user and change that item only on their yes`);
  const updated = insert(text, block);
  parseCalibration(updated);
  return { text: updated, title };
}

export function writeAtomically(file, text) {
  atomicWriteSync(file, text, { mode: 0o644 });
}
