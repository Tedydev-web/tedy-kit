import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";
import { parseFlags } from "./cli-flags.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { resolveMap } from "./project-map.mjs";
import { summarizeTrustGraph } from "./trust-state.mjs";

export const STALE_DAYS = 90;
const FIELD = /^- (Kind|Trigger|Check|Decision|Source|Pin|Revisit|Last matched|Trust|Reviewed-by|Reviewed-on|Review-evidence|Reviewed-diff-hash|Depends-on): ?(.*)$/;
const TERM = /`([^`]+)`|\/((?:\\.|[^\\/\n])+)\/([a-z]*)/g;
const DATE = /\d{4}-\d{2}-\d{2}/;
const DAY = 86_400_000;
export const KINDS = ["decision", "dismissal", "lesson"];
const SOURCE_TERM = /^(prd|figma):\s*(\S.*)$/;
const PIN = /^`([^`]+)`\s+([0-9a-f]{12})$/;

export function sourceTerm(raw) {
  const [, kind, locator] = raw.trim().match(SOURCE_TERM) ?? [];
  if (!kind) return null;
  return kind === "figma" ? `figma:${locator.trim().replace(/-/g, ":")}` : `prd:${locator.replace(/\s+/g, " ").trim()}`;
}

function parsePins(title, value, sources) {
  const pins = {};
  for (const part of value.split(/;\s+/).filter((entry) => entry.trim())) {
    const [, raw, hash] = part.trim().match(PIN) ?? [];
    if (!raw) throw new Error(`### ${title}: Pin needs \`<term>\` and a 12-character hash, as in \`prd:UC_AB_01 BR2\` 0123456789ab`);
    const term = sourceTerm(raw);
    if (!term || !sources.includes(term)) throw new Error(`### ${title}: Pin names \`${raw}\`, which is not a Trigger term`);
    pins[term] = hash;
  }
  return pins;
}

function parseTrigger(title, value) {
  const trigger = { paths: [], patterns: [] };
  const sources = [];
  for (const [, glob, pattern, flags] of value.matchAll(TERM)) {
    if (glob && sourceTerm(glob)) sources.push(sourceTerm(glob));
    else if (glob) trigger.paths.push(glob);
    else {
      try {
        trigger.patterns.push(new RegExp(pattern, flags));
      } catch {
        throw new Error(`### ${title}: /${pattern}/ is not a valid pattern`);
      }
    }
  }
  if (!trigger.paths.length && !trigger.patterns.length && !sources.length) throw new Error(`### ${title}: Trigger needs a \`path glob\` or an /added-line pattern/`);
  return { trigger, sources };
}

function settled(entry) {
  const kind = entry.fields.Kind?.value || "lesson";
  if (!KINDS.includes(kind)) throw new Error(`### ${entry.title}: Kind must be decision, dismissal or lesson, not ${JSON.stringify(kind)}`);
  const decision = entry.fields.Decision?.value || null;
  if (kind !== "lesson" && !decision) throw new Error(`### ${entry.title}: a ${kind} needs a Decision: line with the user's answer, quoted`);
  if (kind !== "lesson" && !entry.fields.Trigger) throw new Error(`### ${entry.title}: a ${kind} needs a Trigger: line`);
  const revisit = entry.fields.Revisit?.value || null;
  if (revisit && !/^\d{4}-\d{2}-\d{2}$/.test(revisit)) throw new Error(`### ${entry.title}: Revisit must be a YYYY-MM-DD date, not ${JSON.stringify(revisit)}`);
  return { kind, decision, revisit };
}

function parseItem(entry) {
  const { trigger, sources } = parseTrigger(entry.title, entry.fields.Trigger.value);
  const pins = parsePins(entry.title, entry.fields.Pin?.value ?? "", sources);
  const unpinned = sources.find((term) => !pins[term]);
  if (unpinned) throw new Error(`### ${entry.title}: \`${unpinned}\` has no pin; run review-calibration.mjs match --source "${unpinned}" and copy its pin: line into - Pin:`);
  return { trigger, sources, pins };
}

export function parseCalibration(text) {
  const lines = text.split("\n");
  const items = [];
  let item = null;
  lines.forEach((line, index) => {
    const heading = line.match(/^(#{1,3}) (.*)$/);
    if (heading) {
      item = heading[1] === "###" ? { title: heading[2].trim(), start: index, end: index + 1, fields: {} } : null;
      if (item) items.push(item);
      return;
    }
    if (!item) return;
    const field = line.match(FIELD);
    if (field) {
      item.fields[field[1]] = { value: field[2].trim(), line: index };
      item.end = index + 1;
    } else if (line.trim()) item.end = index + 1;
  });
  const triggeredRaw = items.map((entry) => ({ entry, ...settled(entry) })).filter(({ entry }) => entry.fields.Trigger).map(({ entry, ...rest }) => {
    const hasExplicitTrust =
      entry.fields.Trust !== undefined ||
      entry.fields["Reviewed-by"] !== undefined ||
      entry.fields["Reviewed-on"] !== undefined ||
      entry.fields["Review-evidence"] !== undefined ||
      entry.fields["Reviewed-diff-hash"] !== undefined ||
      entry.fields["Depends-on"] !== undefined;
    return {
      ...entry,
      ...rest,
      ...parseItem(entry),
      lastMatched: entry.fields["Last matched"]?.value.match(DATE)?.[0] ?? null,
      sourceDate: entry.fields.Source?.value.match(DATE)?.[0] ?? null,
      hasExplicitTrust,
      rawTrustInput: {
        id: entry.title,
        state: entry.fields.Trust !== undefined ? entry.fields.Trust.value : "unreviewed",
        reviewed_by: entry.fields["Reviewed-by"]?.value,
        reviewed_on: entry.fields["Reviewed-on"]?.value,
        review_evidence: entry.fields["Review-evidence"]?.value,
        reviewed_diff_hash: entry.fields["Reviewed-diff-hash"]?.value,
        depends_on: entry.fields["Depends-on"]?.value,
      },
    };
  });
  const trustSummary = summarizeTrustGraph(triggeredRaw.map((entry) => entry.rawTrustInput));
  const triggered = triggeredRaw.map(({ rawTrustInput: _raw, ...entry }, index) => ({
    ...entry,
    trust: trustSummary.records[index],
  }));
  return { lines, items: triggered, trustSummary };
}

export function evaluateCalibrationTrust(text) {
  return parseCalibration(text).trustSummary;
}

export function diffChanges(diff) {
  const paths = [];
  const added = [];
  for (const line of diff.split("\n")) {
    const file = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (file) {
      for (const path of new Set([file[2], file[1]])) if (!paths.includes(path)) paths.push(path);
    } else if (line.startsWith("+") && !line.startsWith("+++ ")) added.push(line.slice(1));
  }
  return { paths, added };
}

const hits = (item, { paths, added }) =>
  item.trigger.paths.some((glob) => paths.some((path) => matchesGlob(path, glob))) ||
  item.trigger.patterns.some((pattern) => added.some((line) => pattern.test(line)));

export function formatPriorRulingApplied(item) {
  const date = item?.sourceDate || item?.lastMatched || "undated";
  return `Prior ruling applied: ${item?.title ?? "untitled"} (${date})`;
}

export function matchCalibration(text, changes) {
  const { lines, items } = parseCalibration(text);
  const matched = items.filter((item) => hits(item, changes));
  const dropped = new Set(items.filter((item) => !matched.includes(item)).flatMap((item) => Array.from({ length: item.end - item.start }, (_, offset) => item.start + offset)));
  const kept = lines.filter((_, index) => !dropped.has(index)).join("\n").replace(/\n{3,}/g, "\n\n");
  return { text: kept, matched, triggered: items.length };
}

export function stampCalibration(text, changes, today) {
  const { lines, items } = parseCalibration(text);
  let changed = 0;
  for (const item of [...items].reverse()) {
    if (!hits(item, changes) || item.lastMatched === today) continue;
    changed += 1;
    const existing = item.fields["Last matched"];
    if (existing) lines[existing.line] = `- Last matched: ${today}`;
    else lines.splice(Math.max(...Object.values(item.fields).map((field) => field.line)) + 1, 0, `- Last matched: ${today}`);
  }
  return { text: lines.join("\n"), changed };
}

export function staleItems(text, today, days = STALE_DAYS) {
  return parseCalibration(text).items.flatMap((item) => {
    if (item.kind !== "lesson") return item.revisit && item.revisit < today ? [{ title: item.title, reason: "revisit", revisit: item.revisit, kind: item.kind }] : [];
    const since = [item.lastMatched, item.sourceDate].filter(Boolean).sort().at(-1) ?? null;
    const age = since ? Math.round((Date.parse(today) - Date.parse(since)) / DAY) : null;
    return age === null || age > days ? [{ title: item.title, since, days: age }] : [];
  });
}

function calibrationPath(flags) {
  if (typeof flags.file === "string") return flags.file;
  const resolved = resolveMap(process.cwd());
  return resolved ? join(dirname(resolved.file), basename(resolved.file).replace(/\.(?:json|md)$/, ""), "review-calibration.md") : null;
}

function calibrationFile(flags) {
  const file = calibrationPath(flags);
  if (!file) return { none: `no project map covers ${process.cwd()}` };
  return existsSync(file) ? { file } : { none: `no ${file}` };
}

async function record(flags) {
  const file = calibrationPath(flags);
  if (!file) throw new Error(`record needs a project map or --file; no project map covers ${process.cwd()}`);
  const { recordItem, writeAtomically } = await import("./review-calibration-record.mjs");
  const { text, title } = recordItem(existsSync(file) ? readFileSync(file, "utf8") : "", { ...flags, today: todayOf(flags) });
  writeAtomically(file, text);
  console.log(`recorded: ### ${title} (${flags.kind}) in ${file}; to undo, delete that item`);
  return 0;
}

function changesFrom(flags) {
  if (typeof flags.diff === "string") return diffChanges(readFileSync(flags.diff, "utf8"));
  if (typeof flags.base === "string" && typeof flags.head === "string") return diffChanges(execFileSync("git", ["diff", "--no-color", "--no-ext-diff", "--end-of-options", `${flags.base}...${flags.head}`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  throw new Error("name the change with --diff <file> or --base <ref> --head <ref>");
}

const todayOf = (flags) => (typeof flags.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(flags.today) ? flags.today : new Date().toISOString().slice(0, 10));

const USAGE = 'usage: review-calibration.mjs match|stamp (--diff <file> | --base <ref> --head <ref>) [--file <calibration.md>] | match --source "<prd:… | figma:…>[; …]" [--file <calibration.md>] | record --kind decision|dismissal --title <t> --trigger "<term>[; <term>]" --decision <answer> --source <where, date> [--pin "<term> <pin>[; …]"] [--revisit <YYYY-MM-DD>] [--trust <state>] [--reviewed-by <name>] [--reviewed-on <YYYY-MM-DD>] [--review-evidence <text>] [--reviewed-diff-hash <hex>] [--depends-on "<id>; …"] [--file <calibration.md>] | stale [--days <n>] [--file <calibration.md>] | trust [--strict] [--file <calibration.md>]';

async function main(input) {
  const [command, ...args] = input;
  const { flags, unknownFlags } = parseFlags(args, {
    boolean: ["strict"],
    value: ["diff", "base", "head", "file", "source", "kind", "title", "trigger", "decision", "pin", "revisit", "days", "today", "trust", "reviewed-by", "reviewed-on", "review-evidence", "reviewed-diff-hash", "depends-on"],
  });
  if (unknownFlags.length || !["match", "stamp", "stale", "record", "trust"].includes(command)) {
    console.error(USAGE);
    return 2;
  }
  if (command === "record") return record(flags);
  if (command === "trust") {
    const { file, none } = calibrationFile(flags);
    if (none) {
      console.log(`calibration: none (${none})`);
      return flags.strict ? 1 : 0;
    }
    const summary = evaluateCalibrationTrust(readFileSync(file, "utf8"));
    console.log(`calibration: ${file}: trust ${summary.summaryLine}`);
    for (const rec of summary.records) {
      const demoteNote = rec.demoted ? ` (demoted from ${rec.demotedFrom}: ${rec.downgradeReason})` : "";
      const depNote = rec.trustingOn.length ? ` [trusting: ${rec.trustingOn.join(", ")}]` : "";
      console.log(`- ${rec.id}: ${rec.effectiveState}${demoteNote}${depNote}`);
    }
    return flags.strict && summary.verdict !== "clean" ? 1 : 0;
  }
  if (command === "match" && typeof flags.source === "string") {
    const { matchBySource, sourceQueries } = await import("./review-calibration-settled.mjs");
    const queries = sourceQueries(flags.source);
    const { file, none } = calibrationFile(flags);
    for (const line of await matchBySource(none ? "" : readFileSync(file, "utf8"), none ? `none (${none})` : file, queries, resolveMap(process.cwd())?.map)) console.log(line);
    return 0;
  }
  const changes = command === "stale" ? null : changesFrom(flags);
  const { file, none } = calibrationFile(flags);
  if (none) {
    console.log(`calibration: none (${none})`);
    return 0;
  }
  const text = readFileSync(file, "utf8");
  if (command === "match") {
    const result = matchCalibration(text, changes);
    console.log(`calibration: ${file}: ${result.matched.length} of ${result.triggered} triggered items match this diff; free-form parts always load\n`);
    const directApplied = result.matched.filter((item) => item.kind !== "lesson" && !item.sources.length);
    if (directApplied.length) {
      for (const item of directApplied) {
        if (item.hasExplicitTrust && !item.trust.effectiveSettled) {
          const demote = item.trust.demoted ? `, demoted from ${item.trust.demotedFrom}: ${item.trust.downgradeReason}` : "";
          const deps = item.trust.trustingOn.length ? `, trusting unsettled: ${item.trust.trustingOn.join(", ")}` : "";
          console.log(`unsettled: ### ${item.title} (${item.trust.effectiveState}${demote}${deps}); requires human confirmation before applying`);
        } else {
          console.log(formatPriorRulingApplied(item));
        }
      }
      console.log("");
    }
    const pinned = result.matched.filter((item) => item.sources.length);
    if (pinned.length) console.log(`pinned: ${pinned.length === 1 ? "1 fired item carries" : `${pinned.length} fired items carry`} a PRD or Figma pin; run match --source "${[...new Set(pinned.flatMap((item) => item.sources))].join("; ")}" before applying ${pinned.length === 1 ? "it" : "them"}\n`);
    console.log(result.text);
    return 0;
  }
  if (command === "stamp") {
    const today = todayOf(flags);
    const result = stampCalibration(text, changes, today);
    if (result.changed) writeFileSync(file, result.text);
    console.log(result.changed ? `stamped ${result.changed} items with ${today}` : "nothing to stamp");
    return 0;
  }
  const days = flags.days === undefined ? STALE_DAYS : Number(flags.days);
  if (!Number.isInteger(days) || days < 1) throw new Error("--days takes a whole number of days");
  const listed = staleItems(text, todayOf(flags), days);
  const stale = listed.filter((item) => item.reason !== "revisit");
  for (const item of stale) console.log(`stale: ### ${item.title} (${item.since ? `last matched or sourced ${item.since}, ${item.days} days ago` : "no date"})`);
  console.log(stale.length ? `${stale.length} items have not matched for more than ${days} days; propose each removal to the user; nothing is deleted` : `no item older than ${days} days`);
  const { settledStale } = await import("./review-calibration-settled.mjs");
  for (const line of await settledStale(text, listed, resolveMap(process.cwd())?.map)) console.log(line);
  return 0;
}

export function run() {
  main(process.argv.slice(2)).then(exitAfterOutput, (error) => {
    console.error(`review-calibration: ${error.message}`);
    process.exit(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
