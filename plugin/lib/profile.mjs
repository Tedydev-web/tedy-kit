import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkAntigravityPlugin, compileRulesForAgy, geminiMdInlinedInfo, resolveClaudeSource, syncAntigravity } from "./antigravity-build.mjs";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { packInfraSections } from "./deployer-meta.mjs";
import { CLAUDE_SETTINGS, RETIRED_ASK_RULES, grantDenyRules, plannedPermissions, readSettings, retiredDenyRules, unchanged, writePermissions } from "./publish-approval-settings.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { activeCodexDirs, auditClaudeSecurity, checkClaudePluginCache, resolveExpectedClaudePluginDir } from "./host-sync.mjs";
import { hostTools } from "./host-tools-check.mjs";
import { overrideStatus, pinOverride, rebaseOverride, resolveRebase } from "./override-base-pins.mjs";
import { STATE_DIR, stateDir } from "./state-dir.mjs";
import { DEFAULT_CONFIG, loadConfig, PERSONAL_GATES, profileDir, validatePoolsConfig, WIRED_OVERRIDE_PREFIXES } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";
import { setConfig, showConfig } from "./profile-settings.mjs";
import { infraPathChecks, INFRA_SCHEMA_FILE, INFRA_SCHEMA_REF, readInfra, validateInfra } from "./deploy-inventory.mjs";

const SHARED = fileURLToPath(new URL("../shared/", import.meta.url));
const MANIFEST_PATH = fileURLToPath(new URL("../../kit.manifest.json", import.meta.url));
const INIT_GATES = ["ghWrites", "publishQuote"];
export const CONVENTION_GATES = ["noComments", "draftPrOnly"];
export { WIRED_OVERRIDE_PREFIXES };

export { DEFAULT_CONFIG, loadConfig, profileDir };

export function resolveShared(rel, dir = profileDir()) {
  const clean = normalize(rel);
  if (!rel || isAbsolute(rel) || clean.startsWith("..")) throw new Error(`${rel}: give a relative path inside the profile or plugin/shared`);
  const mine = join(dir, clean);
  if (existsSync(mine)) return mine;
  const engine = join(SHARED, clean);
  if (existsSync(engine)) return engine;
  throw new Error(`${clean}: neither ${mine} nor ${engine} exists`);
}

function files(dir, root = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git") return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path, root) : [relative(root, path)];
  });
}

export const overrides = (dir = profileDir()) => files(dir).filter((rel) => rel !== INFRA_SCHEMA_FILE && existsSync(join(SHARED, rel))).sort();

export function initProfile(dir = profileDir(), conventions = []) {
  const unknown = conventions.filter((key) => !CONVENTION_GATES.includes(key));
  if (unknown.length) throw new Error(`init takes only ${CONVENTION_GATES.join(" and ")}, not ${unknown.join(", ")}`);
  const result = { created: [], kept: [] };
  mkdirSync(dir, { recursive: true });
  const config = join(dir, "config.json");
  if (existsSync(config)) result.kept.push("config.json");
  else {
    const gates = { ...DEFAULT_CONFIG.gates, ...Object.fromEntries([...INIT_GATES, ...conventions].map((key) => [key, true])) };
    writeFileSync(config, `${JSON.stringify({ ...DEFAULT_CONFIG, gates }, null, 2)}\n`);
    result.created.push("config.json");
  }
  const rules = join(dir, "rules.md");
  if (existsSync(rules)) result.kept.push("rules.md");
  else {
    copyFileSync(join(SHARED, "rules-template.md"), rules);
    result.created.push("rules.md");
  }
  const projects = join(dir, "projects");
  if (existsSync(projects)) result.kept.push("projects/");
  else {
    mkdirSync(projects);
    result.created.push("projects/");
  }
  return result;
}

function manifestMinVersion(hostKey, fallback) {
  try {
    if (existsSync(MANIFEST_PATH)) {
      const raw = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"))?.hosts?.[hostKey]?.minVersion;
      const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(raw ?? ""));
      if (m) return m.slice(1).map(Number);
    }
  } catch {}
  return fallback;
}

const MIN_CLAUDE_VERSION = manifestMinVersion("claude", [2, 1, 332]);
const MIN_AGY_VERSION = manifestMinVersion("antigravity", [1, 5, 23]);
const MIN_CODEX_VERSION = manifestMinVersion("codex", [0, 178, 0]);
const AGY_RULES_CAP = 24_000;
const SHIP_SINCE = [2, 1, 330];
const SHIP_SWITCH_SINCE = [2, 1, 331];
const SHIP_SWITCH = "CLAUDE_CODE_DISABLE_SHIP";
const RULES_BUDGET = 6400;

