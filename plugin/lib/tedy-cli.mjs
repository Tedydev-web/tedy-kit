import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { geminiDir, releaseDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { checkAntigravityPlugin, compileRulesForAgy, precheckAntigravityTarget, resolveClaudeSource, syncAntigravity } from "./antigravity-build.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { realOsHome, runEnvSafeCli } from "./env-safe.mjs";
import { activeCodexDirs, auditHostSecurity, checkClaudePluginCache, claudeConfigDir, cleanHostClutter, collectEffectiveConfig, compileRulesForCodex, formatEffectiveConfigText, isManagedCodexHookCommand, precheckAllHostTargets, resolveExpectedClaudePluginDir, runCodexHookCli, saveTargetHashes, syncClaudePluginCache, syncCodex, uninstallHostTargets, verifyTargetSync } from "./host-sync.mjs";
import { resolveDefaultKbRepo, runKbCli } from "./kb-search.mjs";
import { collectPendingSummary, formatPendingSummary } from "./pending.mjs";
import { CONVENTION_GATES, initProfile, loadConfig, profileDir, sharedCoreDriftWarning } from "./profile.mjs";
import { resolveMap } from "./project-map.mjs";
import { CLAUDE_SETTINGS, plannedPermissions, readSettings, unchanged, writePermissions } from "./publish-approval-settings.mjs";
import { runSessionCli } from "./session-search.mjs";
import { runRuntimeBrokerCli } from "./runtime-broker.mjs";
import { stateDir } from "./state-dir.mjs";

const expandHome = (p) => String(p ?? "").replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir());

const PLUGIN_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));

const HELP_TEXT = [
  "usage: tedy <command> [options]",
  "",
  "Lifecycle & Host Control:",
  "  init [noComments] [draftPrOnly] [--dry-run] [--json]  Bootstrap profile, rules, grants guard, and Antigravity when it is installed",
  "  sync [--check] [--json]                 Verify or repair SHA256 target state across Claude, Antigravity, and Codex",
  "  config explain [cwd] [--json]           Show effective merged global, project, override, and host settings",
  "  doctor [--security] [--json]            Run multi-host health & optional host-security/clutter audit",
  "  compat [--check] [--all] [--json]       Verify Claude Code & Antigravity runtime compatibility stamps",
  "  clean-host [--apply] [--include-ak]     Quarantine duplicate skill symlinks & retired MCP entries",
  "  uninstall [--dry-run] [--json]          Remove deployed host bundles/links (keeps profile intact)",
  "  release [--check] [--rollback] <vX.Y.Z> Smoke-test, tag, push, and sync live release",
  "",
  "Knowledge, Graph & Research:",
  "  kb <search|agenda|get|stats|rebuild>    Instant node:sqlite FTS5 BM25 search across cards/notes/ADRs",
  "  session <search|around|recap|recent|stats> ... Search or zero-LLM recap past Claude Code & Antigravity sessions",
  "  adr <id|path|topic> [--json]            Query ADR authority, lineage, and file overlaps",
  "  impact <path|id> [--json]               Query cross-layer ESM + Markdown/CLI blast radius",
  "  inspect [--topic <q>] [--json]          Inspect component budgets, TTL staleness, and gate friction",
  "  check [--json]                          Verify manifest, kit-graph, living specs, and ADR symmetry",
  "  graph-write [--repo <dir>]              Regenerate deterministic docs/kit-graph.json",
  "  mcp-pin <record|check> <server> <tools.json>   Compare a complete MCP tool list to its first snapshot",
  "  map-html <out.html> [--t3-inline] [--repo <dir>]  Render interactive zero-dep HTML architecture explorer",
  "  audit [--seed <n>] [--runs <n>] [--json] Run fuzzing, coding-agent red-team, gate mutations, and kill telemetry",
  "  trace-slice [--days <n>] [--json]       Raw gate-log & approval-load slice without LLM compression",
  "  sweep --topic <q> [--domain <d>]        Run multi-channel prior-art discovery sweep (or: sweep subtitle <url>)",
  "  studio <cockpit|canvas|risk-map|reply> ...    Generate reports or adaptive replies",
  "",
  "Daily Workflow & Continuity:",
  "  status [--all] [--offline] [--json]     Show actionable pending drafts, dirty worktrees, and scheduled items",
  "  handoff <create|check|list> ...         Create or validate structured 5-section session handoffs",
  "  env <inspect|clip|run|set> ...          Inspect .env safely, copy dev/staging secrets to clipboard, blind-run tests, or blind-set local keys",
  "  runtime <ps|pools|device|claim|heartbeat|release|stop|reap>  Coordinate device sessions and server ports",
  "  outbox [summary|list|clear|stage]       Inspect or stage [AP-<8hex>] one-way action grants",
  "  undo [list|pop]                         Inspect or revert recorded reversible actions",
  "  map <resolve|get|doctor|...>            Query or validate central project maps",
  "  domain-check [--base <r>] [--head <r>]  Run deterministic domain & topology diff hazard scanner",
  "  ui-check <url|file.html> | --session <name> Audit live DOM overflow, cut text, tap targets, and oklch contrast",
  "  digest                                  Generate weekly engineering & kit outcome digest",
  "  help [--live] [--json]                  Show CLI usage or read-only live profile, map, and skill state",
].join("\n");

