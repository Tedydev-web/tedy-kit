import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverCodexDirs } from "./codex-build.mjs";
import { INFRA_SCHEMA_FILE, readInfra, validateInfra } from "./deploy-inventory.mjs";
import { ALL_GATES_ON } from "./hook-io.mjs";
import { DEFAULT_CONFIG, loadConfig, PERSONAL_GATES, profileDir, validatePoolsConfig, WIRED_OVERRIDE_PREFIXES } from "./profile-config.mjs";
import { loadMaps } from "./project-map-files.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";
import { expandHome } from "./shell-segments.mjs";

const MANIFEST_FILE = fileURLToPath(new URL("../../kit.manifest.json", import.meta.url));
const SHARED_DIR = fileURLToPath(new URL("../shared/", import.meta.url));
const MAP_LANG_CHANNELS = ["pr_review", "pr_body", "tracker", "doc_figma"];
const DEFAULT_HOST_MIN_VERSIONS = Object.freeze({ claude: "2.1.323", antigravity: "1.5.22", codex: "0.178.0" });

export function isWiredOverride(rel) {
  return WIRED_OVERRIDE_PREFIXES.some((prefix) => rel.startsWith(prefix));
}

export function effectiveMapLanguage(map, channel, chatLang) {
  const fromMap = map?.language?.[channel];
  if (fromMap === "vi" || fromMap === "en") return { value: fromMap, source: `map.language.${channel}` };
  if (chatLang === "vi" || chatLang === "en") return { value: chatLang, source: "config.language.chat" };
  return { value: "en", source: "default" };
}

function listFiles(dir, root = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git") return [];
    const full = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, root) : [relative(root, full)];
  });
}

function findOverrides(dir) {
  return listFiles(dir).filter((rel) => rel !== INFRA_SCHEMA_FILE && existsSync(join(SHARED_DIR, rel))).sort();
}

const safeRealPath = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

const normalRemote = (url) =>
  String(url ?? "")
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();

function gitOut(cwd, args) {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: scrubGitEnv(process.env),
    }).trim();
  } catch {
    return "";
  }
}

function repoIdentity(cwd) {
  const root = gitOut(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) return null;
  const remote = gitOut(cwd, ["remote", "get-url", "origin"]) || null;
  return { root: safeRealPath(root), remote };
}

function matchProjectMap(cwd, projectsDir) {
  try {
    const maps = loadMaps(projectsDir);
    let best = null;
    for (const entry of maps) {
      for (const prefix of entry.map.paths ?? []) {
        const base = prefix.replace(/\/$/, "");
        if ((cwd === base || cwd.startsWith(`${base}/`)) && (!best || prefix.length > best.length)) {
          best = { ...entry, length: prefix.length };
        }
      }
    }
    if (best) return { resolved: best, error: null };
    const identity = repoIdentity(cwd);
    if (!identity) return { resolved: null, error: null };
    const remote = identity.remote && normalRemote(identity.remote);
    const matches = maps.filter((entry) => {
      const base = entry.map.paths?.[0];
      if (typeof base !== "string" || !Array.isArray(entry.map.repos)) return false;
      return entry.map.repos
        .filter((r) => typeof r?.path === "string")
        .map((r) => resolve(base, r.path))
        .some((dir) => {
          if (safeRealPath(dir) === identity.root) return true;
          if (!remote || !existsSync(dir)) return false;
          const theirs = repoIdentity(dir);
          return Boolean(theirs?.remote) && theirs.root === safeRealPath(dir) && normalRemote(theirs.remote) === remote;
        });
    });
    return { resolved: matches.length === 1 ? matches[0] : null, error: null };
  } catch (error) {
    return { resolved: null, error: error.message };
  }
}

function readHostVersionFile(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"))?.version ?? null;
  } catch {
    return null;
  }
}