function git(dir, ...args) {
  try {
    return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function claudeMdImports(env) {
  const file = env.TEDY_CLAUDE_MD || join(homedir(), ".claude", "CLAUDE.md");
  if (!existsSync(file)) return [true, `no ${file}`];
  const targets = readFileSync(file, "utf8").split("\n").flatMap((line) => line.match(/^@(\S+)/)?.slice(1) ?? []);
  const missing = targets.filter((target) => !existsSync(expandHome(target)));
  return missing.length ? [false, `missing: ${missing.join(", ")}`] : [true, `${targets.length} import${targets.length === 1 ? "" : "s"} found`];
}

function claudeVersion(env) {
  let text = env.TEDY_CLAUDE_VERSION;
  if (!text) {
    try {
      text = execFileSync("claude", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return [false, "could not run claude --version"];
    }
  }
  const found = text.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!found) return [false, `could not read a version from "${text.trim()}"`];
  const version = found.slice(1).map(Number);
  const below = version.findIndex((part, index) => part !== MIN_CLAUDE_VERSION[index]);
  const ok = below === -1 || version[below] > MIN_CLAUDE_VERSION[below];
  return [ok, `${found[0]}${ok ? "" : `, below ${MIN_CLAUDE_VERSION.join(".")}`}`];
}

function shipCommand(versionDetail, file, env, explicit = false) {
  const found = versionDetail.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!found) return null;
  const version = found.slice(1).map(Number);
  const atLeast = (min) => {
    const differs = version.findIndex((part, index) => part !== min[index]);
    return differs === -1 || version[differs] > min[differs];
  };
  if (!atLeast(SHIP_SINCE)) return [true, `Claude Code ${found[0]} has no built-in /ship`];
  let data = {};
  let unread = "";
  if (explicit || existsSync(file)) {
    try {
      ({ data } = readSettings(file));
    } catch (error) {
      unread = ` (${error.message})`;
    }
  }
  const skills = data.skillOverrides ?? {};
  const variable = env[SHIP_SWITCH] === "1" ? "in the environment" : data.env?.[SHIP_SWITCH] === "1" ? `under env in ${file}` : null;
  const off = variable && atLeast(SHIP_SWITCH_SINCE) ? `${SHIP_SWITCH}=1 ${variable}` : skills["ship-local"] === "off" && skills.steward === "off" ? `skillOverrides in ${file}` : null;
  if (off) return [true, `/ship and /steward are off (${off})`];
  const fix = atLeast(SHIP_SWITCH_SINCE) ? `set "${SHIP_SWITCH}": "1" under env in ${file}` : `set "ship-local" and "steward" to "off" under skillOverrides in ${file}, because ${SHIP_SWITCH} needs Claude Code ${SHIP_SWITCH_SINCE.join(".")}`;
  return [true, "the built-in /ship and /steward are on", `warn ship-command: their own commit, push and pull request do not pass through the kit's gates, by the Claude Code docs; to turn both off, ${fix}${unread}`];
}

function retiredAskCheck(file, explicit = false) {
  if (!explicit && !existsSync(file)) return [true, `uninitialized (no ${file} yet; run tedy init)`];
  let ask;
  try {
    ({ ask } = readSettings(file));
  } catch (error) {
    return [false, `${error.message}; run profile.mjs publish-approval ask`];
  }
  const lingering = RETIRED_ASK_RULES.filter((rule) => ask.includes(rule));
  return lingering.length
    ? [false, `${lingering.length} retired kit Bash ask rule(s) in ${file}, which force raw shell prompts; run profile.mjs publish-approval ask`]
    : [true, `0 retired kit ask rules in ${file}`];
}

const ENV_TEMPLATE_EXTS = ["example", "sample", "template", "schema", "dist"];
const ROOT_ENV_DENY = (verb) => new RegExp(`^${verb}\\(\\s*\\.\\/\\.env(?:\\.\\*|\\*)\\s*\\)$`);
const RECURSIVE_ENV_DENY = (verb) => new RegExp(`^${verb}\\(\\s*(?:\\*\\*\\/|\\.\\/\\*\\*\\/)?\\.env(?:\\.\\*|\\*)\\s*\\)$`);
const RECURSIVE_TEMPLATE_CARVE_OUT = (verb, ext) => new RegExp(`^${verb}\\(\\s*!(?:\\*\\*\\/|\\.\\/\\*\\*\\/)?\\.env\\*\\.${ext}\\s*\\)$`);
const ANY_TEMPLATE_CARVE_OUT = (verb, ext) => new RegExp(`^${verb}\\(\\s*!(?:\\.\\/|\\*\\*\\/|\\.\\/\\*\\*\\/)?\\.env\\*\\.${ext}\\s*\\)$`);

function envTemplateRulesCheck(file, explicit = false) {
  if (!explicit && !existsSync(file)) return [true, `uninitialized (no ${file} yet)`];
  let deny;
  try {
    ({ deny } = readSettings(file));
  } catch (error) {
    return [true, `unreadable (${error.message})`];
  }
  const missing = [];
  let sawBroad = false;
  for (const verb of ["Read", "Edit"]) {
    const rootRe = ROOT_ENV_DENY(verb);
    const recursiveRe = RECURSIVE_ENV_DENY(verb);
    let lastRootIdx = -1;
    let lastRecursiveIdx = -1;
    for (let i = 0; i < deny.length; i += 1) {
      if (typeof deny[i] !== "string") continue;
      const rule = deny[i].trim();
      if (rootRe.test(rule)) lastRootIdx = i;
      else if (recursiveRe.test(rule)) lastRecursiveIdx = i;
    }
    const lastBroadIdx = Math.max(lastRootIdx, lastRecursiveIdx);
    if (lastBroadIdx === -1) continue;
    sawBroad = true;
    const needsRecursive = lastRecursiveIdx !== -1;
    const after = deny.slice(lastBroadIdx + 1).filter((r) => typeof r === "string");
    for (const ext of ENV_TEMPLATE_EXTS) {
      const carveRe = needsRecursive ? RECURSIVE_TEMPLATE_CARVE_OUT(verb, ext) : ANY_TEMPLATE_CARVE_OUT(verb, ext);
      if (!after.some((r) => carveRe.test(r.trim()))) missing.push(`${verb}(!**/.env*.${ext})`);
    }
  }
  if (!sawBroad) return [true, `no broad .env.* deny blocking templates in ${file}`];
  if (!missing.length) return [true, `template carve-outs present in ${file}`];
  return [
    true,
    `missing ${missing.length} template carve-out(s) after broad .env.* deny in ${file}`,
    `warn env-template-rules: ${file} denies .env.* without trailing ! carve-outs, blocking Read/Edit on .env.example templates; add ${missing.join(", ")} right after the broad .env.* deny rule`,
  ];
}

function grantGuardRulesCheck(file, env, explicit = false) {
  if (!explicit && !existsSync(file)) return [true, `uninitialized (profile-guard-gate enforces <state>/grants/; run tedy init)`];
  let deny;
  try {
    ({ deny } = readSettings(file));
  } catch (error) {
    return [false, `${error.message}; run profile.mjs publish-approval ask`];
  }
  const required = grantDenyRules(stateDir(env));
  const missing = required.filter((rule) => {
    const verb = rule.slice(0, rule.indexOf("("));
    const anyGrants = new RegExp(`^${verb}\\([^)]*\\/grants\\/\\*\\*\\)$`);
    return !deny.includes(rule) && !deny.some((item) => anyGrants.test(item));
  });
  const count = `${required.length - missing.length}/${required.length} in ${file}`;
  return missing.length
    ? [true, `${count} (profile-guard-gate enforces <state>/grants/)`, `warn grant-guard-rules: missing ${missing.join(", ")}; run profile.mjs publish-approval ask`]
    : [true, count];
}

function settingsGuard(file, env = process.env) {
  const localHooks = fileURLToPath(new URL("../hooks/hooks.json", import.meta.url));
  const claudeSrc = existsSync(localHooks) ? null : resolveClaudeSource(undefined, env);
  const hooksFile = existsSync(localHooks) ? localHooks : claudeSrc && existsSync(join(claudeSrc, "hooks", "hooks.json")) ? join(claudeSrc, "hooks", "hooks.json") : null;
  if (hooksFile) {
    let entry;
    try {
      entry = JSON.parse(readFileSync(hooksFile, "utf8")).hooks.PreToolUse.find((group) => group.hooks.some((hook) => hook.command.includes("gate-dispatch.mjs") || hook.command.includes("profile-guard-gate.mjs")));
    } catch (error) {
      return [false, `${hooksFile}: ${error.message}`];
    }
    const matcher = entry ? new RegExp(entry.matcher) : null;
    const unmatched = ["Edit", "Write", "Bash"].filter((tool) => !matcher?.test(tool));
    if (unmatched.length) return [false, `gate-dispatch is not registered for ${unmatched.join(", ")} in ${hooksFile}`];
  } else {
    const agyHooks = fileURLToPath(new URL("../hooks.json", import.meta.url));
    try {
      const pre = JSON.parse(readFileSync(agyHooks, "utf8"))?.["tedy-gates"]?.PreToolUse ?? [];
      const ok = pre.some((group) => group.matcher === "" && group.hooks?.some((hook) => hook.command?.includes("antigravity-hook.mjs")));
      if (!ok) return [false, `antigravity-hook.mjs is not registered on PreToolUse in ${agyHooks}`];
    } catch (error) {
      return [false, `${agyHooks}: ${error.message}`];
    }
  }
  const gate = fileURLToPath(new URL("../lib/gate-dispatch.mjs", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "tedy-doctor-guard-"));
  const holds = (path) => {
    const input = JSON.stringify({ tool_name: "Write", tool_input: { file_path: path }, cwd: "/" });
    const out = execFileSync(process.execPath, [gate], { input, encoding: "utf8", env: { ...process.env, TEDY_CLAUDE_SETTINGS: file, TEDY_STATE_DIR: scratch } });
    const output = out ? JSON.parse(out).hookSpecificOutput : null;
    return output?.permissionDecision === "deny" && output.permissionDecisionReason.includes("Claude Code's user settings");
  };
  let missed;
  try {
    missed = [file, join(dirname(file), "settings.local.json"), join(dirname(file), "CLAUDE.md")].filter((path) => !holds(path));
  } catch (error) {
    return [false, `gate-dispatch could not be run: ${error.message}`];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (missed.length) return [false, `profile-guard-gate does not hold an edit to ${missed.join(" or ")}`];
  return [true, `profile-guard-gate holds an edit to ${file}, settings.local.json and CLAUDE.md beside it`];
}

function agyVersion(env) {
  let text = env.TEDY_AGY_VERSION;
  if (!text) {
    try {
      text = execFileSync("agy", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return [false, "could not run agy --version"];
    }
  }
  const found = text.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!found) return [false, `could not read a version from "${text.trim()}"`];
  const version = found.slice(1).map(Number);
  const below = version.findIndex((part, index) => part !== MIN_AGY_VERSION[index]);
  const ok = below === -1 || version[below] > MIN_AGY_VERSION[below];
  return [ok, `${found[0]}${ok ? "" : `, below ${MIN_AGY_VERSION.join(".")}`}`];
}

function agyPluginCheck(gemini, env = process.env) {
  const pluginPath = join(gemini, "config", "plugins", "tedy");
  const diffs = checkAntigravityPlugin(pluginPath, { env });
  if (diffs.length) return [false, `${diffs[0]}${diffs.length > 1 ? ` (+${diffs.length - 1} more)` : ""}; run profile.mjs antigravity-sync`];
  const cfgPath = join(gemini, "config", "config.json");
  if (existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      if (cfg?.plugins?.tedy?.enabled === false) return [false, `tedy is disabled in ${cfgPath}; run agy plugin enable tedy`];
    } catch (error) {
      return [false, `${cfgPath}: ${error.message}`];
    }
  }
  const version = JSON.parse(readFileSync(join(pluginPath, "plugin.json"), "utf8")).version;
  return [true, `${pluginPath} at ${version}`];
}

function agyGeminiMdCheck(gemini, profile, env = process.env) {
  const file = join(gemini, "GEMINI.md");
  const info = geminiMdInlinedInfo(file, env);
  if (!info.exists) return [false, `missing ${file}; run profile.mjs antigravity-sync`];
  if (info.missing.length) return [false, `missing import target(s) in ${file}: ${info.missing.join(", ")}`];
  const pluginTarget = join(resolve(gemini), "config", "plugins", "tedy");
  const home = env.HOME || homedir();
  const portableTarget = pluginTarget.startsWith(`${home}/`) ? `~${pluginTarget.slice(home.length)}` : pluginTarget;
  const rulesPath = resolve(join(profile, "rules.md"));
  const compiledRulesPath = resolve(join(gemini, "tedy-rules.agy.md"));
  if (existsSync(rulesPath)) {
    const importsRules = info.imports.some((imp) => resolve(imp.path) === compiledRulesPath || resolve(imp.path) === rulesPath);
    if (!importsRules) return [false, `${file} does not import ${compiledRulesPath}; run profile.mjs antigravity-sync`];
    if (info.imports.some((imp) => resolve(imp.path) === compiledRulesPath) && existsSync(compiledRulesPath)) {
      const expected = compileRulesForAgy(readFileSync(rulesPath, "utf8"), portableTarget);
      if (readFileSync(compiledRulesPath, "utf8") !== expected) {
        return [false, `${compiledRulesPath} is out of sync with ${rulesPath}; run profile.mjs antigravity-sync`];
      }
    }
  }
  const sharedCorePath = env.TEDY_SHARED_CORE ? resolve(env.TEDY_SHARED_CORE) : resolve(join(env.HOME || home, ".agents", "shared-core.md"));
  const compiledCorePath = resolve(join(gemini, "shared-core.agy.md"));
  if (existsSync(sharedCorePath)) {
    const importsCompiledCore = info.imports.some((imp) => resolve(imp.path) === compiledCorePath);
    if (!importsCompiledCore) return [false, `${file} does not import ${compiledCorePath}; run profile.mjs antigravity-sync`];
    if (!existsSync(compiledCorePath)) return [false, `missing ${compiledCorePath}; run profile.mjs antigravity-sync`];
    const expectedCore = compileRulesForAgy(readFileSync(sharedCorePath, "utf8"), portableTarget);
    if (readFileSync(compiledCorePath, "utf8") !== expectedCore) {
      return [false, `${compiledCorePath} is out of sync with ${sharedCorePath}; run profile.mjs antigravity-sync`];
    }
  }
  if (info.bytes > AGY_RULES_CAP) return [false, `${info.bytes} bytes inlined, over ${AGY_RULES_CAP}`];
  return [true, `${info.imports.length} import(s), ${info.bytes} bytes`];
}

const MEMORY_LINE_WARN = 180;
const MEMORY_BYTES_WARN = 22_528;
const RETIRED_MEMORY_PLUGINS = /\b(claude-mem|context-mode)\b/gi;
const ACTIVE_RETIRED_USAGE = /\b(?:use|using|run|running|enable|enabled|via|with|install|keep\s+using)\s+(?:the\s+)?(claude-mem|context-mode)\b/i;
const HISTORICAL_RETIREMENT_CLAUSE = /\b(?:uninstalled|removed|retired|disabled(?:-\d+)?|deprecated|quarantined|(?:never|do\s+not|don't)\s+(?:use|reinstall|propose|enable)|decides\b[^;\n]*\breinstall\b)\b/i;
const RETIRED_SECTION_HEADING = /^#{1,6}\s+.*\b(?:retired|uninstalled|removed|disabled|deprecated)\b/i;

function extractActiveRetiredPlugins(lines) {
  const found = new Set();
  let inRetiredSection = false;
  for (const line of lines) {
    if (/^#{1,6}\s+/.test(line)) {
      inRetiredSection = RETIRED_SECTION_HEADING.test(line);
      continue;
    }
    for (const clause of line.split(";")) {
      const hasActive = ACTIVE_RETIRED_USAGE.test(clause);
      if (!hasActive && (inRetiredSection || HISTORICAL_RETIREMENT_CLAUSE.test(clause))) continue;
      for (const m of clause.matchAll(RETIRED_MEMORY_PLUGINS)) {
        found.add(m[1].toLowerCase());
      }
    }
  }
  return [...found].sort();
}

function extractMemoryMarkdownLinks(lines) {
  const targets = [];
  let inFence = false;
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const withoutCode = line.replace(/`[^`]*`/g, "");
    for (const m of withoutCode.matchAll(/\[[^\]]+\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      const target = m[1].trim();
      if (!target || /^(?:https?:|mailto:|file:|#)/i.test(target)) continue;
      if (!target.endsWith(".md") && !target.includes("/") && !target.startsWith("~/")) continue;
      targets.push(target);
    }
  }
  return targets;
}

function extractAtImports(lines) {
  const imports = [];
  let inFence = false;
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (i === 0 && line.trim() === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === "---") inFrontmatter = false;
      continue;
    }
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const agyMatch = /^\s*@\[([^\]]+)\]\(([^)]+)\)\s*$/.exec(line);
    if (agyMatch) {
      const raw = agyMatch[2].trim();
      if (raw && !/^(?:https?:|mailto:|#)/i.test(raw)) imports.push(raw);
      continue;
    }
    const match = /^\s*@([^\s`\[]+)/.exec(line);
    if (!match) continue;
    const raw = match[1].trim();
    if (raw && (raw.includes("/") || raw.endsWith(".md") || raw.startsWith("~") || raw.startsWith("."))) {
      imports.push(raw);
    }
  }
  return imports;
}

export function memoryHygieneWarnings(env = process.env) {
  const warnings = [];
  const home = env.HOME || homedir();
  const resolveWithHome = (baseDir, rawTarget) => {
    const expanded = rawTarget.startsWith("~/") ? join(home, rawTarget.slice(2)) : rawTarget;
    return isAbsolute(expanded) ? expanded : resolve(baseDir, expanded);
  };
  const projectsRoot = env.TEDY_CLAUDE_PROJECTS_DIR || join(home, ".claude", "projects");
  if (existsSync(projectsRoot)) {
    let entries = [];
    try {
      entries = readdirSync(projectsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
      if (err?.code !== "ENOENT") warnings.push(`warn memory-hygiene: could not list ${projectsRoot} (${err?.code || err?.message})`);
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const memDir = join(projectsRoot, entry.name, "memory");
      const memFile = join(memDir, "MEMORY.md");
      if (!existsSync(memFile)) continue;
      try {
        const raw = readFileSync(memFile, "utf8");
        const bytes = Buffer.byteLength(raw, "utf8");
        const lines = raw ? raw.replace(/\r?\n$/, "").split("\n") : [];
        const lineCount = lines.length;
        if (lineCount > MEMORY_LINE_WARN || bytes > MEMORY_BYTES_WARN) {
          warnings.push(
            `warn memory-hygiene: ${memFile} has ${lineCount} lines (${(bytes / 1024).toFixed(1)} KB), approaching Claude Code's 200-line/25 KB truncation cap; trim index and move details into topic files`,
          );
        }
        const retired = extractActiveRetiredPlugins(lines);
        if (retired.length) {
          warnings.push(`warn memory-hygiene: ${memFile} still references retired plugin (${retired.join(", ")}); remove stale pointers`);
        }
        const links = extractMemoryMarkdownLinks(lines);
        const linkedFiles = new Set();
        const dangling = [];
        for (const target of links) {
          const resolvedTarget = resolveWithHome(memDir, target);
          linkedFiles.add(resolvedTarget);
          if (!existsSync(resolvedTarget)) dangling.push(target);
        }
        if (dangling.length) {
          warnings.push(`warn memory-hygiene: ${memFile} has dangling link(s): ${[...new Set(dangling)].sort().join(", ")}`);
        }
        const siblingFiles = readdirSync(memDir, { withFileTypes: true })
          .filter((e) => e.isFile() && e.name.endsWith(".md") && e.name !== "MEMORY.md")
          .map((e) => e.name)
          .sort();
        const orphans = siblingFiles.filter((name) => !linkedFiles.has(resolve(memDir, name)) && !raw.includes(name));
        if (orphans.length) {
          warnings.push(`warn memory-hygiene: ${memDir} has orphan memory file(s) not linked from MEMORY.md: ${orphans.join(", ")}`);
        }
      } catch (err) {
        if (err?.code !== "ENOENT") warnings.push(`warn memory-hygiene: could not inspect ${memFile} (${err?.code || err?.message})`);
      }
    }
  }
  const isolatedProjectsOnly = Boolean(env.TEDY_CLAUDE_PROJECTS_DIR && !env.HOME && !env.TEDY_CLAUDE_MD && !env.TEDY_GEMINI_DIR && !env.TEDY_GEMINI_MD);
  if (!isolatedProjectsOnly) {
    const mdCandidates = [
      env.TEDY_CLAUDE_MD || join(home, ".claude", "CLAUDE.md"),
      env.TEDY_GEMINI_MD || join(env.TEDY_GEMINI_DIR || join(home, ".gemini"), "GEMINI.md"),
    ];
    for (const mdFile of mdCandidates) {
      if (!mdFile || !existsSync(mdFile)) continue;
      try {
        const raw = readFileSync(mdFile, "utf8");
        const lines = raw ? raw.replace(/\r?\n$/, "").split("\n") : [];
        const broken = [];
        for (const imp of extractAtImports(lines)) {
          const target = resolveWithHome(dirname(mdFile), imp);
          if (!existsSync(target)) broken.push(imp);
        }
        if (broken.length) {
          warnings.push(`warn memory-hygiene: ${mdFile} has broken @import path(s): ${[...new Set(broken)].sort().join(", ")}`);
        }
      } catch (err) {
        if (err?.code !== "ENOENT") warnings.push(`warn memory-hygiene: could not inspect ${mdFile} (${err?.code || err?.message})`);
      }
    }
  }
  return warnings;
}

function agyT3LinksCheck(gemini, t3Providers) {
  if (!existsSync(t3Providers)) return [true, "no T3 Antigravity providers directory"];
  const dirs = readdirSync(t3Providers, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (!dirs.length) return [true, "0 providers under T3 Antigravity directory"];
  const expectedPlugin = existsSync(join(gemini, "config", "plugins", "tedy")) ? realpathSync(join(gemini, "config", "plugins", "tedy")) : null;
  const expectedMd = existsSync(join(gemini, "GEMINI.md")) ? realpathSync(join(gemini, "GEMINI.md")) : null;
  const broken = [];
  const disabled = [];
  for (const entry of dirs) {
    const prov = join(t3Providers, entry.name);
    const plug = join(prov, "config", "plugins", "tedy");
    const md = join(prov, "GEMINI.md");
    const cfgPath = join(prov, "config", "config.json");
    let plugOk = false;
    let mdOk = false;
    try {
      plugOk = Boolean(expectedPlugin && realpathSync(plug) === expectedPlugin);
    } catch {}
    try {
      mdOk = Boolean(expectedMd && realpathSync(md) === expectedMd);
    } catch {}
    if (!plugOk || !mdOk) broken.push(entry.name);
    if (existsSync(cfgPath)) {
      try {
        const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
        if (cfg?.plugins?.tedy?.enabled === false) disabled.push(entry.name);
      } catch {
        disabled.push(`${entry.name} (invalid config.json)`);
      }
    }
  }
  const issues = [];
  if (broken.length) issues.push(`unlinked provider(s): ${broken.join(", ")}; run profile.mjs antigravity-sync`);
  if (disabled.length) issues.push(`disabled in provider config.json: ${disabled.join(", ")}; enable plugins.tedy`);
  return issues.length ? [false, issues.join("; ")] : [true, `${dirs.length} provider(s) linked`];
}

function codexVersion(env) {
  let text = env.TEDY_CODEX_VERSION;
  if (!text) {
    try {
      text = execFileSync("codex", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return [true, "codex CLI not found in PATH"];
    }
  }
  const found = text.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!found) return [false, `could not read a version from "${text.trim()}"`];
  const version = found.slice(1).map(Number);
  const below = version.findIndex((part, index) => part !== MIN_CODEX_VERSION[index]);
  const ok = below === -1 || version[below] > MIN_CODEX_VERSION[below];
  return [ok, `${found[0]}${ok ? "" : `, below ${MIN_CODEX_VERSION.join(".")}`}`];
}

function codexPluginCheck(codex) {
  const manifest = join(codex, "plugins", "tedy", ".codex-plugin", "plugin.json");
  if (!existsSync(manifest)) return [true, "not synced yet (run `tedy sync`)"];
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8"));
    return parsed?.version ? [true, `v${parsed.version} at ${join(codex, "plugins", "tedy")}`] : [false, `${manifest}: missing version`];
  } catch (error) {
    return [false, `${manifest}: invalid JSON (${error.message})`];
  }
}

function codexHooksCheck(codex) {
  const hooksFile = join(codex, "hooks.json");
  if (!existsSync(hooksFile)) return [true, `no ${hooksFile} (run \`tedy sync\` to install Codex hooks)`];
  try {
    const parsed = JSON.parse(readFileSync(hooksFile, "utf8"));
    const pre = Array.isArray(parsed?.hooks?.PreToolUse) ? parsed.hooks.PreToolUse : [];
    const wired = pre.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => String(h?.command ?? "").includes("codex-hook")));
    return wired ? [true, `wired at ${hooksFile}`] : [true, `${hooksFile} present (no tedy-kit hook entry)`];
  } catch (error) {
    return [false, `${hooksFile}: invalid JSON (${error.message})`];
  }
}