const FAIL_CLOSED_GATES = Object.freeze({
  noComments: true,
  draftPrOnly: true,
  ghWrites: true,
  publishQuote: true,
});

export function buildLiveHelpSnapshot({ cwd = process.cwd(), env = process.env } = {}) {
  const prof = profileDir(env);
  const configPath = join(prof, "config.json");
  const hasConfig = existsSync(configPath);
  const hasRules = existsSync(join(prof, "rules.md"));
  const initialized = hasConfig || hasRules;
  let config = null;
  let configError = null;
  let failClosed = false;
  if (!hasConfig && hasRules) {
    failClosed = true;
    configError = "config.json missing alongside rules.md; hooks fail closed to strict/all-gates-on";
  } else {
    try {
      config = loadConfig(prof);
    } catch (err) {
      failClosed = true;
      configError = err.message;
    }
  }
  let resolved = null;
  let mapError = null;
  try {
    resolved = resolveMap(cwd, join(prof, "projects"));
  } catch (err) {
    mapError = err.message;
  }
  const skillsRoot = join(PLUGIN_DIR, "skills");
  const skills = existsSync(skillsRoot)
    ? readdirSync(skillsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(skillsRoot, d.name, "SKILL.md")))
        .map((d) => {
          const text = readFileSync(join(skillsRoot, d.name, "SKILL.md"), "utf8");
          const desc = text.match(/^description:\s*(.+)$/m)?.[1]?.trim() ?? "";
          const argHint = text.match(/^argument-hint:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, "").trim() ?? "";
          return { id: d.name, argumentHint: argHint, description: desc };
        })
        .sort((a, b) => a.id.localeCompare(b.id))
    : [];
  return {
    version: readPluginVersion(),
    profile: {
      dir: prof,
      initialized,
      chatLanguage: config?.language?.chat ?? "en",
      approvalMode: failClosed ? "strict" : config?.gates?.approvals ?? "standard",
      gates: failClosed
        ? { ...FAIL_CLOSED_GATES }
        : {
            noComments: config.gates.noComments,
            draftPrOnly: config.gates.draftPrOnly,
            ghWrites: config.gates.ghWrites,
            publishQuote: config.gates.publishQuote,
          },
      failClosed,
      ...(configError ? { configError } : {}),
    },
    projectMap: resolved
      ? {
          found: true,
          name: resolved.map?.name ?? basename(resolved.file).replace(/\.(?:json|md)$/, ""),
          file: resolved.file,
          reposCount: Array.isArray(resolved.map?.repos) ? resolved.map.repos.length : Array.isArray(resolved.map?.paths) ? resolved.map.paths.length : 0,
          tracker: resolved.map?.tracker?.type ?? "none",
          domainProfile: resolved.map?.domain_profile ?? "web2",
          topology: resolved.map?.topology ?? "feature-owner",
        }
      : { found: false, cwd, ...(mapError ? { error: mapError } : {}) },
    skills,
  };
}