export function collectEffectiveConfig({ cwd = process.cwd(), env = process.env } = {}) {
  const dir = profileDir(env);
  const configFile = join(dir, "config.json");
  const configExists = existsSync(configFile);
  const rulesExists = existsSync(join(dir, "rules.md"));
  let raw = {};
  let configError = null;
  let effective = null;
  let fallback = false;
  if (!configExists) {
    if (rulesExists) {
      fallback = true;
      configError = "config.json missing while rules.md exists (fail-closed strict fallback)";
      effective = { gates: { ...ALL_GATES_ON }, language: { ...DEFAULT_CONFIG.language }, voice: { ...DEFAULT_CONFIG.voice } };
    } else {
      effective = structuredClone(DEFAULT_CONFIG);
    }
  } else {
    try {
      raw = JSON.parse(readFileSync(configFile, "utf8"));
      effective = loadConfig(dir);
    } catch (error) {
      fallback = true;
      configError = error.message;
      effective = { gates: { ...ALL_GATES_ON }, language: { ...DEFAULT_CONFIG.language }, voice: { ...DEFAULT_CONFIG.voice } };
    }
  }

  const globalSettings = [];
  for (const key of [...PERSONAL_GATES, "pushExempt", "approvals"]) {
    globalSettings.push({
      key: `gates.${key}`,
      value: effective.gates[key],
      source: fallback ? "fallback" : Object.hasOwn(raw.gates ?? {}, key) ? "config.json" : "default",
    });
  }
  globalSettings.push({
    key: "language.chat",
    value: effective.language.chat,
    source: fallback ? "fallback" : Object.hasOwn(raw.language ?? {}, "chat") ? "config.json" : "default",
  });
  for (const key of ["userAddress", "agentSelf"]) {
    globalSettings.push({
      key: `voice.${key}`,
      value: effective.voice[key],
      source: fallback ? "fallback" : Object.hasOwn(raw.voice ?? {}, key) ? "config.json" : "default",
    });
  }

  const absCwd = resolve(cwd);
  const mapLookup = matchProjectMap(absCwd, join(dir, "projects"));
  const resolved = mapLookup.resolved;
  const projectMapError = mapLookup.error;
  const chatLang = effective.language.chat;
  const project = resolved
    ? {
        name: resolved.map.name,
        file: resolved.file,
        domainProfile: resolved.map.domain_profile ?? "web2",
        topology: resolved.map.topology ?? "feature-owner",
        reposCount: Array.isArray(resolved.map.repos) ? resolved.map.repos.length : 0,
        tracker: resolved.map.tracker ? resolved.map.tracker.type : "none",
        languages: Object.fromEntries(MAP_LANG_CHANNELS.map((ch) => [ch, effectiveMapLanguage(resolved.map, ch, chatLang)])),
      }
    : null;

  const allOverrides = findOverrides(dir);
  const wiredOverrides = allOverrides.filter(isWiredOverride);
  const unwiredOverrides = allOverrides.filter((rel) => !isWiredOverride(rel));

  const infraRead = readInfra(dir);
  const infraFindings = infraRead.infra ? validateInfra(infraRead.infra) : [];
  const poolsFile = env.TEDY_RUNTIME_POOLS || join(dir, "runtime-pools.json");
  const poolsExists = existsSync(poolsFile);
  let poolCount = 0;
  let poolsFindings = [];
  if (poolsExists) {
    try {
      const parsedPools = JSON.parse(readFileSync(poolsFile, "utf8"));
      poolCount = parsedPools?.pools && typeof parsedPools.pools === "object" && !Array.isArray(parsedPools.pools)
        ? Object.keys(parsedPools.pools).length
        : 0;
      poolsFindings = validatePoolsConfig(parsedPools);
    } catch (error) {
      poolsFindings = [{ status: "fail", path: "runtime-pools.json", detail: error.message }];
    }
  }

  let manifestHosts = {};
  if (existsSync(MANIFEST_FILE)) {
    try {
      manifestHosts = JSON.parse(readFileSync(MANIFEST_FILE, "utf8")).hosts ?? {};
    } catch {}
  }
  const gDir = resolve(expandHome(env.TEDY_GEMINI_DIR || join(env.HOME || homedir(), ".gemini")));
  const codexDirs = discoverCodexDirs(env);
  const codexHomes = codexDirs.map((dirPath) => ({
    dir: dirPath,
    present: existsSync(dirPath),
    syncedVersion: readHostVersionFile(join(dirPath, "plugins", "tedy", ".codex-plugin", "plugin.json")),
    hooksPresent: existsSync(join(dirPath, "hooks.json")),
  }));
  const primaryCodex = codexHomes[0] ?? { dir: join(env.HOME || homedir(), ".codex"), present: false, syncedVersion: null, hooksPresent: false };
  const hosts = {
    claude: {
      minVersion: manifestHosts.claude?.minVersion ?? DEFAULT_HOST_MIN_VERSIONS.claude,
    },
    antigravity: {
      minVersion: manifestHosts.antigravity?.minVersion ?? DEFAULT_HOST_MIN_VERSIONS.antigravity,
      installedDir: gDir,
      present: existsSync(gDir),
      syncedVersion: readHostVersionFile(join(gDir, "config", "plugins", "tedy", "plugin.json")),
    },
    codex: {
      minVersion: manifestHosts.codex?.minVersion ?? DEFAULT_HOST_MIN_VERSIONS.codex,
      installedDir: primaryCodex.dir,
      present: codexHomes.some((h) => h.present),
      syncedVersion: primaryCodex.syncedVersion,
      hooksPresent: primaryCodex.hooksPresent,
      homes: codexHomes,
    },
  };

  return {
    cwd: absCwd,
    profileDir: dir,
    configExists,
    rulesExists,
    fallback,
    configError,
    projectMapError,
    globalSettings,
    project,
    overrides: { wired: wiredOverrides, unwired: unwiredOverrides },
    infra: { exists: Boolean(infraRead.infra), error: infraRead.error ?? null, failures: infraFindings.filter((f) => f.status === "fail").length },
    runtimePools: { exists: poolsExists, poolCount, findings: poolsFindings },
    hosts,
  };
}