function agySettingsGuardCheck(gemini, t3Providers) {
  const hook = fileURLToPath(new URL("../lib/antigravity-hook.mjs", import.meta.url));
  const scratch = mkdtempSync(join(tmpdir(), "tedy-doctor-agy-guard-"));
  const holds = (path) => {
    const input = JSON.stringify({
      hookEventName: "PreToolUse",
      conversationId: "doc-check",
      rootConversationId: "doc-check",
      cwd: "/",
      toolCall: { id: "t1", name: "write_file", args: { Path: path, Content: "{}" } },
    });
    const out = execFileSync(process.execPath, [hook, "PreToolUse"], {
      input,
      encoding: "utf8",
      env: { ...process.env, TEDY_GEMINI_DIR: gemini, TEDY_T3_PROVIDERS_DIR: t3Providers, TEDY_STATE_DIR: scratch },
    });
    const output = out ? JSON.parse(out) : null;
    return output?.decision === "deny" && String(output.reason ?? "").includes("Antigravity's user settings");
  };
  let missed;
  try {
    missed = [join(gemini, "settings.json"), join(gemini, "antigravity-cli", "settings.json"), join(gemini, "config", "hooks.json")].filter((path) => !holds(path));
  } catch (error) {
    return [false, `antigravity-hook could not check Antigravity paths: ${error.message}`];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return missed.length ? [false, `profile-guard-gate does not hold an edit to ${missed.join(" or ")}`] : [true, `profile-guard-gate holds an edit to ${gemini}/settings.json, antigravity-cli/settings.json and config/hooks.json`];
}

function releaseWorktree(dir, env) {
  const file = env.TEDY_KNOWN_MARKETPLACES || join(homedir(), ".claude", "plugins", "known_marketplaces.json");
  let entry;
  try {
    entry = JSON.parse(readFileSync(file, "utf8"))["tedy-kit"];
  } catch {
    return [true, `no ${file}`];
  }
  const path = entry?.source?.path ?? entry?.installLocation;
  if (!path) return [true, "the tedy-kit marketplace is not a local directory"];
  const gitDir = git(path, "rev-parse", "--path-format=absolute", "--git-dir");
  if (!gitDir || gitDir === git(path, "rev-parse", "--path-format=absolute", "--git-common-dir")) return [true, `${path} is not a linked worktree`];
  if (git(path, "status", "--porcelain")) return [false, `${path} has uncommitted changes`];
  const tag = git(path, "describe", "--exact-match", "--tags");
  const stateFile = join(stateDir(env), "release-tag");
  const legacyFile = join(dir, "release-tag");
  const read = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim() : null);
  const tagFile = read(stateFile) ? stateFile : read(legacyFile) ? legacyFile : null;
  if (!tagFile) return [false, `${stateFile} is missing; write the tag the release worktree sits on there`];
  const warning = tagFile === legacyFile ? `warn release-tag: read ${legacyFile}; move it to ${stateFile}, because the profile path is read for one more release only` : null;
  const expected = read(tagFile);
  return tag === expected ? [true, `${path} at ${tag}`, warning] : [false, `${path} is at ${tag ?? "no tag"}, ${tagFile} says ${expected}`, warning];
}