function formatLiveHelpText(snap) {
  const isAgy = snap.skills.some((s) => s.id.startsWith("tedy-"));
  const setupCmd = isAgy ? "/tedy-setup" : "/tedy:setup";
  const lines = [
    `tedy-kit v${snap.version} (read-only live help snapshot)`,
    `Profile: ${snap.profile.initialized ? "initialized" : "uninitialized"} (${snap.profile.dir})`,
  ];
  const gateSummary = Object.entries(snap.profile.gates ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
  if (snap.profile.configError) {
    lines.push(`Config: fail-closed (${snap.profile.configError})`);
  }
  lines.push(`Settings: chat=${snap.profile.chatLanguage}, approvals=${snap.profile.approvalMode}, gates=[${gateSummary}]`);
  lines.push(
    snap.projectMap.found
      ? `Project map: ${snap.projectMap.name} (repos=${snap.projectMap.reposCount}, tracker=${snap.projectMap.tracker}, domain=${snap.projectMap.domainProfile}, topology=${snap.projectMap.topology})`
      : snap.projectMap.error
        ? `Project map: unreadable (${snap.projectMap.error})`
        : `Project map: none covering ${snap.projectMap.cwd} (run ${setupCmd})`,
  );
  lines.push(`Skills (${snap.skills.length}): ${snap.skills.map((s) => (s.id.startsWith("tedy-") ? `/${s.id}` : `/tedy:${s.id}`)).join(", ")}`);
  return lines.join("\n");
}

function canonicalSourceOrUndefined() {
  return existsSync(join(PLUGIN_DIR, ".claude-plugin", "plugin.json")) ? PLUGIN_DIR : undefined;
}

function readPluginVersion() {
  const candidates = [
    join(PLUGIN_DIR, ".claude-plugin", "plugin.json"),
    join(PLUGIN_DIR, ".codex-plugin", "plugin.json"),
    join(PLUGIN_DIR, "plugin.json"),
  ];
  const target = candidates.find((p) => existsSync(p)) ?? candidates[2];
  return JSON.parse(readFileSync(target, "utf8")).version;
}

function delegateScript(scriptName, args, env = process.env) {
  const scriptPath = join(PLUGIN_DIR, "scripts", scriptName);
  const res = spawnSync(process.execPath, [scriptPath, ...args], { stdio: "inherit", env });
  return res.status ?? 1;
}

const sharedCoreFile = (env) => env.TEDY_SHARED_CORE || join(env.HOME || homedir(), ".agents", "shared-core.md");

function importsInitSet(claudeMd, env) {
  const own = [sharedCoreFile(env), join(profileDir(env), "rules.md")].map((path) => resolve(path));
  const setByInit = (line) =>
    [...line.matchAll(/(?<!\S)@(\S+)/g)].some(([, named]) => {
      const file = resolve(dirname(claudeMd), expandHome(named));
      return existsSync(file) && (own.includes(file) || /[\\/]shared[\\/]agent-core\.md$/.test(file));
    });
  try {
    return { stillImported: readFileSync(claudeMd, "utf8").split("\n").map((line) => line.trim()).filter(setByInit) };
  } catch (error) {
    return error.code === "ENOENT" ? { stillImported: [] } : { stillImported: [], claudeMdUnread: error.message };
  }
}

function antigravityFolders({ gemini, t3Providers }) {
  const entries = existsSync(t3Providers) ? readdirSync(t3Providers, { withFileTypes: true }) : [];
  const providers = entries.filter((entry) => entry.isDirectory()).map((entry) => join(t3Providers, entry.name));
  return existsSync(gemini) || providers.length ? [gemini, ...providers] : [];
}

const indented = (items) => items.map((item) => `  ${item}\n`).join("");

const setUpIn = (folders) => (folders.length ? `Set up in: ${folders.join(", ")}\n` : "");

const syncInstalledAntigravity = (options) => (antigravityFolders(options).length ? syncAntigravity(options) : { skipped: true, linkedProviders: [] });

const opens = (verb, file, open) => () => {
  try {
    open(file);
    return { ok: true };
  } catch (error) {
    return { ok: false, errors: [`cannot ${verb} ${file}: ${error.message}`] };
  }
};

const checksBeforeWriting = (options, { read, write = [] }) => [
  ...write.filter((file) => existsSync(file)).map((file) => opens("change", file, () => closeSync(openSync(file, "r+")))),
  ...(antigravityFolders(options).length ? [() => precheckAntigravityTarget(options)] : read.filter((file) => existsSync(file)).map((file) => opens("read", file, readFileSync))),
];

const whereIs = (path) => (existsSync(path) ? realpathSync(path) : join(whereIs(dirname(path)), basename(path)));

export function inAnotherHome(paths, env, account = realOsHome(), temporary = tmpdir()) {
  const [real, home, scratch] = [account, env.HOME || homedir(), temporary].map((path) => whereIs(resolve(path)));
  const within = (dir, path) => path === dir || path.startsWith(dir + sep);
  return [...new Set(paths)].filter((path) => {
    const place = whereIs(resolve(path));
    return within(real, place) && !within(home, place) && (within(scratch, real) || !within(scratch, place));
  });
}

function changesAnotherHome(cmd, paths, { env, json }) {
  const outside = inAnotherHome(paths, env);
  if (!outside.length) return false;
  const named = outside.map((path) => (whereIs(resolve(path)) === resolve(path) ? path : `${path} (${whereIs(resolve(path))})`));
  const error = `HOME is "${env.HOME}", but this would change ${named.join(", ")} in the home of this account. Set HOME back, or take away what leads there: a variable (T3CODE_HOME, CODEX_HOME, CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME, XDG_STATE_HOME or TEDY_*) or a T3 Code settings.json that names it. Nothing was changed.`;
  if (json) process.stdout.write(`${JSON.stringify({ ok: false, errors: [error] }, null, 2)}\n`);
  else process.stderr.write(`tedy ${cmd}: ${error}\n`);
  return true;
}

function claudeCacheToUpdate(env, expectedPluginDir) {
  const cache = checkClaudePluginCache({ env, expectedPluginDir, expectedVersion: expectedPluginDir ? undefined : readPluginVersion() });
  return cache.status === "stale" ? [join(claudeConfigDir(env), "plugins")] : [];
}

function updateClaudeMdImports(claudeMd, canonicalCore, rulesPath) {
  mkdirSync(dirname(claudeMd), { recursive: true });
  const raw = existsSync(claudeMd) ? readFileSync(claudeMd, "utf8") : "";
  const lines = raw ? raw.replace(/\n$/, "").split("\n") : [];
  const coreImportRe = /^@(\S*(?:shared-core|agent-core)\.md)\s*$/;
  const rulesImportRe = /^@(\S*\/rules\.md)\s*$/;

  let sawValidCore = false;
  let sawValidRules = false;
  const updated = lines.map((line) => {
    const cm = coreImportRe.exec(line.trim());
    if (cm) {
      if (existsSync(expandHome(cm[1]))) {
        sawValidCore = true;
        return line;
      }
      sawValidCore = true;
      return `@${canonicalCore}`;
    }
    const rm = rulesImportRe.exec(line.trim());
    if (rm) {
      if (existsSync(expandHome(rm[1]))) {
        sawValidRules = true;
        return line;
      }
      sawValidRules = true;
      return `@${rulesPath}`;
    }
    return line;
  });
  if (!sawValidCore) updated.unshift(`@${canonicalCore}`);
  if (!sawValidRules) updated.push(`@${rulesPath}`);
  writeFileSync(claudeMd, `${updated.join("\n")}\n`, "utf8");
}

function computeSourceProblems({ srcDir, gemini, t3Providers, codex, profile, sharedCore, env = process.env }) {
  const problems = [];
  const antigravityHere = antigravityFolders({ gemini, t3Providers }).length > 0;
  const pluginTarget = join(resolve(gemini), "config", "plugins", "tedy");
  if (antigravityHere && !existsSync(pluginTarget)) problems.push("source-drift:antigravity plugin bundle missing (run tedy sync)");
  if (srcDir && existsSync(join(srcDir, ".claude-plugin", "plugin.json")) && existsSync(pluginTarget)) {
    const bundleProblems = checkAntigravityPlugin(pluginTarget, { sourceDir: srcDir });
    for (const p of bundleProblems) problems.push(`source-drift:${p}`);
  }
  const home = env.HOME || homedir();
  const portablePlugin = pluginTarget.startsWith(`${home}/`) ? `~/${pluginTarget.slice(home.length + 1)}` : pluginTarget;
  const rulesFile = join(profile, "rules.md");
  const compiledRulesFile = join(resolve(gemini), "tedy-rules.agy.md");
  if (existsSync(rulesFile) && existsSync(compiledRulesFile)) {
    const expectedCompiled = compileRulesForAgy(readFileSync(rulesFile, "utf8"), portablePlugin);
    if (readFileSync(compiledRulesFile, "utf8") !== expectedCompiled) {
      problems.push("source-drift:tedy-rules.agy.md differs from profile/rules.md");
    }
  }
  const compiledCoreFile = join(resolve(gemini), "shared-core.agy.md");
  if (sharedCore && existsSync(sharedCore) && antigravityHere) {
    const expectedCore = compileRulesForAgy(readFileSync(sharedCore, "utf8"), portablePlugin);
    if (!existsSync(compiledCoreFile) || readFileSync(compiledCoreFile, "utf8") !== expectedCore) {
      problems.push("source-drift:shared-core.agy.md differs from shared-core.md");
    }
  }
  const codexList = Array.isArray(codex) ? codex : codex ? [codex] : [];
  for (const cDirRaw of codexList) {
    const cDir = resolve(cDirRaw);
    const label = codexList.length > 1 ? `codex(${basename(cDir)})` : "codex";
    const codexPlugin = join(cDir, "plugins", "tedy");
    const codexManifest = join(codexPlugin, ".codex-plugin", "plugin.json");
    if (!existsSync(codexManifest)) {
      problems.push(`source-drift:${label} plugin bundle missing (run tedy sync)`);
    } else if (srcDir && existsSync(join(srcDir, ".claude-plugin", "plugin.json"))) {
      try {
        const expectedVer = JSON.parse(readFileSync(join(srcDir, ".claude-plugin", "plugin.json"), "utf8")).version;
        const actualVer = JSON.parse(readFileSync(codexManifest, "utf8")).version;
        if (expectedVer && actualVer !== expectedVer) {
          problems.push(`source-drift:${label} plugin version ${actualVer} differs from source ${expectedVer}`);
        }
      } catch {
        problems.push(`source-drift:${label} plugin manifest unreadable`);
      }
    }
    const codexRulesFile = join(cDir, "tedy-rules.codex.md");
    if (existsSync(rulesFile)) {
      const expectedCodexRules = compileRulesForCodex(readFileSync(rulesFile, "utf8"), codexPlugin);
      if (!existsSync(codexRulesFile) || readFileSync(codexRulesFile, "utf8") !== expectedCodexRules) {
        problems.push(`source-drift:${label} tedy-rules.codex.md differs from profile/rules.md`);
      }
    }
    const codexHooksFile = join(cDir, "hooks.json");
    if (!existsSync(codexHooksFile)) {
      problems.push(`source-drift:${label} hooks.json missing (run tedy sync)`);
    } else {
      try {
        const parsedHooks = JSON.parse(readFileSync(codexHooksFile, "utf8"));
        const pre = Array.isArray(parsedHooks?.hooks?.PreToolUse) ? parsedHooks.hooks.PreToolUse : [];
        const wired = pre.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isManagedCodexHookCommand(h?.command)));
        if (!wired) problems.push(`source-drift:${label} hooks.json missing tedy PreToolUse hook`);
      } catch {
        problems.push(`source-drift:${label} hooks.json is not valid JSON`);
      }
    }
  }
  const expectedPluginDir = resolveExpectedClaudePluginDir(env, srcDir);
  const claudeCache = checkClaudePluginCache({
    env,
    expectedPluginDir,
    expectedVersion: expectedPluginDir ? undefined : readPluginVersion(),
  });
  if (!claudeCache.ok) problems.push(`source-drift:claude-plugin-cache ${claudeCache.detail}`);
  return problems;
}

