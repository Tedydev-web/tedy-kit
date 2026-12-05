import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { archive, draftFiles, stub } from "./pending.mjs";
import { resolveMap } from "./project-map.mjs";
import { CLAUDE_SETTINGS } from "./publish-approval-settings.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const CHANGELOG_URL = "https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md";
const AGY_CHANGELOG_URL = "https://antigravity.google/docs/changelog.md";
const FAILURE_QUIET_DAYS = 7;
const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const newer = (a, b) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

export function compatRows(text) {
  const stamp = text.match(/^version:\s*(\d+\.\d+\.\d+)\s*$/m)?.[1];
  if (!stamp) throw new Error("compat.md has no version: <x.y.z> stamp line");
  const rows = text.split("\n").filter((line) => line.trim().startsWith("|")).slice(2).map(cells)
    .map(([id, assumption, proof, runs, terms = ""]) => ({ id, assumption, proof, runs, terms: terms.split(",").map((term) => term.trim()).filter(Boolean) }));
  return { stamp, rows };
}

export function changelogEntries(text) {
  const md = text
    .split(/^#{2,3}\s+/m)
    .slice(1)
    .map((block) => {
      const [head, ...rest] = block.split("\n");
      return {
        version: head.trim().replace(/^v/, ""),
        lines: rest.filter((line) => /^(?:- |· )/.test(line.trim())).map((line) => line.trim().slice(2).trim()),
      };
    })
    .filter((entry) => /^\d+\.\d+\.\d+$/.test(entry.version));
  if (md.length) return md;
  return text
    .split(/^(?=\d+\.\d+\.\d+:\s*$)/m)
    .map((block) => {
      const [head = "", ...rest] = block.split("\n");
      return {
        version: head.trim().replace(/:$/, ""),
        lines: rest.filter((line) => /^(?:· |- )/.test(line.trim())).map((line) => line.trim().slice(2).trim()),
      };
    })
    .filter((entry) => /^\d+\.\d+\.\d+$/.test(entry.version));
}

export function agendaTriggers(text) {
  const rows = text.split("\n").filter((line) => line.trim().startsWith("|")).slice(2).map(cells);
  const ids = (trigger) => rows.filter((row) => row[7] === trigger).map((row) => row[0]);
  return { release: ids("release"), model: ids("model") };
}

const due = (label, ids) => (ids.length ? `Agenda rows due on ${label}: ${ids.join(", ")}` : "");
const joined = (...parts) => parts.filter(Boolean).join("\n\n");

const termPattern = (term) => {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${/^\w/.test(term) ? "\\b" : "(?<![\\w-])"}${escaped}${/\w$/.test(term) ? "\\b" : ""}`, /[A-Z]/.test(term) ? "" : "i");
};

export function aliasHash(settingsText) {
  let env = {};
  try { env = JSON.parse(settingsText).env ?? {}; } catch { env = {}; }
  const models = Object.entries(env).filter(([key]) => /MODEL/i.test(key)).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(models)).digest("hex").slice(0, 16);
}

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

export function decide({ installed, compat, changelog, fetchError, last, aliases, today, agenda = { release: [], model: [] }, hostName = "Claude Code", releaseLabel = "a Claude Code release", checkAliases = true }) {
  const stubs = [];
  const next = { ...last };
  let failed = false;
  if (fetchError) {
    failed = true;
    const since = last.failures?.[fetchError];
    if (!since || daysBetween(since, today) > FAILURE_QUIET_DAYS) {
      stubs.push({ title: `compat-check failed: ${fetchError}`, body: "" });
      next.failures = { ...last.failures, [fetchError]: today };
    }
  } else if (compat && installed !== compat.stamp && installed !== last.version) {
    const entries = changelogEntries(changelog).filter((entry) => newer(entry.version, compat.stamp) && !newer(entry.version, installed));
    const hits = compat.rows.map((row) => ({ row, lines: entries.flatMap((entry) => entry.lines.filter((line) => row.terms.some((term) => termPattern(term).test(line))).map((line) => `${entry.version}: ${line}`)) })).filter((hit) => hit.lines.length);
    const move = `compat: ${hostName} ${compat.stamp}→${installed}`;
    const releaseRows = due(releaseLabel, agenda.release);
    stubs.push(hits.length
      ? { title: `${move}, re-check rows: ${hits.map((hit) => hit.row.id).join(", ")}`, body: joined(...hits.map((hit) => `${hit.row.id} ${hit.row.assumption}:\n${hit.lines.slice(0, 3).map((line) => `- ${line}`).join("\n")}`), releaseRows) }
      : { title: `${move}, no matched rows; bump the stamp after a glance`, body: releaseRows });
    next.version = installed;
  }
  if (checkAliases) {
    if (last.aliases !== undefined && last.aliases !== aliases) stubs.push({ title: "compat: the model aliases in settings env changed; rebaseline the dev eval and ablate model-gap rules", body: due("a model change", agenda.model) });
    next.aliases = aliases;
  }
  return { stubs, last: next, failed };
}

const installedVersion = () => execFileSync("claude", ["--version"], { encoding: "utf8" }).trim().split(/\s+/)[0];
const installedAgyVersion = () => {
  const out = execFileSync("agy", ["--version"], { encoding: "utf8" });
  const match = out.match(/(\d+\.\d+\.\d+)/);
  if (!match) throw new Error(`could not parse agy version from "${out.trim()}"`);
  return match[1];
};

async function fetchChangelog() {
  const response = await fetch(CHANGELOG_URL, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

async function fetchAgyChangelog() {
  try {
    const local = execFileSync("agy", ["changelog"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (changelogEntries(local).length) return local;
  } catch {}
  const response = await fetch(AGY_CHANGELOG_URL, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

function handled(repo, version, d, { compatRel, hostName }) {
  const file = join(repo, compatRel);
  const text = readFileSync(file, "utf8");
  const { stamp } = compatRows(text);
  const installed = d.installed();
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !newer(version, stamp) || newer(version, installed)) {
    console.error(`--handled needs an x.y.z above the stamp ${stamp} and not above the installed ${installed}`);
    return 2;
  }
  const resolved = resolveMap(repo);
  if (!resolved) throw new Error(`no project map covers ${repo}, so its stubs cannot be found; run /tedy:setup`);
  writeFileSync(file, text.replace(/^version:\s*\d+\.\d+\.\d+\s*$/m, `version: ${version}`));
  console.log(`${compatRel.split("/").pop()} stamp: ${stamp}→${version}`);
  const movePattern = new RegExp(`^compat: ${hostName} \\d+\\.\\d+\\.\\d+→(\\d+\\.\\d+\\.\\d+)`);
  for (const draft of draftFiles([resolved.map.paths[0]])) {
    const target = readFileSync(draft, "utf8").match(movePattern)?.[1];
    if (target && !newer(target, version)) console.log(archive(draft, resolved.map));
  }
  return 0;
}

async function inspectSingleHost(repo, isAgy, { noNetwork = false, deps = {} } = {}) {
  const hostName = isAgy ? "Antigravity" : "Claude Code";
  const compatRel = isAgy ? "docs/prior-art/private/agy-compat.md" : "docs/prior-art/private/compat.md";
  const compatFile = join(repo, compatRel);
  const d = {
    installed: isAgy ? installedAgyVersion : installedVersion,
    fetchChangelog: isAgy ? fetchAgyChangelog : fetchChangelog,
    ...deps,
  };
  let installed = null;
  let error = null;
  try {
    installed = d.installed();
  } catch (err) {
    error = err.message.split("\n")[0];
  }
  if (!existsSync(compatFile)) {
    return { host: hostName, installed, stamp: null, inSync: true, matchedRows: [], note: "private compat overlay absent" };
  }
  const compat = compatRows(readFileSync(compatFile, "utf8"));
  if (error || !installed) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, matchedRows: [], error: error || "binary unavailable" };
  }
  if (installed === compat.stamp || noNetwork) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: installed === compat.stamp, matchedRows: [] };
  }
  try {
    const changelog = await d.fetchChangelog();
    const res = decide({ installed, compat, changelog, fetchError: null, last: {}, today: new Date().toISOString().slice(0, 10), hostName, checkAliases: false });
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, stubs: res.stubs };
  } catch (err) {
    return { host: hostName, installed, stamp: compat.stamp, inSync: false, error: err.message.split("\n")[0] };
  }
}

export async function check(argv = process.argv.slice(2), deps = {}) {
  const usage = "usage: compat-check.mjs --repo <tedy-kit checkout> [--agy | --all] [--check] [--no-network] [--json] [--handled <x.y.z>]";
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(usage);
    return 0;
  }
  let repo = null;
  let isAgy = false;
  let runAll = false;
  let readOnly = false;
  let noNetwork = false;
  let json = false;
  let handledVer = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--repo" && argv[i + 1] && !argv[i + 1].startsWith("-")) repo = argv[++i];
    else if (arg === "--handled") {
      handledVer = argv[++i] ?? "";
    } else if (arg === "--agy") isAgy = true;
    else if (arg === "--all") runAll = true;
    else if (arg === "--check") readOnly = true;
    else if (arg === "--no-network") noNetwork = true;
    else if (arg === "--json") json = true;
    else {
      console.error(usage);
      return 2;
    }
  }
  if (!repo || (runAll && (handledVer !== null || isAgy))) {
    console.error(usage);
    return 2;
  }
  if (readOnly || runAll) {
    const targets = runAll ? [false, true] : [isAgy];
    const hosts = [];
    for (const flag of targets) {
      hosts.push(await inspectSingleHost(repo, flag, { noNetwork, deps }));
    }
    if (json) console.log(JSON.stringify({ ok: hosts.every((h) => !h.error), hosts }, null, 2));
    else for (const h of hosts) console.log(`${h.host}: installed=${h.installed ?? "n/a"}, stamp=${h.stamp ?? "n/a"}, inSync=${h.inSync}`);
    return hosts.every((h) => !h.error) ? 0 : 1;
  }
  const hostName = isAgy ? "Antigravity" : "Claude Code";
  const releaseLabel = isAgy ? "an Antigravity release" : "a Claude Code release";
  const compatRel = isAgy ? "docs/prior-art/private/agy-compat.md" : "docs/prior-art/private/compat.md";
  const d = {
    installed: isAgy ? installedAgyVersion : installedVersion,
    fetchChangelog: isAgy ? fetchAgyChangelog : fetchChangelog,
    settingsText: () => (existsSync(CLAUDE_SETTINGS) ? readFileSync(CLAUDE_SETTINGS, "utf8") : "{}"),
    stateFile: join(STATE_DIR, isAgy ? "compat-agy-last-notified.json" : "compat-last-notified.json"),
    today: () => new Date().toISOString().slice(0, 10),
    ...deps,
  };
  if (handledVer !== null) return handled(repo, handledVer, d, { compatRel, hostName });
  const agendaFile = join(repo, "docs/prior-art/private/agenda.md");
  const agenda = agendaTriggers(existsSync(agendaFile) ? readFileSync(agendaFile, "utf8") : "");
  const last = existsSync(d.stateFile) ? JSON.parse(readFileSync(d.stateFile, "utf8")) : {};
  let compat = null;
  let installed = null;
  let changelog = null;
  let fetchError = null;
  try {
    compat = compatRows(readFileSync(join(repo, compatRel), "utf8"));
    installed = d.installed();
    if (installed !== compat.stamp && installed !== last.version) changelog = await d.fetchChangelog();
  } catch (error) {
    fetchError = error.message.split("\n")[0];
  }
  const result = decide({
    installed,
    compat,
    changelog,
    fetchError,
    last,
    aliases: isAgy ? undefined : aliasHash(d.settingsText()),
    today: d.today(),
    agenda,
    hostName,
    releaseLabel,
    checkAliases: !isAgy,
  });
  const resolved = resolveMap(repo);
  if (result.stubs.length && !resolved) throw new Error(`no project map covers ${repo}, so the stub has nowhere to go; run /tedy:setup`);
  for (const item of result.stubs) {
    const file = stub(resolved.map, item.title);
    if (item.body) appendFileSync(file, `\n${item.body}\n`);
    console.log(file);
  }
  mkdirSync(dirname(d.stateFile), { recursive: true });
  writeFileSync(d.stateFile, `${JSON.stringify(result.last)}\n`);
  if (fetchError) console.error(`compat-check: ${fetchError}`);
  return result.failed ? 1 : 0;
}

export async function run() {
  process.exitCode = await check();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