function claudePluginCacheCheck(env) {
  const expectedPluginDir = resolveExpectedClaudePluginDir(env, resolve(SHARED, ".."));
  const res = checkClaudePluginCache({ env, expectedPluginDir });
  return [res.ok, res.detail];
}

export function sharedCoreDriftWarning({ sharedCore, claudeSrc, env = process.env, sharedDir = SHARED } = {}) {
  const sharedCorePath = sharedCore || env.TEDY_SHARED_CORE || join(env.HOME || homedir(), ".agents", "shared-core.md");
  const validClaudeSrc = claudeSrc && existsSync(join(claudeSrc, ".claude-plugin", "plugin.json")) ? claudeSrc : null;
  const kitAgentCore = validClaudeSrc
    ? join(validClaudeSrc, "shared", "agent-core.md")
    : existsSync(join(sharedDir, "..", ".claude-plugin", "plugin.json"))
      ? join(sharedDir, "agent-core.md")
      : null;
  if (kitAgentCore && existsSync(sharedCorePath) && existsSync(kitAgentCore)) {
    if (readFileSync(sharedCorePath, "utf8") !== readFileSync(kitAgentCore, "utf8")) {
      return `shared-core: ${sharedCorePath} differs from ${kitAgentCore}; review drift and run tedy sync`;
    }
  }
  return null;
}