function computeSyncWarnings({ srcDir, sharedCore, env = process.env }) {
  const expectedPluginDir = resolveExpectedClaudePluginDir(env, srcDir);
  const warning = sharedCoreDriftWarning({ sharedCore, claudeSrc: expectedPluginDir ?? srcDir, env });
  return warning ? [warning] : [];
}

function runInit(args, env = process.env) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write("usage: tedy init [noComments] [draftPrOnly] [--dry-run] [--json]\n");
    return 0;
  }
  const teamRules = [...new Set(args.filter((arg) => !arg.startsWith("-")))];
  const unknown = teamRules.filter((rule) => !CONVENTION_GATES.includes(rule));
  if (unknown.length) {
    process.stderr.write(`tedy init: ${unknown.join(", ")} is not a team rule; it takes ${CONVENTION_GATES.join(" and ")}\n`);
    return 2;
  }
  const dryRun = args.includes("--dry-run");
  const json = args.includes("--json");
  const profile = profileDir(env);
  const state = stateDir(env);
  const gemini = geminiDir(env);
  const t3Providers = t3ProvidersDir(env);
  const claudeSettings = env.TEDY_CLAUDE_SETTINGS || CLAUDE_SETTINGS;
  const claudeMd = env.TEDY_CLAUDE_MD || join(homedir(), ".claude", "CLAUDE.md");
  const sharedCore = sharedCoreFile(env);
  const codexRoots = activeCodexDirs(env);
  const folders = [...antigravityFolders({ gemini, t3Providers }), ...codexRoots];
  const srcDir = canonicalSourceOrUndefined() ?? resolveClaudeSource(undefined, env);
  const expectedPluginDir = resolveExpectedClaudePluginDir(env, srcDir);
  if (changesAnotherHome("init", [...folders, state, profile, claudeSettings, claudeMd, ...claudeCacheToUpdate(env, expectedPluginDir)], { env, json })) return 2;
  const precheck = precheckAllHostTargets({
    sourceDir: srcDir,
    gemini,
    codex: codexRoots,
    claudeSettings,
    env,
    expectedPluginDir,
    extraChecks: checksBeforeWriting(
      { sourceDir: srcDir, gemini, t3Providers, profile, sharedCoreFile: sharedCore, includeDefaultRulesTemplate: true, env },
      { read: [sharedCore, join(profile, "rules.md")], write: [claudeMd] },
    ),
  });
  if (!precheck.ok) {
    const failPayload = { ok: false, precheckFailed: true, errors: precheck.errors };
    if (json) process.stdout.write(`${JSON.stringify(failPayload, null, 2)}\n`);
    else for (const err of precheck.errors) process.stderr.write(`tedy init precheck failed: ${err}\n`);
    return 1;
  }
  if (dryRun) {
    const plan = { dryRun: true, profile, state, folders, claudeSettings, claudeMd };
    if (json) process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    else process.stdout.write(`tedy init (dry-run): profile=${profile}\n${folders.length ? `Would set up: ${folders.join(", ")}` : "No other host found here"}\n`);
    return 0;
  }

  const profResult = initProfile(profile, teamRules);
  const denylist = join(profile, "public-denylist.txt");
  if (!existsSync(denylist)) {
    writeFileSync(denylist, "", "utf8");
    profResult.created.push("public-denylist.txt");
  }

  mkdirSync(dirname(claudeSettings), { recursive: true });
  if (!existsSync(claudeSettings)) writeFileSync(claudeSettings, "{}\n", "utf8");
  const currentPerms = readSettings(claudeSettings);
  const nextPerms = plannedPermissions(currentPerms, state);
  if (!unchanged(currentPerms, nextPerms)) writePermissions(claudeSettings, currentPerms, nextPerms);

  const canonicalCore = existsSync(sharedCore) ? sharedCore : join(srcDir ?? PLUGIN_DIR, "shared", "agent-core.md");
  updateClaudeMdImports(claudeMd, canonicalCore, join(profile, "rules.md"));

  const agy = syncInstalledAntigravity({ sourceDir: srcDir, gemini, t3Providers, profile, sharedCoreFile: sharedCore, env });
  const codexSynced = codexRoots.map((codexRoot) =>
    syncCodex({ sourceDir: srcDir, codex: codexRoot, profile, sharedCoreFile: sharedCore, env }),
  );
  const hashSnap = saveTargetHashes(state, { gemini, t3Providers, codex: codexRoots.length ? codexRoots : undefined });
  const claudeCache = syncClaudePluginCache({
    env,
    expectedPluginDir,
    expectedVersion: expectedPluginDir ? undefined : readPluginVersion(),
  });
  const payload = {
    ok: claudeCache.ok,
    version: readPluginVersion(),
    profile: profResult,
    antigravity: agy,
    ...(codexSynced.length === 1 ? { codex: codexSynced[0] } : codexSynced.length > 1 ? { codex: codexSynced[0], codexTargets: codexSynced } : {}),
    targetHashes: hashSnap,
    claudePluginCache: {
      ok: claudeCache.ok,
      skipped: claudeCache.skipped,
      reason: claudeCache.reason,
      updated: claudeCache.updated,
      warnings: claudeCache.warnings,
    },
  };
  if (json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  else {
    process.stdout.write(`tedy init: bootstrapped profile (${profile}), ${agy.skipped ? "" : `synced Antigravity (${agy.linkedProviders.length} T3 providers), `}hashed ${hashSnap.fileCount} files\n${setUpIn(folders)}`);
    if (agy.skipped) process.stdout.write("Antigravity: not found here, left alone (run tedy init again once it is installed)\n");
    const madeConfig = profResult.created.includes("config.json");
    const off = madeConfig ? CONVENTION_GATES.filter((rule) => !teamRules.includes(rule)) : [];
    const howTo = `gates.<name> in ${join(profile, "config.json")} turns one on`;
    if (off.length) process.stdout.write(`Team rules off: ${off.join(", ")} (${howTo})\n`);
    if (!madeConfig && teamRules.length) process.stdout.write(`The config.json that was there is kept, so ${teamRules.join(" and ")} did not change (${howTo})\n`);
    for (const warning of claudeCache.warnings) process.stdout.write(`warn claude-plugin-cache: ${warning}\n`);
  }
  return claudeCache.ok ? 0 : 1;
}