export function formatEffectiveConfigText(report) {
  const lines = [
    `profile: ${report.profileDir} (config.json=${report.configExists ? "present" : "missing"}, rules.md=${report.rulesExists ? "present" : "missing"})`,
  ];
  if (report.configError) lines.push(`warning: ${report.configError}`);
  if (report.projectMapError) lines.push(`project-map warning: ${report.projectMapError}`);
  lines.push("", "Global settings:");
  for (const item of report.globalSettings) {
    lines.push(`  ${item.key.padEnd(20)} ${JSON.stringify(item.value).padEnd(14)} (${item.source})`);
  }
  lines.push("");
  if (report.project) {
    lines.push(`Project map: ${report.project.name} (${report.project.file})`);
    lines.push(`  domain=${report.project.domainProfile} topology=${report.project.topology} repos=${report.project.reposCount} tracker=${report.project.tracker}`);
    for (const [ch, entry] of Object.entries(report.project.languages)) {
      lines.push(`  language.${ch.padEnd(11)} ${entry.value.padEnd(6)} (${entry.source})`);
    }
  } else {
    lines.push(`Project map: none for ${report.cwd}`);
  }
  lines.push("");
  lines.push(`Wired overrides: ${report.overrides.wired.length ? report.overrides.wired.join(", ") : "none"}`);
  if (report.overrides.unwired.length) {
    lines.push(`Unwired (ghost) overrides: ${report.overrides.unwired.join(", ")}`);
  }
  lines.push(`Runtime pools: ${report.runtimePools.exists ? `${report.runtimePools.poolCount} pool(s), ${report.runtimePools.findings.length} finding(s)` : "none"}`);
  const codexSummary = (report.hosts.codex.homes ?? [report.hosts.codex])
    .filter((h, idx, arr) => idx === 0 || h.present || arr.length === 1)
    .map((h, idx) => {
      const state = `${h.syncedVersion ?? "unsynced"}, hooks=${h.hooksPresent ? "yes" : "no"}`;
      return idx === 0 ? state : `${basename(h.dir)}: ${state}`;
    })
    .join("; ");
  lines.push(`Hosts: claude(min ${report.hosts.claude.minVersion ?? "?"}) | agy(${report.hosts.antigravity.syncedVersion ?? "unsynced"}) | codex(${codexSummary})`);
  return `${lines.join("\n")}\n`;
}