function doctor(dir, env = process.env) {
  const lines = [];
  let status = 0;
  const check = (name, [ok, detail, warning]) => {
    lines.push(`${ok ? "ok" : "fail"} ${name}: ${detail}`);
    if (warning) lines.push(warning);
    if (!ok) status = 1;
  };
  const relativeDir = env.TEDY_PROFILE_DIR && !isAbsolute(env.TEDY_PROFILE_DIR);
  check("profile-dir", relativeDir ? [false, `TEDY_PROFILE_DIR must be an absolute path, got ${env.TEDY_PROFILE_DIR}`] : [true, `${dir}${existsSync(dir) ? "" : " (missing)"}`]);
  if (!existsSync(join(dir, "config.json"))) check("config", [true, existsSync(join(dir, "rules.md")) ? "missing; rules.md exists, so every personal gate is on" : "missing, defaults apply (personal gates off)"]);
  else {
    try {
      const gates = loadConfig(dir).gates;
      const on = PERSONAL_GATES.filter((key) => gates[key]).map((key) => (gates[key] === "observe" ? `${key} (observe)` : key));
      check("config", [true, on.length ? `personal gates on: ${on.join(", ")}` : "personal gates off"]);
      if (JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).gates?.publishApproval === "answer") lines.push(OBSOLETE_ANSWER);
    } catch (error) {
      check("config", [false, `invalid: ${error.message}`]);
    }
  }
  check("claude-md-imports", claudeMdImports(env));
  const version = claudeVersion(env);
  check("claude-version", version);
  const explicitSettings = Boolean(env.TEDY_CLAUDE_SETTINGS);
  const settingsFile = env.TEDY_CLAUDE_SETTINGS || join(homedir(), ".claude", "settings.json");
  check("retired-ask-rules", retiredAskCheck(settingsFile, explicitSettings));
  check("grant-guard-rules", grantGuardRulesCheck(settingsFile, env, explicitSettings));
  check("env-template-rules", envTemplateRulesCheck(settingsFile, explicitSettings));
  check("settings-guard", settingsGuard(settingsFile, env));
  const ship = shipCommand(version[1], settingsFile, env, explicitSettings);
  if (ship) check("ship-command", ship);
  check("host-tools", hostTools(env));
  check("release-worktree", releaseWorktree(resolve(dir), env));
  const claudeSrc = resolveClaudeSource(undefined, env);
  check("claude-plugin-cache", claudePluginCacheCheck(env));
  const gemini = geminiDir(env);
  const t3Providers = t3ProvidersDir(env);
  if (existsSync(gemini) || Boolean(env.TEDY_AGY_VERSION)) {
    check("agy-version", agyVersion(env));
    check("agy-plugin", agyPluginCheck(gemini, env));
    check("agy-gemini-md", agyGeminiMdCheck(gemini, dir, env));
    check("agy-t3-links", agyT3LinksCheck(gemini, t3Providers));
    check("agy-settings-guard", agySettingsGuardCheck(gemini, t3Providers));
  }
  const codexDirs = activeCodexDirs(env);
  if (codexDirs.length || Boolean(env.TEDY_CODEX_VERSION)) {
    check("codex-version", codexVersion(env));
    codexDirs.forEach((cDir, idx) => {
      const suffix = idx === 0 ? "" : `(${basename(cDir)})`;
      check(`codex-plugin${suffix}`, codexPluginCheck(cDir));
      check(`codex-hooks${suffix}`, codexHooksCheck(cDir));
    });
  }
  const driftWarn = sharedCoreDriftWarning({ claudeSrc, env });
  if (driftWarn) lines.push(`warn ${driftWarn}`);
  const DOCTOR_CLAUDE_SECURITY_KINDS = new Set([
    "invalid-settings-json",
    "bypass-without-sandbox",
    "wildcard-bash-allow",
    "scoped-dangerous-bash-allow",
    "sandbox-unsandboxed-retry-open",
    "sandbox-broad-read-deny-globs",
    "sandbox-linux-deps-missing",
  ]);
  for (const f of auditClaudeSecurity(settingsFile, { env })) {
    if (DOCTOR_CLAUDE_SECURITY_KINDS.has(f.kind)) {
      lines.push(`warn claude-security [${f.kind}]: ${f.detail ?? f.rule ?? f.mode ?? f.path}`);
    }
  }
  for (const w of memoryHygieneWarnings(env)) lines.push(w);
  if (existsSync(join(dir, "rules.md"))) {
    const size = statSync(join(dir, "rules.md")).size;
    check("rules-size", [size <= RULES_BUDGET, `${size} bytes${size > RULES_BUDGET ? `, over ${RULES_BUDGET}` : ""}`]);
  }
  lines.push(existsSync(join(dir, "rules.md")) ? "rules: present" : "rules: missing; run profile.mjs init");
  const shadowed = overrides(dir);
  lines.push(`overrides: ${shadowed.length ? shadowed.join(", ") : "none"}`);
  for (const rel of shadowed) {
    if (!WIRED_OVERRIDE_PREFIXES.some((prefix) => rel.startsWith(prefix))) {
      lines.push(`warn override ${rel}: unwired — skills load bundled plugin/shared/${rel} directly instead of profile.mjs path`);
    }
  }
  try {
    for (const item of overrideStatus(shadowed, { dir, shared: SHARED })) lines.push(`${item.status === "ok" ? "ok" : "warn"} override ${item.path}: ${item.detail}`);
  } catch (error) {
    lines.push(`warn overrides.json: ${error.message}`);
  }
  const poolsFile = env.TEDY_RUNTIME_POOLS || join(dir, "runtime-pools.json");
  if (existsSync(poolsFile)) {
    try {
      const poolFindings = validatePoolsConfig(JSON.parse(readFileSync(poolsFile, "utf8")));
      for (const f of poolFindings) {
        if (f.status === "fail") check(`runtime-pools ${f.path}`, [false, f.detail]);
        else lines.push(`warn runtime-pools ${f.path}: ${f.detail}`);
      }
      if (!poolFindings.some((f) => f.status === "fail")) check("runtime-pools", [true, `${poolsFile}: ok`]);
    } catch (error) {
      check("runtime-pools", [false, `${poolsFile}: invalid JSON (${error.message})`]);
    }
  }
  const names = files(join(dir, "projects")).filter((rel) => !rel.includes("/") && !rel.startsWith("_") && rel !== "project-map.schema.json");
  const json = names.filter((rel) => rel.endsWith(".json")).length;
  const legacy = names.filter((rel) => rel.endsWith(".md") && !names.includes(`${rel.slice(0, -3)}.json`)).length;
  const maps = json + legacy;
  lines.push(`projects: ${maps} map${maps === 1 ? "" : "s"}${legacy ? ` (${legacy} legacy .md)` : ""}`);
  infraLines(dir, lines, check);
  process.stdout.write(`${lines.join("\n")}\n`);
  return status;
}