function runSync(args, env = process.env) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write("usage: tedy sync [--check] [--json]\n");
    return 0;
  }
  const checkOnly = args.includes("--check");
  const json = args.includes("--json");
  const profile = profileDir(env);
  const state = stateDir(env);
  const gemini = geminiDir(env);
  const t3Providers = t3ProvidersDir(env);
  const codexRoots = activeCodexDirs(env);
  const sharedCore = sharedCoreFile(env);
  const srcDir = canonicalSourceOrUndefined() ?? resolveClaudeSource(undefined, env);

  if (checkOnly) {
    const sourceProblems = computeSourceProblems({ srcDir, gemini, t3Providers, codex: codexRoots.length ? codexRoots : undefined, profile, sharedCore, env });
    const res = verifyTargetSync({ state, gemini, t3Providers, codex: codexRoots.length ? codexRoots : undefined, sourceProblems });
    const warnings = computeSyncWarnings({ srcDir, sharedCore, env });
    const checkPayload = { ...res, warnings };
    const issues = [...res.drifted, ...res.unlinkedProviders.map((name) => `unlinked T3 provider: ${name}`)];
    if (json) process.stdout.write(`${JSON.stringify(checkPayload, null, 2)}\n`);
    else {
      if (res.ok) process.stdout.write("tedy sync --check: ok (0 drifted files, 0 unlinked T3 providers)\n");
      else process.stdout.write(`tedy sync --check: drift detected (${res.drifted.length} issue(s), ${res.unlinkedProviders.length} unlinked provider(s))\n${indented(issues.slice(0, 5))}${issues.length > 5 ? `  and ${issues.length - 5} more, see --json\n` : ""}`);
      for (const warning of warnings) process.stdout.write(`warn ${warning}\n`);
    }
    return res.ok ? 0 : 1;
  }

  const claudeSettings = env.TEDY_CLAUDE_SETTINGS || CLAUDE_SETTINGS;
  const expectedPluginDir = resolveExpectedClaudePluginDir(env, srcDir);
  const folders = [...antigravityFolders({ gemini, t3Providers }), ...codexRoots];
  if (changesAnotherHome("sync", [...folders, state, ...claudeCacheToUpdate(env, expectedPluginDir)], { env, json })) return 2;
  const precheck = precheckAllHostTargets({
    sourceDir: srcDir,
    gemini,
    codex: codexRoots,
    claudeSettings,
    env,
    expectedPluginDir,
    extraChecks: checksBeforeWriting({ sourceDir: srcDir, gemini, t3Providers, profile, sharedCoreFile: sharedCore, env }, { read: [sharedCore, join(profile, "rules.md")] }),
  });
  if (!precheck.ok) {
    const failPayload = { ok: false, precheckFailed: true, errors: precheck.errors };
    if (json) process.stdout.write(`${JSON.stringify(failPayload, null, 2)}\n`);
    else for (const err of precheck.errors) process.stderr.write(`tedy sync precheck failed: ${err}\n`);
    return 1;
  }

  const agy = syncInstalledAntigravity({ sourceDir: srcDir, gemini, t3Providers, profile, sharedCoreFile: sharedCore, env });
  const codexSynced = codexRoots.map((codexRoot) =>
    syncCodex({ sourceDir: srcDir, codex: codexRoot, profile, sharedCoreFile: sharedCore, env }),
  );
  const hashSnap = saveTargetHashes(state, { gemini, t3Providers, codex: codexRoots.length ? codexRoots : undefined });
  const claudeCache = syncClaudePluginCache({
    env,
    expectedPluginDir,
    expectedVersion: expectedPluginDir ? undefined : readPluginVersion(),
  });
  const syncWarnings = computeSyncWarnings({ srcDir, sharedCore, env });
  const payload = {
    ok: claudeCache.ok,
    pluginDir: agy.pluginDir,
    linkedProviders: agy.linkedProviders,
    ...(codexSynced.length === 1 ? { codex: codexSynced[0] } : codexSynced.length > 1 ? { codex: codexSynced[0], codexTargets: codexSynced } : {}),
    hashedFiles: hashSnap.fileCount,
    warnings: syncWarnings,
    claudePluginCache: {
      ok: claudeCache.ok,
      skipped: claudeCache.skipped,
      reason: claudeCache.reason,
      updated: claudeCache.updated,
      warnings: claudeCache.warnings,
    },
  };
  if (json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  else {
    const cacheNote = claudeCache.skipped ? "" : claudeCache.ok ? `, synced Claude cache (${claudeCache.updated.length})` : `, Claude cache drift remains`;
    const codexNote =
      codexSynced.length === 1
        ? `, synced Codex (${codexSynced[0].skillsLinked.length} skills)`
        : codexSynced.length > 1
          ? `, synced Codex (${codexSynced.length} homes, ${codexSynced[0].skillsLinked.length} skills)`
          : "";
    process.stdout.write(`tedy sync: repaired & hashed ${hashSnap.fileCount} files (${agy.linkedProviders.length} T3 providers${codexNote}${cacheNote})\n${setUpIn(folders)}`);
    for (const warning of claudeCache.warnings) process.stdout.write(`warn claude-plugin-cache: ${warning}\n`);
    for (const warning of syncWarnings) process.stdout.write(`warn ${warning}\n`);
  }
  return claudeCache.ok ? 0 : 1;
}

