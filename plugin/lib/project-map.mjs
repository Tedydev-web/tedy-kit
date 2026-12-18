import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fetchTab } from "./prd-section.mjs";
import { discover } from "./project-discover.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { registeredTypes, trackerOf } from "./tracker.mjs";
import { degradedRoles, jsonSchema, schemaEntries, validateMap, versionCheck } from "./project-map-schema.mjs";
import { formatChecks, initSchema, loadMaps, migrateMap, PROJECTS_DIR } from "./project-map-files.mjs";
import { redact } from "./secret-redact.mjs";
import { deployDoctor, infraJsonSchema, INFRA_SCHEMA_FILE } from "./deploy-inventory.mjs";
import { STATE_DIR } from "./state-dir.mjs";
import { effectiveChatLanguage, setMapValue } from "./profile-settings.mjs";
import { MARKER, noMapHint, writeMarker } from "./project-marker.mjs";

const SCRIPT_PATH = join(dirname(new URL(import.meta.url).pathname), "..", "scripts", "project-map.mjs");

export { loadMaps, parseMap, PROJECTS_DIR } from "./project-map-files.mjs";

const nfc = (value) => String(value ?? "").normalize("NFC");

export function resolveMap(cwd, dir = PROJECTS_DIR) {
  const maps = loadMaps(dir);
  const normCwd = nfc(cwd);
  let best = null;
  for (const entry of maps) {
    for (const prefix of entry.map.paths ?? []) {
      const base = nfc(prefix.replace(/\/$/, ""));
      const matches = normCwd === base || normCwd.startsWith(`${base}/`);
      if (matches && (!best || base.length > best.length)) best = { ...entry, length: base.length };
    }
  }
  if (best) {
    const { length, ...entry } = best;
    return { ...entry, by: "path" };
  }
  const found = byRepository(cwd, maps);
  return found && { ...found, by: "repository" };
}

export const normalRemote = (url) =>
  url
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();

function repoDirs(map) {
  const base = map.paths?.[0];
  if (typeof base !== "string" || !Array.isArray(map.repos)) return [];
  return map.repos.filter((repo) => typeof repo?.path === "string").map((repo) => resolve(base, repo.path));
}

function byRepository(cwd, maps) {
  const identity = repoIdentity(cwd);
  if (!identity) return null;
  const remote = identity.remote && normalRemote(identity.remote);
  const matches = maps.filter((entry) =>
    repoDirs(entry.map).some((dir) => {
      if (nfc(realPath(dir)) === nfc(identity.root)) return true;
      if (!remote || !existsSync(dir)) return false;
      const theirs = repoIdentity(dir);
      return Boolean(theirs?.remote) && nfc(theirs.root) === nfc(realPath(dir)) && normalRemote(theirs.remote) === remote;
    }),
  );
  return matches.length === 1 ? matches[0] : null;
}

export function missingFields(map) {
  const required = [];
  if (!map.name) required.push("name");
  if (!map.paths?.length) required.push("paths");
  if (!map.repos?.length) required.push("repos");
  (map.repos ?? []).forEach((repo, index) => {
    if (!repo.role) required.push(`repos[${index}].role`);
  });
  if (!map.language?.pr_review) required.push("language.pr_review");
  const optional = [["prd", map.prd === false || map.prd?.doc || map.prd?.files?.length], ["figma.file", map.figma === false || map.figma?.file], ["tracker.type", map.tracker === false || map.tracker?.type]]
    .filter(([, value]) => !value)
    .map(([field]) => field);
  return { required, optional };
}

const markdownUnder = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();

export function prdFiles(map) {
  return (map.prd?.files ?? []).flatMap((entry) => {
    const path = resolve(map.paths[0], entry);
    if (!existsSync(path)) throw new Error(`prd.files entry ${entry} does not exist under ${map.paths[0]}`);
    return statSync(path).isDirectory() ? markdownUnder(path) : [path];
  });
}

export function trackerCheck(map) {
  const type = map.tracker?.type;
  if (!type) return null;
  if (registeredTypes().includes(type)) return { check: "tracker type", status: "ok", detail: type };
  return { check: "tracker type", status: "fail", detail: `${type} has no adapter; supported: ${registeredTypes().join(", ")} (see plugin/shared/tracker-contract.md)` };
}

export function obsoleteCheck(map) {
  const keys = ["sessions", "jobs"].filter((key) => Object.hasOwn(map, key));
  if (!keys.length) return null;
  return { check: "obsolete fields", status: "warn", detail: `${keys.join(", ")} ${keys.length === 1 ? "is" : "are"} ignored: each role skill runs inline in the session the user types into; remove them with /tedy:setup update` };
}