function infraLines(dir, lines, check) {
  const { file, infra, error } = readInfra(dir);
  if (!infra && !error) return lines.push("infra: none");
  if (error) return check("infra", [false, error]);
  const findings = validateInfra(infra);
  for (const finding of findings) {
    if (finding.status === "fail") check(`infra ${finding.path}`, [false, finding.detail]);
    else lines.push(`warn infra ${finding.path}: ${finding.detail}`);
  }
  if (findings.some((finding) => finding.status === "fail")) return;
  const count = (section) => Object.keys(infra[section] ?? {}).length;
  check("infra", [true, `${file}: ${[...Object.keys(packInfraSections()), "ssh", "aws"].map((section) => `${count(section)} ${section}`).join(", ")}, pass store ${infra.pass ? "set" : "unset"}`]);
  for (const warning of infraPathChecks(infra)) lines.push(`warn infra ${warning.path}: ${warning.detail}`);
  if (infra.$schema !== INFRA_SCHEMA_REF) lines.push(`warn infra format: no "$schema": "${INFRA_SCHEMA_REF}", so editors do not check infra.json`);
  const copy = join(dir, INFRA_SCHEMA_FILE);
  if (!existsSync(copy)) lines.push(`warn infra schema copy: ${copy} is missing; run \`project-map.mjs init-schema\` so editors check infra.json`);
  else if (readFileSync(copy, "utf8") !== readFileSync(join(SHARED, INFRA_SCHEMA_FILE), "utf8")) lines.push(`warn infra schema copy: ${copy} differs from the kit's; run \`project-map.mjs init-schema\``);
  else lines.push(`ok infra schema copy: ${copy} matches the kit's`);
}