function runDoctor(args, env = process.env) {
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write("usage: tedy doctor [--security] [--json]\n");
    return 0;
  }
  const json = args.includes("--json");
  const security = args.includes("--security");
  const profDir = profileDir(env);
  const initialized = existsSync(join(profDir, "config.json")) || existsSync(join(profDir, "rules.md"));
  const profScript = join(PLUGIN_DIR, "scripts", "profile.mjs");
  const profRun = spawnSync(process.execPath, [profScript, "doctor"], { encoding: "utf8", env });
  const lines = `${profRun.stdout ?? ""}${profRun.stderr ?? ""}`.trim().split("\n").filter(Boolean);
  const securityFindings = security
    ? auditHostSecurity({
        gemini: geminiDir(env),
        t3Providers: t3ProvidersDir(env),
        claudeSettings: env.TEDY_CLAUDE_SETTINGS || CLAUDE_SETTINGS,
        env,
      })
    : [];
  const ok = profRun.status === 0;
  const state = initialized ? (ok ? "ready" : "degraded") : "uninitialized";
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok, initialized, state, ...(initialized ? {} : { hint: "run tedy init" }), lines, ...(security ? { securityFindings } : {}) }, null, 2)}\n`);
    return ok ? 0 : 1;
  }
  if (!initialized) process.stdout.write("status: uninitialized — run tedy init\n");
  process.stdout.write(`${lines.join("\n")}\n`);
  if (security) {
    if (!securityFindings.length) process.stdout.write("ok host-security: 0 duplicate symlinks, retired MCPs, or rogue hooks\n");
    else {
      for (const f of securityFindings) {
        const extraVal = f.detail ?? f.rule ?? f.mode ?? f.server ?? f.event ?? (f.count ? `${f.count} items` : "");
        process.stdout.write(`warn host-security [${f.kind}]: ${f.path}${extraVal ? ` (${extraVal})` : ""}\n`);
      }
    }
  }
  return ok ? 0 : 1;
}

export function runTedyCli(argv = process.argv.slice(2), env = process.env) {
  if (!argv.length || argv[0] === "--help" || argv[0] === "-h") {
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  const [cmd, ...rest] = argv;
  if (cmd === "help") {
    if (rest.some((a) => !["--live", "--json", "--help", "-h"].includes(a))) {
      process.stderr.write("usage: tedy help [--live] [--json]\n");
      return 2;
    }
    if (rest.includes("--help") || rest.includes("-h")) {
      process.stdout.write("usage: tedy help [--live] [--json]\n");
      return 0;
    }
    if (rest.includes("--live")) {
      const snap = buildLiveHelpSnapshot({ cwd: process.cwd(), env });
      if (rest.includes("--json")) process.stdout.write(`${JSON.stringify(snap, null, 2)}\n`);
      else process.stdout.write(`${formatLiveHelpText(snap)}\n`);
      return 0;
    }
    if (rest.includes("--json")) {
      process.stdout.write(`${JSON.stringify({ ok: true, usage: HELP_TEXT }, null, 2)}\n`);
      return 0;
    }
    process.stdout.write(`${HELP_TEXT}\n`);
    return 0;
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    const version = readPluginVersion();
    if (rest.includes("--json")) process.stdout.write(`${JSON.stringify({ name: "tedy-kit", version, liveRoot: releaseDir(env) }, null, 2)}\n`);
    else process.stdout.write(`tedy-kit v${version}\n`);
    return 0;
  }
  if (cmd === "init") return runInit(rest, env);
  if (cmd === "sync") return runSync(rest, env);
  if (cmd === "config") {
    const sub = rest[0] ?? "explain";
    if (sub === "--help" || sub === "-h" || rest.includes("--help") || rest.includes("-h")) {
      process.stdout.write("usage: tedy config explain [cwd] [--json]\n");
      return 0;
    }
    if (sub !== "explain") {
      process.stderr.write(`usage: tedy config explain [cwd] [--json]\n`);
      return 2;
    }
    const json = rest.includes("--json");
    const pos = rest.slice(1).find((a) => !a.startsWith("-"));
    const report = collectEffectiveConfig({ cwd: pos ? resolve(pos) : process.cwd(), env });
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else process.stdout.write(formatEffectiveConfigText(report));
    return 0;
  }
  if (cmd === "codex-hook") return runCodexHookCli(rest, env);
  if (cmd === "doctor") return runDoctor(rest, env);
  if (cmd === "clean-host") {
    if (rest.includes("--help") || rest.includes("-h")) {
      process.stdout.write("usage: tedy clean-host [--apply] [--include-ak] [--json]\n");
      return 0;
    }
    const apply = rest.includes("--apply");
    const includeAk = rest.includes("--include-ak");
    const json = rest.includes("--json");
    const targets = { gemini: geminiDir(env), t3Providers: t3ProvidersDir(env), claudeSettings: env.TEDY_CLAUDE_SETTINGS || CLAUDE_SETTINGS, state: stateDir(env) };
    if (changesAnotherHome("clean-host", [...antigravityFolders(targets), targets.state], { env, json })) return 2;
    const res = cleanHostClutter({ ...targets, apply, includeAk });
    if (json) process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    else if (res.dryRun) process.stdout.write(`tedy clean-host (dry-run): ${res.candidates.length} candidate(s) found; pass --apply to quarantine\n`);
    else process.stdout.write(`tedy clean-host: quarantined ${res.movedCount} item(s) into ${res.quarantineDir}\n`);
    return 0;
  }
  if (cmd === "uninstall") {
    if (rest.includes("--help") || rest.includes("-h")) {
      process.stdout.write("usage: tedy uninstall [--dry-run] [--json]\n");
      return 0;
    }
    const dryRun = rest.includes("--dry-run");
    const json = rest.includes("--json");
    const targets = { gemini: geminiDir(env), t3Providers: t3ProvidersDir(env), codex: activeCodexDirs(env), state: stateDir(env) };
    if (changesAnotherHome("uninstall", [...antigravityFolders(targets), ...targets.codex, targets.state], { env, json })) return 2;
    const res = uninstallHostTargets({ ...targets, dryRun });
    const claudeMd = env.TEDY_CLAUDE_MD || join(homedir(), ".claude", "CLAUDE.md");
    const { stillImported, claudeMdUnread } = importsInitSet(claudeMd, env);
    if (json) process.stdout.write(`${JSON.stringify({ ok: true, ...res, stillImported, claudeMdUnread }, null, 2)}\n`);
    else {
      process.stdout.write(`tedy uninstall${dryRun ? " (dry-run)" : ""}: processed ${res.removed.length} host target(s); profile preserved, and so is your own text in GEMINI.md, AGENTS.md and hooks.json\n${indented(res.removed)}`);
      if (stillImported.length) process.stdout.write(`Still loaded in every session through ${claudeMd}; delete the lines you no longer want:\n${indented(stillImported)}`);
      if (claudeMdUnread) process.stdout.write(`Could not read ${claudeMd} (${claudeMdUnread}); any line there that imports the kit's rules still loads\n`);
    }
    return 0;
  }
  if (cmd === "kb") return runKbCli(rest, { state: stateDir(env), cwd: process.cwd(), env });
  if (cmd === "session") return runSessionCli(rest, { env });
  if (cmd === "handoff") return delegateScript("handoff.mjs", rest, env);
  if (cmd === "env") return runEnvSafeCli(rest, { cwd: process.cwd(), env });
  if (cmd === "runtime") return runRuntimeBrokerCli(rest, { cwd: process.cwd(), env });
  if (cmd === "status") {
    if (rest.includes("--help") || rest.includes("-h")) {
      process.stdout.write("usage: tedy status [--all] [--offline] [--json]\n");
      return 0;
    }
    const resolved = resolveMap(process.cwd(), join(profileDir(env), "projects"));
    if (!resolved) {
      process.stderr.write(`tedy status: no project map covers ${process.cwd()}; run /tedy:setup\n`);
      return 1;
    }
    const offline = rest.includes("--offline");
    const includeScheduled = rest.includes("--all");
    const summary = collectPendingSummary(resolved.map, { offline, includeScheduled });
    const text = formatPendingSummary(summary, { includeScheduled });
    if (rest.includes("--json")) {
      process.stdout.write(`${JSON.stringify({ project: resolved.map?.name ?? null, text: text || "", summary }, null, 2)}\n`);
    } else {
      process.stdout.write(`${text || "Nothing waits on the user."}\n`);
    }
    return 0;
  }
  if (["check", "mcp-pin", "inspect", "adr", "impact", "audit", "verify-grader", "aa-noise", "trace-slice", "graph-write", "map-html", "scaffold", "delete"].includes(cmd)) {
    return delegateScript("kit-ctl.mjs", [cmd, ...rest], env);
  }
  if (cmd === "sweep") return delegateScript("prior-art-sweep.mjs", rest, env);
  if (cmd === "studio") return delegateScript("studio.mjs", rest, env);
  if (cmd === "compat") {
    if (rest.includes("--help") || rest.includes("-h") || rest.includes("--repo")) return delegateScript("compat-check.mjs", rest, env);
    const kitRepo = resolveDefaultKbRepo(process.cwd(), env);
    return delegateScript("compat-check.mjs", ["--repo", kitRepo, ...rest], env);
  }
  if (cmd === "outbox") return delegateScript("outbox.mjs", rest, env);
  if (cmd === "undo") return delegateScript("undo.mjs", rest, env);
  if (cmd === "map") return delegateScript("project-map.mjs", rest, env);
  if (cmd === "domain-check") return delegateScript("domain-check.mjs", rest, env);
  if (cmd === "ui-check") return delegateScript("ui-layout-check.mjs", rest, env);
  if (cmd === "digest") {
    const kitRepo = resolveDefaultKbRepo(process.cwd(), env);
    return delegateScript("kit-digest.mjs", ["--repo", kitRepo, ...rest], env);
  }
  if (cmd === "release") return delegateScript("release.mjs", rest, env);

  process.stderr.write(`unknown command "${cmd}"\n\n${HELP_TEXT}\n`);
  return 2;
}

export function run(argv = process.argv.slice(2)) {
  const result = runTedyCli(argv);
  if (result && typeof result.then === "function") {
    result.then(
      (code) => exitAfterOutput(code),
      (err) => {
        process.stderr.write(`tedy: ${err?.message || err}\n`);
        exitAfterOutput(1);
      },
    );
    return;
  }
  exitAfterOutput(result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
