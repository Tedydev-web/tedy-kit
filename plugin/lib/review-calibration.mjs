import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, matchesGlob } from "node:path";
import { pathToFileURL } from "node:url";
import { parseFlags } from "./cli-flags.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { resolveMap } from "./project-map.mjs";

export const STALE_DAYS = 90;
const FIELD = /^- (Trigger|Check|Source|Last matched): ?(.*)$/;
const TERM = /`([^`]+)`|\/((?:\\.|[^\\/\n])+)\/([a-z]*)/g;
const DATE = /\d{4}-\d{2}-\d{2}/;
const DAY = 86_400_000;

function parseTrigger(title, value) {
  const trigger = { paths: [], patterns: [] };
  for (const [, glob, pattern, flags] of value.matchAll(TERM)) {
    if (glob) trigger.paths.push(glob);
    else {
      try {
        trigger.patterns.push(new RegExp(pattern, flags));
      } catch {
        throw new Error(`### ${title}: /${pattern}/ is not a valid pattern`);
      }
    }
  }
  if (!trigger.paths.length && !trigger.patterns.length) throw new Error(`### ${title}: Trigger needs a \`path glob\` or an /added-line pattern/`);
  return trigger;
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
  const triggered = items.filter((entry) => entry.fields.Trigger).map((entry) => ({
    ...entry,
    trigger: parseTrigger(entry.title, entry.fields.Trigger.value),
    lastMatched: entry.fields["Last matched"]?.value.match(DATE)?.[0] ?? null,
    sourceDate: entry.fields.Source?.value.match(DATE)?.[0] ?? null,
  }));
  return { lines, items: triggered };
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
    const since = [item.lastMatched, item.sourceDate].filter(Boolean).sort().at(-1) ?? null;
    const age = since ? Math.round((Date.parse(today) - Date.parse(since)) / DAY) : null;
    return age === null || age > days ? [{ title: item.title, since, days: age }] : [];
  });
}

function calibrationFile(flags) {
  if (typeof flags.file === "string") return { file: flags.file };
  const resolved = resolveMap(process.cwd());
  if (!resolved) return { none: `no project map covers ${process.cwd()}` };
  const file = join(dirname(resolved.file), basename(resolved.file).replace(/\.(?:json|md)$/, ""), "review-calibration.md");
  return existsSync(file) ? { file } : { none: `no ${file}` };
}

function changesFrom(flags) {
  if (typeof flags.diff === "string") return diffChanges(readFileSync(flags.diff, "utf8"));
  if (typeof flags.base === "string" && typeof flags.head === "string") return diffChanges(execFileSync("git", ["diff", "--no-color", "--no-ext-diff", `${flags.base}...${flags.head}`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }));
  throw new Error("name the change with --diff <file> or --base <ref> --head <ref>");
}

const todayOf = (flags) => (typeof flags.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(flags.today) ? flags.today : new Date().toISOString().slice(0, 10));

const USAGE = "usage: review-calibration.mjs match|stamp (--diff <file> | --base <ref> --head <ref>) [--file <calibration.md>] | stale [--days <n>] [--file <calibration.md>]";

function main(input) {
  const [command, ...args] = input;
  const { flags } = parseFlags(args);
  if (!["match", "stamp", "stale"].includes(command)) {
    console.error(USAGE);
    return 2;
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
  const stale = staleItems(text, todayOf(flags), days);
  for (const item of stale) console.log(`stale: ### ${item.title} (${item.since ? `last matched or sourced ${item.since}, ${item.days} days ago` : "no date"})`);
  console.log(stale.length ? `${stale.length} items have not matched for more than ${days} days; propose each removal to the user; nothing is deleted` : `no item older than ${days} days`);
  return 0;
}

export function run() {
  try {
    exitAfterOutput(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`review-calibration: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