const OBSOLETE_ANSWER = 'obsolete: gates.publishApproval "answer" is obsolete under ADR 0067; run profile.mjs publish-approval ask to drop it, remove retired kit ask and deny rules, and install grant-guard deny rules';

function publishApproval(dir, restore, settingsFile = CLAUDE_SETTINGS) {
  const file = join(dir, "config.json");
  const current = readSettings(settingsFile);
  const state = stateDir();
  const retiredDeny = retiredDenyRules(state).filter((rule) => current.deny.includes(rule)).length;
  const retiredAsk = RETIRED_ASK_RULES.filter((rule) => current.ask.includes(rule)).length;
  const requiredGrantDeny = grantDenyRules(state);
  const grantPresent = requiredGrantDeny.filter((rule) => current.deny.includes(rule)).length;
  if (!restore) {
    process.stdout.write(`publish approval: one-way doors held by gate-dispatch with [AP-<8hex>] grants (ADR 0067)\nretired kit ask rules in ${settingsFile}: ${retiredAsk}\ngrant guard deny rules in ${settingsFile}: ${grantPresent}/${requiredGrantDeny.length}\nretired deny rules in ${settingsFile}: ${retiredDeny}\n`);
    return 0;
  }
  if (!existsSync(file)) throw new Error(`${file} is missing; run profile.mjs init first`);
  loadConfig(dir);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const next = plannedPermissions(current, state);
  const lines = [];
  if (unchanged(current, next)) lines.push(`${settingsFile}: grant guard deny rules are present and no retired kit ask or deny rule is left, not written`);
  else {
    const { backup, removed, added } = writePermissions(settingsFile, current, next);
    lines.push(`${settingsFile}: installed ${added} grant guard deny rules, removed ${removed} retired rules; backup ${backup}`);
  }
  if (raw.gates && "publishApproval" in raw.gates) {
    const { publishApproval: dropped, ...gates } = raw.gates;
    writeFileSync(file, `${JSON.stringify({ ...raw, gates }, null, 2)}\n`);
    lines.push(`${file}: removed the obsolete gates.publishApproval "${dropped}"`);
  }
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}