function git(dir, ...args) {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

const realPath = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

export function repoIdentity(dir) {
  let common;
  try {
    common = git(dir, "rev-parse", "--path-format=absolute", "--git-common-dir");
  } catch {
    return null;
  }
  let remote = null;
  try {
    remote = git(dir, "remote", "get-url", "origin");
  } catch {
    remote = null;
  }
  return { root: basename(common) === ".git" ? dirname(common) : common, remote };
}

export function unlistedRepoWarning(cwd, { file, map }) {
  const identity = repoIdentity(cwd);
  const base = map.paths?.[0];
  if (!identity || typeof base !== "string" || !Array.isArray(map.repos)) return null;
  if (map.repos.some((repo) => typeof repo?.path === "string" && nfc(realPath(resolve(base, repo.path))) === nfc(identity.root))) return null;
  const prefix = map.paths.filter((path) => typeof path === "string").map((path) => nfc(realPath(path.replace(/\/$/, "")))).find((path) => nfc(identity.root).startsWith(`${path}/`));
  if (!prefix) return null;
  return `${identity.root} is its own git repository, which ${basename(file)} lists in no repos[] entry; the map matched only through the path ${prefix}; add it to repos with /tedy:setup update, or give it its own map`;
}

export function checkRepos(map) {
  const base = map.paths?.[0] ?? process.cwd();
  return (map.repos ?? []).map((repo) => {
    const dir = isAbsolute(repo.path) ? repo.path : resolve(base, repo.path);
    const check = `repo ${repo.path} (${repo.role ?? "no role"})`;
    if (!existsSync(dir)) return { check, status: "fail", detail: `${dir} does not exist` };
    try {
      git(dir, "rev-parse", "--git-dir");
    } catch {
      return { check, status: "fail", detail: `${dir} is not a git repository` };
    }
    let branch = repo.branch;
    if (!branch) {
      try {
        branch = git(dir, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").replace(/^origin\//, "");
      } catch {
        return { check, status: "warn", detail: "no integration branch in the map and origin/HEAD is unset" };
      }
    }
    try {
      git(dir, "rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}`);
      return { check, status: "ok", detail: `origin/${branch}${repo.readonly ? ", readonly" : ""}` };
    } catch {
      return { check, status: "fail", detail: `origin/${branch} not found; run git -C ${dir} fetch origin` };
    }
  });
}

async function doctor(cwd) {
  let resolved;
  try {
    resolved = resolveMap(cwd);
  } catch (error) {
    console.log(`NOT_READY\nfail map: ${error.message}`);
    return 1;
  }
  if (!resolved) {
    console.log(`NOT_READY\nfail map: no project map in ${PROJECTS_DIR} covers ${cwd}; ${noMapHint(cwd, loadMaps(PROJECTS_DIR), SCRIPT_PATH)}`);
    return 1;
  }
  const { file, map } = resolved;
  const results = [{ check: "map", status: "ok", detail: resolved.by === "repository" ? `${file} (matched by git repository, outside its paths)` : file }];
  const marker = writeMarker(resolved);
  results.push(marker.path ? { check: "marker", status: "ok", detail: marker.path } : { check: "marker", status: "warn", detail: marker.skipped });
  results.push(...formatChecks(resolved));
  if (map && typeof map === "object" && !Array.isArray(map)) results.push(versionCheck(map));
  const sibling = unlistedRepoWarning(cwd, resolved);
  if (sibling) results.push({ check: "map match", status: "warn", detail: sibling });
  const schema = validateMap(map).map((finding) => ({ check: `schema ${finding.path}`, status: finding.status, detail: finding.detail }));
  results.push(...schema);
  if (schema.some((result) => result.status === "fail")) return report(results, []);
  const gaps = missingFields(map);
  results.push({ check: "required fields", status: gaps.required.length ? "fail" : "ok", detail: gaps.required.join(", ") || "complete" });
  if (gaps.optional.length) results.push({ check: "optional fields", status: "warn", detail: `unset: ${gaps.optional.join(", ")}` });
  if (Array.isArray(map.open_questions) && map.open_questions.length) results.push({ check: "open_questions", status: "warn", detail: `${map.open_questions.length} entries that no role reads; move them to the project's docs, then run project-map.mjs set ${map.name} open_questions null` });
  const obsolete = obsoleteCheck(map);
  if (obsolete) results.push(obsolete);
  const deploy = map.deploy ? deployDoctor(resolved, { maps: loadMaps(), profile: dirname(PROJECTS_DIR), state: STATE_DIR }) : { results: [], gaps: [{ role: "devops", ready: "gaps", detail: "no deploy block, so infra-run.mjs has no <map>/<env> to read, preview or run against and devops works from the repositories' files only; add a deploy block to the map and the hosts, accounts and CI servers it names to the profile's infra.json (project-map.mjs explain lists the deploy keys, project-map.mjs schema infra the infra.json ones)" }] };
  results.push(...deploy.results);
  try {
    execFileSync("gh", ["auth", "status"], { stdio: "ignore" });
    results.push({ check: "gh auth", status: "ok", detail: "logged in" });
  } catch {
    results.push({ check: "gh auth", status: "fail", detail: "gh auth status failed; ask the user to run gh auth login" });
  }
  const firstTab = Object.values(map.prd?.tabs ?? {})[0]?.tab;
  if (map.prd?.doc) {
    try {
      await fetchTab(map.prd.doc, firstTab);
      results.push({ check: "PRD export", status: "ok", detail: firstTab ? `${map.prd.doc} ${firstTab}` : map.prd.doc });
    } catch (error) {
      results.push({ check: "PRD export", status: "fail", detail: error.message });
    }
  }
  results.push(...checkRepos(map));
  const tracker = trackerCheck(map);
  if (tracker) results.push(tracker);
  if (map.tracker?.instance) {
    try {
      const response = await fetch(map.tracker.instance, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(10_000) });
      results.push({ check: "tracker", status: response.status < 500 ? "ok" : "fail", detail: `${map.tracker.instance} HTTP ${response.status}` });
    } catch (error) {
      results.push({ check: "tracker", status: "fail", detail: `${map.tracker.instance} unreachable: ${error.message}` });
    }
  }
  if (tracker?.status === "ok") {
    const pack = trackerOf(map);
    const runtime = pack.runtime ? await pack.runtime() : null;
    if (runtime?.doctor) results.push(...runtime.doctor(map.tracker));
  }
  return report(results, [...degradedRoles(map), ...deploy.gaps]);
}

function report(results, roles) {
  const ready = results.every((result) => result.status !== "fail");
  console.log(!ready ? "NOT_READY" : roles.length ? "READY with gaps" : "READY");
  for (const result of results) console.log(`${result.status} ${result.check}: ${result.detail}`);
  for (const gap of roles) console.log(`gap ${gap.role}: ${gap.ready === false ? "NOT_READY" : "READY with gaps"}: ${gap.detail}`);
  return ready ? 0 : 1;
}

const shown = (value) => {
  const text = redact(JSON.stringify(value));
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
};

function valueAt(map, path) {
  return path.split(".").reduce((value, key) => {
    if (value === null || value === undefined || typeof value !== "object") return undefined;
    if (Array.isArray(value)) return /^\d+$/.test(key) ? value[Number(key)] : undefined;
    return Object.hasOwn(value, key) ? value[key] : undefined;
  }, map);
}

export function getMapField(args, { dir = PROJECTS_DIR, cwd = process.cwd() } = {}) {
  const flags = new Set(args.filter((arg) => arg.startsWith("--")));
  const positional = args.filter((arg) => !arg.startsWith("--"));
  let targetMap = null;
  let keyPath = null;
  if (positional.length === 0 || positional[0] === ".") {
    const resolved = resolveMap(cwd, dir);
    if (!resolved) return { code: 1, error: `no project map in ${dir} covers ${cwd}; run /tedy:setup` };
    targetMap = resolved.map;
    keyPath = positional[1] ?? null;
  } else {
    const byName = loadMaps(dir).find((entry) => basename(entry.file, ".json") === positional[0] || entry.map?.name === positional[0]);
    if (byName) {
      targetMap = byName.map;
      keyPath = positional[1] ?? null;
    } else if (positional.length === 1) {
      const resolved = resolveMap(cwd, dir);
      if (!resolved) return { code: 1, error: `no project map "${positional[0]}" in ${dir} and none covers ${cwd}` };
      targetMap = resolved.map;
      keyPath = positional[0];
    } else {
      return { code: 1, error: `no project map "${positional[0]}" in ${dir}` };
    }
  }
  const value = keyPath ? valueAt(targetMap, keyPath) : targetMap;
  if (value === undefined) return { code: 1, error: `key "${keyPath}" is not set in project map "${targetMap.name ?? "?"}"` };
  if (flags.has("--raw") && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
    return { code: 0, output: String(value) };
  }
  return { code: 0, output: JSON.stringify(value, null, 2) };
}

function explain(key) {
  const resolved = resolveMap(process.cwd());
  if (!resolved) {
    console.error(`no project map in ${PROJECTS_DIR} covers ${process.cwd()}; run /tedy:setup`);
    return 1;
  }
  const entries = schemaEntries();
  const chatLang = effectiveChatLanguage();
  const line = (entry) => {
    if (!entry.concrete) return `${entry.path}: ${entry.meaning}`;
    const value = valueAt(resolved.map, entry.path);
    const fallback = entry.path.startsWith("language.") ? chatLang : entry.fallback;
    const text = value !== undefined ? shown(value) : fallback ? `(unset, ${fallback})` : "(unset)";
    return `${entry.path}: ${entry.meaning} = ${text}`;
  };
  if (key) {
    const entry = entries.find((candidate) => candidate.path === key);
    if (!entry) {
      console.error(`${key} is not a map key; \`project-map.mjs explain\` lists them`);
      return 1;
    }
    console.log(line(entry));
    return 0;
  }
  console.log(`${basename(resolved.file)}, map version ${resolved.map.version ?? 1}`);
  for (const entry of entries) console.log(line(entry));
  return 0;
}

async function main([command, argument, ...rest]) {
  if (command === "get") {
    const result = getMapField([argument, ...rest].filter((item) => item !== undefined));
    if (result.code !== 0) console.error(result.error);
    else console.log(result.output);
    return result.code;
  }
  if (command === "explain") return explain(argument);
  if (command === "set") {
    const file = join(PROJECTS_DIR, `${argument}.json`);
    if (!argument || rest.length !== 2 || !existsSync(file)) {
      console.error(`usage: project-map.mjs set <map name> <dotted.key> <value>; the map is ${join(PROJECTS_DIR, "<map name>.json")}, a JSON map (migrate a legacy .md first); value null deletes the key`);
      return 2;
    }
    try {
      const { key, before, after } = setMapValue(file, rest[0], rest[1]);
      console.log(`${key}: ${JSON.stringify(before)} -> ${JSON.stringify(after)} in ${file}`);
      return 0;
    } catch (error) {
      console.error(error.message);
      return 1;
    }
  }
  if (command === "schema") {
    if (argument !== undefined && argument !== "infra") {
      console.error("usage: project-map.mjs schema [infra]");
      return 2;
    }
    console.log(JSON.stringify(argument === "infra" ? infraJsonSchema() : jsonSchema(), null, 2));
    return 0;
  }
  if (command === "init-schema") {
    const { file, written } = initSchema();
    console.log(written ? `wrote ${file}; editors now check each map's "$schema"` : `${file} is already current`);
    const infra = initSchema(dirname(PROJECTS_DIR), INFRA_SCHEMA_FILE);
    console.log(infra.written ? `wrote ${infra.file}; editors now check infra.json` : `${infra.file} is already current`);
    return 0;
  }
  if (command === "migrate") {
    if (!argument) {
      console.error("usage: project-map.mjs migrate <name>");
      return 2;
    }
    const { source, target } = migrateMap(argument);
    console.log(`wrote ${target}; ${source} is left for you to delete once doctor reads the JSON`);
    return 0;
  }
  const cwd = argument ?? process.cwd();
  if (command === "doctor") return doctor(cwd);
  if (command === "discover") {
    console.log(JSON.stringify(discover(cwd), null, 1));
    return 0;
  }
  if (command === "resolve" || command === "missing") {
    const resolved = resolveMap(cwd);
    if (!resolved) {
      console.log(`no project map in ${PROJECTS_DIR} covers ${cwd}; ${noMapHint(cwd, loadMaps(PROJECTS_DIR), SCRIPT_PATH)}`);
      return 1;
    }
    if (command === "resolve") {
      const sibling = unlistedRepoWarning(cwd, resolved);
      if (sibling) console.error(`warn: ${sibling}`);
      const marker = writeMarker(resolved);
      if (marker.skipped) console.error(`note: no ${MARKER} written: ${marker.skipped}`);
      console.log(resolved.file);
      return 0;
    }
    const gaps = missingFields(resolved.map);
    console.log(`required: ${gaps.required.join(", ") || "none"}\noptional: ${gaps.optional.join(", ") || "none"}`);
    return gaps.required.length ? 1 : 0;
  }
  console.error("usage: project-map.mjs get [map|.] [dotted.key] [--raw] | doctor|resolve|missing|discover [cwd] | explain [key] | set <map name> <dotted.key> <value> | migrate <name> | init-schema | schema [infra]");
  return 2;
}

export function run() {
  main(process.argv.slice(2)).then(
    (code) => exitAfterOutput(code),
    (error) => {
      console.error(`project-map: ${error.message}`);
      process.exit(1);
    },
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