const USAGE = "usage: profile.mjs <show|set <setting> <value>|path <relative-path>|doctor|antigravity-sync|init [noComments] [draftPrOnly]|publish-approval [ask|sync]|pin <path>|rebase <path> [keep-old|use-upstream|fork <new-path>]>";

export function rebaseReport(result) {
  if (result.status === "current") return `${result.rel}: no kit commit since its base; nothing to rebase`;
  if (result.status === "clean") return `clean: applied ${result.applied.length} kit commit${result.applied.length === 1 ? "" : "s"} to ${result.rel}: ${result.applied.join(", ")}`;
  const rel = result.rel;
  return [
    `conflict: ${rel} at kit ${result.at} ${result.subject}${result.applied.length ? `, after ${result.applied.join(", ")} applied cleanly` : ""}; ${result.remaining} more kit commit${result.remaining === 1 ? "" : "s"} after it`,
    `${result.file} now holds conflict markers. Resolve it one way:`,
    `- keep-old: profile.mjs rebase ${rel} keep-old restores your file as it was before this rebase and pins the kit file, skipping its changes`,
    `- use-upstream: profile.mjs rebase ${rel} use-upstream takes the kit file and pins it`,
    `- edit-overlay: edit ${result.file}, remove the markers, then run profile.mjs rebase ${rel} again for the commits left`,
    `- fork: profile.mjs rebase ${rel} fork <new-path> copies your pre-rebase file to a path no kit file shadows, then pick one of the others for ${rel}`,
  ].join("\n");
}

function overlay(command, arg, rest, dir) {
  const opts = { dir, shared: SHARED, stateDir: STATE_DIR };
  if (command === "pin") {
    const base = pinOverride(arg, opts);
    return `pinned ${base.rel} to the kit file ${base.blob.slice(0, 7)}${base.commit ? ` at kit commit ${base.commit.slice(0, 7)}` : ", outside a git checkout"}`;
  }
  if (!rest.length) return rebaseReport(rebaseOverride(arg, opts));
  return resolveRebase(arg, rest[0], rest[1], opts);
}

function main([command, arg, ...rest]) {
  const dir = profileDir();
  if (command === "doctor") return doctor(dir);
  if (command === "antigravity-sync" && arg === undefined) {
    try {
      const synced = syncAntigravity({ profile: dir });
      process.stdout.write(`plugin: ${synced.pluginDir}\ngemini-md: ${synced.geminiMd}\nt3-providers: ${synced.linkedProviders.join(", ") || "none"}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
  }
  if (command === "show" && arg === undefined) {
    process.stdout.write(`${showConfig(dir)}\n`);
    return 0;
  }
  if (command === "set" && arg && rest.length === 1) {
    try {
      const { key, before, after } = setConfig(dir, arg, rest[0]);
      process.stdout.write(`${key}: ${JSON.stringify(before)} -> ${JSON.stringify(after)} in ${join(dir, "config.json")}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
  }
  if (command === "publish-approval" && arg === "answer" && !rest.length) {
    process.stderr.write(`publish-approval answer is gone (ADR 0022, ADR 0067); nothing was written. Run profile.mjs publish-approval ask to sync grant-guard deny rules and remove retired kit ask rules.\n`);
    return 2;
  }
  if (command === "publish-approval" && !rest.length && (arg === undefined || arg === "ask" || arg === "sync")) {
    try {
      return publishApproval(dir, arg === "ask" || arg === "sync");
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
  }
  if (command === "init") {
    const conventions = [arg, ...rest].filter((key) => key !== undefined);
    if (!conventions.every((key) => CONVENTION_GATES.includes(key))) {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
    const { created, kept } = initProfile(dir, conventions);
    process.stdout.write(`profile: ${dir}\ncreated: ${created.join(", ") || "nothing"}\nkept: ${kept.join(", ") || "nothing"}\n`);
    return 0;
  }
  if ((command === "pin" && arg && !rest.length) || (command === "rebase" && arg && rest.length <= (rest[0] === "fork" ? 2 : 1))) {
    try {
      process.stdout.write(`${overlay(command, arg, rest, dir)}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
  }
  if (command === "path" && arg) {
    try {
      process.stdout.write(`${resolveShared(arg, dir)}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
  }
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

export function run() {
  exitAfterOutput(main(process.argv.slice(2)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
