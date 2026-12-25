import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants as fsConstants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { activeCodexDirs, compileRulesForCodex, discoverCodexDirs, isManagedCodexHookCommand, precheckCodexTarget, stripManagedAgentsBlock, stripManagedCodexHooks } from "./codex-build.mjs";
export { activeCodexDirs, codexDir, compileRulesForCodex, discoverCodexDirs, isManagedCodexHookCommand, precheckCodexTarget, syncCodex, validateManagedAgentsBlock } from "./codex-build.mjs";
export { runCodexHookCli } from "./codex-hook.mjs";
export { collectEffectiveConfig, formatEffectiveConfigText } from "./config-explain.mjs";

const RETIRED_MCP = new Set(["context-mode", "claude-mem"]);
const DEAD_WIN_HOOK = /^[A-Za-z]:[\\/]|WindowsPowerShell/i;
const TEDY_PLUGIN_KEY_RE = /^tedy@([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const VALID_CLAUDE_SCOPES = new Set(["user", "project", "local", "managed"]);
const UPDATABLE_CLAUDE_SCOPES = new Set(["user", "project", "local"]);
const DANGEROUS_SCOPED_BASH_ALLOW_RE = /^Bash\(\s*\*?(?:\/[\w./-]+\/)?(?:git\s+(?:push|reset|clean|checkout|rebase|merge|branch\s+-D|remote|config)|rm|rmdir|sudo|doas|ssh|scp|rsync|curl|wget|chmod|chown|docker|kubectl|terraform|npm\s+publish|gh\s+(?:pr\s+(?:merge|create|edit|close|ready|comment|review)|issue\s+(?:create|edit|close|comment)|api|release|repo\s+(?:create|delete|edit))|pkill|killall|sh|bash|zsh|python[\d.]*|node)(?:\b|:)/;
const WILDCARD_BASH_ALLOW_RE = /^Bash(?:\(\s*(?:\*+|:?\*)\s*\))?$/i;
const BROAD_READ_DENY_GLOB_RE = /^Read\(\s*(?:\*\*|(?:\/|~\/|\.\/)\*\*\s*\)|[^)]*\/\*\*\/)/i;
const EXPECTED_BIN_ERR = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);

function defaultHasBin(name, env = process.env) {
  for (const dir of String(env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, name);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, fsConstants.X_OK);
      return true;
    } catch (error) {
      if (!EXPECTED_BIN_ERR.has(error?.code)) throw error;
    }
  }
  return false;
}

function auditSingleClaudeSettingsFile(settingsPath, { platform = process.platform, hasBin, env = process.env } = {}) {
  const findings = [];
  if (!settingsPath || !existsSync(settingsPath)) return findings;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
  } catch (error) {
    findings.push({ kind: "invalid-settings-json", host: "claude", path: settingsPath, detail: `could not parse Claude settings JSON: ${error.message}` });
    return findings;
  }
  for (const [event, groups] of Object.entries(parsed?.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups) {
      if (!Array.isArray(g?.hooks)) continue;
      for (const h of g.hooks) {
        const cmd = String(h?.command ?? "");
        if (cmd && !cmd.includes("tedy") && !cmd.includes("gate-dispatch.mjs") && !cmd.includes("session-hooks.mjs")) {
          findings.push({ kind: "third-party-hook", host: "claude", event, path: settingsPath, command: cmd.slice(0, 120) });
        }
      }
    }
  }
  const sandboxEnabled = parsed?.sandbox?.enabled === true;
  if (parsed?.permissions?.defaultMode === "bypassPermissions") {
    findings.push({ kind: "dangerous-permission-mode", host: "claude", mode: "bypassPermissions", sandboxEnabled, path: settingsPath });
    if (!sandboxEnabled) {
      findings.push({ kind: "bypass-without-sandbox", host: "claude", mode: "bypassPermissions", path: settingsPath, detail: "bypassPermissions is active without OS sandbox (sandbox.enabled !== true)" });
    }
  }
  if (parsed?.enableAllProjectMcpServers === true) {
    findings.push({ kind: "unscoped-project-mcp", host: "claude", path: settingsPath });
  }
  const allowRules = Array.isArray(parsed?.permissions?.allow) ? parsed.permissions.allow : [];
  for (const rule of allowRules) {
    if (typeof rule !== "string") continue;
    const trimmed = rule.trim();
    if (WILDCARD_BASH_ALLOW_RE.test(trimmed)) {
      findings.push({ kind: "wildcard-bash-allow", host: "claude", rule: trimmed, path: settingsPath, detail: `${trimmed} allows unrestricted shell execution` });
    } else if (DANGEROUS_SCOPED_BASH_ALLOW_RE.test(trimmed)) {
      findings.push({ kind: "scoped-dangerous-bash-allow", host: "claude", rule: trimmed, path: settingsPath, detail: `${trimmed} bypasses classifiers and approves unsandboxed retries (#110311)` });
    }
  }
  if (sandboxEnabled) {
    if (parsed?.sandbox?.allowUnsandboxedCommands !== false) {
      findings.push({ kind: "sandbox-unsandboxed-retry-open", host: "claude", path: settingsPath, detail: "sandbox.enabled is true without sandbox.allowUnsandboxedCommands: false" });
    }
    const denyRules = Array.isArray(parsed?.permissions?.deny) ? parsed.permissions.deny : [];
    const broadReadDenyCount = denyRules.filter((rule) => typeof rule === "string" && BROAD_READ_DENY_GLOB_RE.test(rule.trim())).length;
    if (broadReadDenyCount > 0) {
      findings.push({ kind: "sandbox-broad-read-deny-globs", host: "claude", count: broadReadDenyCount, path: settingsPath, detail: `${broadReadDenyCount} Read(**...) deny glob(s) risk pre-spawn tree-walk hangs under sandbox (#116580)` });
    }
    if (platform === "linux") {
      const checkBin = typeof hasBin === "function" ? hasBin : (name) => defaultHasBin(name, env);
      const missing = ["bwrap", "socat"].filter((bin) => !checkBin(bin));
      if (missing.length) {
        findings.push({ kind: "sandbox-linux-deps-missing", host: "claude", missing, path: settingsPath, detail: `Linux sandbox requires ${missing.join(" and ")} on PATH` });
      }
    }
  }
  return findings;
}

export function auditClaudeSecurity(claudeSettings, options = {}) {
  if (!claudeSettings) return [];
  const findings = auditSingleClaudeSettingsFile(claudeSettings, options);
  const localPath = join(dirname(claudeSettings), "settings.local.json");
  if (localPath !== claudeSettings && existsSync(localPath)) {
    findings.push(...auditSingleClaudeSettingsFile(localPath, options));
  }
  return findings;
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function walkFilesSorted(rootDir, curDir = rootDir, out = []) {
  if (!existsSync(curDir)) return out;
  for (const entry of readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(curDir, entry.name);
    if (entry.isDirectory()) walkFilesSorted(rootDir, full, out);
    else if (entry.isFile()) out.push(relative(rootDir, full));
  }
  return out;
}

function normalizeCodexList(codex) {
  if (!codex) return [];
  const raw = Array.isArray(codex) ? codex : [codex];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item) continue;
    const abs = resolve(item);
    let key = abs;
    try {
      key = realpathSync(abs);
    } catch {}
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(abs);
  }
  return out;
}

function codexHashPrefix(cDir, index, usedPrefixes) {
  const base = index === 0 ? "codex" : `codex:${basename(cDir)}`;
  if (!usedPrefixes.has(base)) {
    usedPrefixes.add(base);
    return base;
  }
  const suffix = createHash("sha256").update(cDir).digest("hex").slice(0, 6);
  const disambiguated = `${base}-${suffix}`;
  usedPrefixes.add(disambiguated);
  return disambiguated;
}

export function computeTargetHashes({ gemini, t3Providers, codex }) {
  const gDir = resolve(gemini);
  const hashes = {};
  const pluginDir = join(gDir, "config", "plugins", "tedy");
  if (existsSync(pluginDir)) {
    for (const rel of walkFilesSorted(pluginDir)) {
      hashes[`config/plugins/tedy/${rel}`] = sha256File(join(pluginDir, rel));
    }
  }
  for (const topFile of ["GEMINI.md", "tedy-rules.agy.md", "shared-core.agy.md"]) {
    const abs = join(gDir, topFile);
    if (existsSync(abs) && lstatSync(abs).isFile()) {
      hashes[topFile] = sha256File(abs);
    }
  }
  const codexList = normalizeCodexList(codex);
  const usedPrefixes = new Set();
  codexList.forEach((cDir, idx) => {
    const prefix = codexHashPrefix(cDir, idx, usedPrefixes);
    const codexPlugin = join(cDir, "plugins", "tedy");
    if (existsSync(codexPlugin)) {
      for (const rel of walkFilesSorted(codexPlugin)) {
        hashes[`${prefix}/plugins/tedy/${rel}`] = sha256File(join(codexPlugin, rel));
      }
    }
    for (const topFile of ["tedy-rules.codex.md", "shared-core.codex.md"]) {
      const abs = join(cDir, topFile);
      if (existsSync(abs) && lstatSync(abs).isFile()) {
        hashes[`${prefix}/${topFile}`] = sha256File(abs);
      }
    }
  });
  const unlinkedProviders = [];
  if (t3Providers && existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const provRoot = join(t3Providers, entry.name);
      const hasGeminiLink = existsSync(join(provRoot, "GEMINI.md"));
      const hasPlugin = existsSync(join(provRoot, "config", "plugins", "tedy", "plugin.json"));
      if (!hasGeminiLink || !hasPlugin) unlinkedProviders.push(entry.name);
    }
  }
  return { hashes, unlinkedProviders };
}

export function saveTargetHashes(state, { gemini, t3Providers, codex }) {
  mkdirSync(state, { recursive: true });
  const codexList = normalizeCodexList(codex);
  const snap = computeTargetHashes({ gemini, t3Providers, codex: codexList });
  const targetFile = join(state, "target-hashes.json");
  const codexMeta = codexList.length === 1 ? { codex: codexList[0] } : codexList.length > 1 ? { codex: codexList[0], codexDirs: codexList } : {};
  writeFileSync(
    targetFile,
    `${JSON.stringify({ updatedAt: new Date().toISOString(), gemini: resolve(gemini), ...codexMeta, hashes: snap.hashes }, null, 2)}\n`,
    "utf8",
  );
  return { targetFile, fileCount: Object.keys(snap.hashes).length };
}

export function verifyTargetSync({ state, gemini, t3Providers, codex, sourceProblems = [] }) {
  const targetFile = join(state, "target-hashes.json");
  const current = computeTargetHashes({ gemini, t3Providers, codex });
  if (!existsSync(targetFile)) {
    return {
      ok: false,
      drifted: ["missing target-hashes.json (run tedy init or tedy sync)", ...sourceProblems],
      unlinkedProviders: current.unlinkedProviders,
    };
  }
  let saved;
  try {
    saved = JSON.parse(readFileSync(targetFile, "utf8"))?.hashes ?? {};
  } catch {
    return { ok: false, drifted: ["corrupt target-hashes.json", ...sourceProblems], unlinkedProviders: current.unlinkedProviders };
  }
  const drifted = [...sourceProblems];
  const allKeys = new Set([...Object.keys(saved), ...Object.keys(current.hashes)]);
  for (const key of [...allKeys].sort()) {
    if (!(key in saved)) drifted.push(`extra:${key}`);
    else if (!(key in current.hashes)) drifted.push(`missing:${key}`);
    else if (saved[key] !== current.hashes[key]) drifted.push(`modified:${key}`);
  }
  const agyConfigs = [join(gemini, "config", "config.json")];
  if (t3Providers && existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true })) {
      if (entry.isDirectory()) agyConfigs.push(join(t3Providers, entry.name, "config", "config.json"));
    }
  }
  const seenCfg = new Set();
  for (const cfgPath of agyConfigs) {
    if (!existsSync(cfgPath)) continue;
    try {
      const realCfg = realpathSync(cfgPath);
      if (seenCfg.has(realCfg)) continue;
      seenCfg.add(realCfg);
      const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
      if (parsed?.plugins?.tedy?.enabled === false) drifted.push(`disabled:plugins.tedy (${cfgPath})`);
    } catch {}
  }
  return {
    ok: drifted.length === 0 && current.unlinkedProviders.length === 0,
    drifted: [...new Set(drifted)],
    unlinkedProviders: current.unlinkedProviders,
  };
}

function collectSkillFolders(gemini, t3Providers) {
  const dirs = [join(gemini, "config", "skills"), join(gemini, "skills")];
  if (t3Providers && existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(join(t3Providers, entry.name, "config", "skills"));
    }
  }
  const unique = [];
  const seen = new Set();
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    try {
      const r = realpathSync(d);
      if (!seen.has(r)) {
        seen.add(r);
        unique.push(d);
      }
    } catch {}
  }
  return unique;
}

export function auditHostSecurity({ gemini, t3Providers, claudeSettings, platform = process.platform, hasBin, env = process.env }) {
  const findings = [];
  for (const skillRoot of collectSkillFolders(gemini, t3Providers)) {
    const byTarget = new Map();
    let akCount = 0;
    for (const name of readdirSync(skillRoot).sort()) {
      if (name.startsWith("ak-")) akCount += 1;
      const full = join(skillRoot, name);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (!st.isSymbolicLink() && !st.isDirectory()) continue;
      if (RETIRED_MCP.has(name)) {
        findings.push({ kind: "retired-skill", skill: name, path: full });
        continue;
      }
      let realTarget;
      try {
        realTarget = realpathSync(full);
      } catch {
        findings.push({ kind: "broken-skill-symlink", path: full });
        continue;
      }
      if (!byTarget.has(realTarget)) byTarget.set(realTarget, []);
      byTarget.get(realTarget).push({ name, path: full, isSymlink: st.isSymbolicLink() });
    }
    for (const [target, items] of byTarget.entries()) {
      if (items.length < 2) continue;
      const sorted = [...items].sort(
        (a, b) => Number(a.isSymlink) - Number(b.isSymlink) || Number(b.name.includes(":")) - Number(a.name.includes(":")) || a.name.localeCompare(b.name),
      );
      const canonical = sorted[0];
      for (const dup of sorted.slice(1)) {
        if (!dup.isSymlink) continue;
        findings.push({ kind: "duplicate-skill-symlink", path: dup.path, canonical: canonical.path, target });
      }
    }
    if (akCount > 0) {
      findings.push({ kind: "external-skill-pack", pack: "ak-*", count: akCount, path: skillRoot });
    }
  }

  for (const name of RETIRED_MCP) {
    const legacyDir = join(gemini, name);
    if (existsSync(legacyDir)) findings.push({ kind: "retired-skill", skill: name, path: legacyDir });
  }

  const geminiSettings = join(gemini, "settings.json");
  if (platform !== "win32" && existsSync(geminiSettings)) {
    try {
      const parsed = JSON.parse(readFileSync(geminiSettings, "utf8"));
      for (const [event, groups] of Object.entries(parsed?.hooks ?? {})) {
        if (!Array.isArray(groups)) continue;
        for (const g of groups) {
          for (const h of g?.hooks ?? []) {
            const cmd = String(h?.command ?? "");
            if (DEAD_WIN_HOOK.test(cmd)) {
              findings.push({ kind: "dead-windows-hook", host: "antigravity", event, path: geminiSettings, command: cmd.slice(0, 120) });
            }
          }
        }
      }
    } catch {}
  }

  const mcpFile = join(gemini, "config", "mcp_config.json");
  if (existsSync(mcpFile)) {
    try {
      const parsed = JSON.parse(readFileSync(mcpFile, "utf8"));
      for (const server of Object.keys(parsed?.mcpServers ?? {})) {
        if (RETIRED_MCP.has(server)) {
          findings.push({ kind: "retired-mcp-server", server, path: mcpFile });
        }
      }
    } catch {}
  }

  const agyHooksFile = join(gemini, "config", "hooks.json");
  if (existsSync(agyHooksFile)) {
    const raw = readFileSync(agyHooksFile, "utf8");
    if (!raw.includes("antigravity-hook.mjs") && raw.trim() !== "{}") {
      findings.push({ kind: "third-party-hook", host: "antigravity", path: agyHooksFile });
    }
  }

  const agyConfigCandidates = [join(gemini, "config", "config.json")];
  if (t3Providers && existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true })) {
      if (entry.isDirectory()) agyConfigCandidates.push(join(t3Providers, entry.name, "config", "config.json"));
    }
  }
  const seenConfigs = new Set();
  for (const cfgPath of agyConfigCandidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const realCfg = realpathSync(cfgPath);
      if (seenConfigs.has(realCfg)) continue;
      seenConfigs.add(realCfg);
      const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
      if (parsed?.plugins?.tedy?.enabled === false) {
        findings.push({ kind: "disabled-kit-plugin", host: "antigravity", path: cfgPath });
      }
    } catch {}
  }

  if (claudeSettings) {
    findings.push(...auditClaudeSecurity(claudeSettings, { platform, hasBin, env }));
  }

  return findings;
}

function moveCrossDeviceSafe(src, dest) {
  try {
    renameSync(src, dest);
  } catch (err) {
    if (err?.code !== "EXDEV") throw err;
    cpSync(src, dest, { recursive: true, verbatimSymlinks: true });
    rmSync(src, { recursive: true, force: true });
  }
}

export function cleanHostClutter({ gemini, t3Providers, claudeSettings, state, apply = false, includeAk = false }) {
  const findings = auditHostSecurity({ gemini, t3Providers, claudeSettings });
  const pathMap = new Map();
  for (const f of findings) {
    if (f.kind === "duplicate-skill-symlink" || f.kind === "broken-skill-symlink" || f.kind === "retired-skill") {
      pathMap.set(f.path, { kind: f.kind, path: f.path, target: f.target ?? null });
    }
  }
  if (includeAk) {
    for (const skillRoot of collectSkillFolders(gemini, t3Providers)) {
      for (const name of readdirSync(skillRoot).filter((n) => n.startsWith("ak-")).sort()) {
        const full = join(skillRoot, name);
        if (!pathMap.has(full)) pathMap.set(full, { kind: "ak-skill", path: full, target: null });
      }
    }
  }
  const removablePaths = [...pathMap.values()];
  const mcpRetirements = findings.filter((f) => f.kind === "retired-mcp-server");
  const deadWinHooks = findings.filter((f) => f.kind === "dead-windows-hook");

  if (!apply) {
    return {
      dryRun: true,
      movedCount: 0,
      candidates: [...removablePaths, ...mcpRetirements, ...deadWinHooks],
    };
  }

  const quarantineDir = join(state, `quarantine-${Date.now()}`);
  const itemsDir = join(quarantineDir, "items");
  mkdirSync(itemsDir, { recursive: true });
  const moved = [];
  const errors = [];

  removablePaths.forEach((item, idx) => {
    try {
      lstatSync(item.path);
      const dest = join(itemsDir, `${idx}-${basename(item.path)}`);
      moveCrossDeviceSafe(item.path, dest);
      moved.push({ ...item, quarantinedTo: dest });
    } catch (err) {
      errors.push(`${item.path}: ${err.message}`);
    }
  });

  const mcpFile = join(gemini, "config", "mcp_config.json");
  if (mcpRetirements.length && existsSync(mcpFile)) {
    try {
      const backup = join(itemsDir, "mcp_config.backup.json");
      copyFileSync(mcpFile, backup);
      const parsed = JSON.parse(readFileSync(mcpFile, "utf8"));
      for (const r of mcpRetirements) {
        if (parsed?.mcpServers && r.server in parsed.mcpServers) {
          delete parsed.mcpServers[r.server];
          moved.push({ kind: "retired-mcp-server", server: r.server, path: mcpFile, backup });
        }
      }
      writeFileSync(mcpFile, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
    } catch (err) {
      errors.push(`${mcpFile}: ${err.message}`);
    }
  }

  const geminiSettings = join(gemini, "settings.json");
  if (deadWinHooks.length && existsSync(geminiSettings)) {
    try {
      const backup = join(itemsDir, "gemini-settings.backup.json");
      copyFileSync(geminiSettings, backup);
      const parsed = JSON.parse(readFileSync(geminiSettings, "utf8"));
      let stripped = 0;
      if (parsed?.hooks && typeof parsed.hooks === "object") {
        for (const [event, groups] of Object.entries(parsed.hooks)) {
          if (!Array.isArray(groups)) continue;
          const keptGroups = groups
            .map((g) => {
              if (!Array.isArray(g?.hooks)) return g;
              const keptHooks = g.hooks.filter((h) => {
                const dead = DEAD_WIN_HOOK.test(String(h?.command ?? ""));
                if (dead) stripped += 1;
                return !dead;
              });
              return keptHooks.length ? { ...g, hooks: keptHooks } : null;
            })
            .filter(Boolean);
          if (keptGroups.length) parsed.hooks[event] = keptGroups;
          else delete parsed.hooks[event];
        }
        if (Object.keys(parsed.hooks).length === 0) delete parsed.hooks;
      }
      if (stripped > 0) {
        writeFileSync(geminiSettings, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
        moved.push({ kind: "dead-windows-hook", path: geminiSettings, stripped, backup });
      }
    } catch (err) {
      errors.push(`${geminiSettings}: ${err.message}`);
    }
  }

  writeFileSync(join(quarantineDir, "manifest.json"), `${JSON.stringify({ createdAt: new Date().toISOString(), moved, errors }, null, 2)}\n`, "utf8");
  return { dryRun: false, movedCount: moved.length, quarantineDir, moved, ...(errors.length ? { errors } : {}) };
}

function pointsInsideDir(linkPath, targetDir) {
  try {
    const raw = readlinkSync(linkPath);
    const resolved = resolve(dirname(linkPath), raw);
    const base = resolve(targetDir);
    return resolved === base || resolved.startsWith(`${base}${sep}`);
  } catch {
    return false;
  }
}

export function uninstallHostTargets({ gemini, t3Providers, codex, state, dryRun = false }) {
  const gDir = resolve(gemini);
  const removed = [];
  const pluginDir = join(gDir, "config", "plugins", "tedy");
  const compiledRules = join(gDir, "tedy-rules.agy.md");
  const compiledCore = join(gDir, "shared-core.agy.md");
  const geminiMd = join(gDir, "GEMINI.md");
  const hashesFile = join(state, "target-hashes.json");

  for (const p of [pluginDir, compiledRules, compiledCore, hashesFile]) {
    if (existsSync(p)) {
      if (!dryRun) rmSync(p, { recursive: true, force: true });
      removed.push(p);
    }
  }
  let geminiMdDeleted = false;
  if (existsSync(geminiMd)) {
    const rawLines = readFileSync(geminiMd, "utf8").split("\n");
    const hadManaged = rawLines.some((l) => /^@\[(?:shared-core|tedy-rules)\]\(/.test(l.trim()));
    const kept = rawLines.filter((l) => !/^@\[(?:shared-core|tedy-rules)\]\(/.test(l.trim()));
    const hasRemainingContent = kept.some((l) => l.trim().length > 0);
    if (hadManaged) {
      if (!dryRun) {
        if (hasRemainingContent) writeFileSync(geminiMd, `${kept.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`, "utf8");
        else {
          rmSync(geminiMd, { force: true });
          geminiMdDeleted = true;
        }
      } else if (!hasRemainingContent) {
        geminiMdDeleted = true;
      }
      removed.push(geminiMd);
    }
  }

  const sharedPluginsRoot = join(gDir, "config", "plugins");
  const otherPluginsExist = existsSync(sharedPluginsRoot)
    ? readdirSync(sharedPluginsRoot).some((name) => name !== "tedy" && !name.startsWith("."))
    : false;

  if (t3Providers && existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const provRoot = join(t3Providers, entry.name);
      const provGemini = join(provRoot, "GEMINI.md");
      if (geminiMdDeleted && pointsInsideDir(provGemini, gDir)) {
        if (!dryRun) rmSync(provGemini, { force: true });
        removed.push(provGemini);
      }
      const provTedy = join(provRoot, "config", "plugins", "tedy");
      if (pointsInsideDir(provTedy, gDir)) {
        if (!dryRun) rmSync(provTedy, { force: true });
        removed.push(provTedy);
      }
      const provPlugins = join(provRoot, "config", "plugins");
      if (!otherPluginsExist && pointsInsideDir(provPlugins, sharedPluginsRoot)) {
        if (!dryRun) rmSync(provPlugins, { force: true });
        removed.push(provPlugins);
      }
    }
  }
  for (const cDir of normalizeCodexList(codex)) {
    if (!existsSync(cDir)) continue;
    const codexPlugin = join(cDir, "plugins", "tedy");
    const codexRules = join(cDir, "tedy-rules.codex.md");
    const codexCore = join(cDir, "shared-core.codex.md");
    const codexSkills = join(cDir, "skills");
    if (existsSync(codexSkills)) {
      for (const entry of readdirSync(codexSkills, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.name.startsWith("tedy-")) continue;
        const linkPath = join(codexSkills, entry.name);
        if (pointsInsideDir(linkPath, codexPlugin)) {
          if (!dryRun) rmSync(linkPath, { force: true });
          removed.push(linkPath);
        }
      }
    }
    for (const p of [codexPlugin, codexRules, codexCore]) {
      if (existsSync(p)) {
        if (!dryRun) rmSync(p, { recursive: true, force: true });
        removed.push(p);
      }
    }
    const agentsMd = join(cDir, "AGENTS.md");
    if (existsSync(agentsMd)) {
      const stripped = stripManagedAgentsBlock(readFileSync(agentsMd, "utf8"));
      if (stripped.hadManaged) {
        if (!dryRun) {
          if (stripped.text.trim()) writeFileSync(agentsMd, stripped.text, "utf8");
          else rmSync(agentsMd, { force: true });
        }
        removed.push(agentsMd);
      }
    }
    const hooksFile = join(cDir, "hooks.json");
    if (existsSync(hooksFile)) {
      try {
        const parsed = JSON.parse(readFileSync(hooksFile, "utf8"));
        const { cleaned, removed: removedHooks } = stripManagedCodexHooks(parsed);
        if (removedHooks > 0) {
          if (!dryRun) {
            const hasRemainingHooks = Object.keys(cleaned.hooks ?? {}).length > 0;
            const otherKeys = Object.keys(cleaned).filter((k) => k !== "hooks" && k !== "description");
            if (hasRemainingHooks || otherKeys.length > 0) {
              writeFileSync(hooksFile, `${JSON.stringify(cleaned, null, 2)}\n`, "utf8");
            } else {
              rmSync(hooksFile, { force: true });
            }
          }
          removed.push(hooksFile);
        }
      } catch {}
    }
  }
  return { dryRun, removed };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isExistingDir(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export function claudeConfigDir(env = process.env) {
  if (env?.CLAUDE_CONFIG_DIR) return resolve(env.CLAUDE_CONFIG_DIR);
  return join(env?.HOME || env?.USERPROFILE || homedir(), ".claude");
}

function installedPluginsPath(env = process.env, explicit) {
  return explicit || env?.TEDY_INSTALLED_PLUGINS || join(claudeConfigDir(env), "plugins", "installed_plugins.json");
}

function hasClaudePluginManifest(dir) {
  return Boolean(dir) && existsSync(join(dir, ".claude-plugin", "plugin.json"));
}

export function resolveExpectedClaudePluginDir(env = process.env, fallbackDir = null) {
  const knownFile = env?.TEDY_KNOWN_MARKETPLACES || join(claudeConfigDir(env), "plugins", "known_marketplaces.json");
  if (existsSync(knownFile)) {
    try {
      const known = JSON.parse(readFileSync(knownFile, "utf8"));
      if (isPlainObject(known)) {
        const entry = known["tedy-kit"];
        const root = entry?.source?.path ?? entry?.installLocation;
        if (typeof root === "string" && root) {
          const candidate = join(root, "plugin");
          if (hasClaudePluginManifest(candidate)) return candidate;
          if (hasClaudePluginManifest(root)) return root;
        }
      }
    } catch {}
  }
  const relBase = env?.TEDY_RELEASE_DIR || join(env?.HOME || env?.USERPROFILE || homedir(), "Documents", "workspace", "tedy-kit-release");
  const relPlugin = join(relBase, "plugin");
  if (hasClaudePluginManifest(relPlugin)) return relPlugin;
  if (hasClaudePluginManifest(fallbackDir)) return fallbackDir;
  return null;
}

function readPluginJsonVersion(pluginDir) {
  if (!pluginDir) return null;
  const manifest = join(pluginDir, ".claude-plugin", "plugin.json");
  if (!existsSync(manifest)) return null;
  try {
    const version = JSON.parse(readFileSync(manifest, "utf8"))?.version;
    return typeof version === "string" && version.trim() ? version.trim() : null;
  } catch {
    return null;
  }
}

function listSkillDirs(pluginDir) {
  if (!pluginDir) return null;
  const skillsRoot = join(pluginDir, "skills");
  if (!existsSync(skillsRoot)) return null;
  try {
    return readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(skillsRoot, entry.name, "SKILL.md")))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return null;
  }
}

function formatCacheFixCommand(items) {
  const updatable = items.filter((item) => UPDATABLE_CLAUDE_SCOPES.has(item.scope));
  if (!updatable.length) {
    return "update managed/invalid scope entries in installed_plugins.json";
  }
  const markets = [...new Set(updatable.map((item) => item.marketplace).filter(Boolean))];
  const cmds = markets.map((m) => `claude plugin marketplace update ${m}`);
  const seenTargets = new Set();
  for (const item of updatable) {
    const key = `${item.pluginId}\0${item.scope}\0${item.projectPath || ""}`;
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    if (item.scope === "user") {
      cmds.push(`claude plugin update ${item.pluginId} --scope user`);
    } else if (item.projectPath) {
      cmds.push(`(cd ${JSON.stringify(item.projectPath)} && claude plugin update ${item.pluginId} --scope ${item.scope})`);
    } else {
      cmds.push(`claude plugin update ${item.pluginId} --scope ${item.scope}`);
    }
  }
  return cmds.join(" && ");
}

function formatCliFailure(error) {
  const parts = [];
  if (error?.code === "ETIMEDOUT") parts.push("timed out (ETIMEDOUT)");
  const stderr = error?.stderr?.toString?.().trim();
  const stdout = error?.stdout?.toString?.().trim();
  if (stderr) parts.push(stderr);
  if (stdout && stdout !== stderr) parts.push(stdout);
  if (!parts.length) parts.push(error?.message || String(error));
  return parts.join(" | ");
}

export function checkClaudePluginCache({ env = process.env, installedPluginsFile, expectedVersion, expectedPluginDir } = {}) {
  const file = installedPluginsPath(env, installedPluginsFile);
  const validExpectedDir = hasClaudePluginManifest(expectedPluginDir) ? expectedPluginDir : null;
  const targetVersion = expectedVersion || readPluginJsonVersion(validExpectedDir);
  if (!existsSync(file)) {
    return { ok: true, status: "absent", file, expectedVersion: targetVersion, entries: [], stale: [], detail: "no tedy entry in installed_plugins.json" };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { ok: false, status: "unreadable", file, expectedVersion: targetVersion, entries: [], stale: [], detail: `${file} could not be read (${error.message})` };
  }
  if (!isPlainObject(parsed) || (parsed.plugins !== undefined && !isPlainObject(parsed.plugins))) {
    return { ok: false, status: "unreadable", file, expectedVersion: targetVersion, entries: [], stale: [], detail: `${file} has invalid schema (expected object with plugins map)` };
  }
  const plugins = parsed.plugins ?? {};
  const tedyKeys = Object.entries(plugins).filter(([pluginId]) => pluginId.startsWith("tedy@"));
  if (!tedyKeys.length) {
    return { ok: true, status: "not-installed", file, expectedVersion: targetVersion, entries: [], stale: [], detail: "no tedy entry in installed_plugins.json" };
  }

  const matched = [];
  for (const [pluginId, rawList] of tedyKeys) {
    const match = TEDY_PLUGIN_KEY_RE.exec(pluginId);
    if (!match) {
      return { ok: false, status: "unreadable", file, expectedVersion: targetVersion, entries: [], stale: [], detail: `${file} has invalid plugin key "${pluginId}"` };
    }
    if (!Array.isArray(rawList)) {
      return { ok: false, status: "unreadable", file, expectedVersion: targetVersion, entries: [], stale: [], detail: `${file} has non-array entry for "${pluginId}"` };
    }
    if (rawList.length > 0) matched.push({ pluginId, marketplace: match[1], rawList });
  }
  if (!matched.length) {
    return { ok: true, status: "not-installed", file, expectedVersion: targetVersion, entries: [], stale: [], detail: "no tedy entry in installed_plugins.json" };
  }

  const expectedSkills = listSkillDirs(validExpectedDir);
  const entries = [];
  const stale = [];
  for (const { pluginId, marketplace, rawList } of matched) {
    for (const raw of rawList) {
      if (!isPlainObject(raw)) {
        return { ok: false, status: "unreadable", file, expectedVersion: targetVersion, entries: [], stale: [], detail: `${file} has non-object entry in "${pluginId}"` };
      }
      const rawScope = typeof raw.scope === "string" ? raw.scope.trim() : "";
      const scopeValid = VALID_CLAUDE_SCOPES.has(rawScope);
      const scope = rawScope || "missing";
      const projectPath = typeof raw.projectPath === "string" && raw.projectPath ? raw.projectPath : null;
      const cachedVersion = typeof raw.version === "string" ? raw.version.trim() : "";
      const installPath = typeof raw.installPath === "string" ? raw.installPath : "";
      const reasons = [];
      if (!scopeValid) {
        reasons.push(`invalid scope "${scope}"`);
      }
      if (targetVersion && cachedVersion !== targetVersion) {
        reasons.push(`cached at ${cachedVersion || "unknown"}, live source is ${targetVersion}`);
      }
      if (!installPath || !isExistingDir(installPath)) {
        reasons.push(`missing installPath (${installPath || "unset"})`);
      } else {
        const innerVersion = readPluginJsonVersion(installPath);
        if (targetVersion && cachedVersion === targetVersion && innerVersion !== targetVersion) {
          reasons.push(`cached plugin.json is ${innerVersion || "missing"}, live source is ${targetVersion}`);
        }
        if (expectedSkills) {
          const cachedSkills = listSkillDirs(installPath);
          if (!cachedSkills || cachedSkills.join(",") !== expectedSkills.join(",")) {
            reasons.push(`skills mismatch (${cachedSkills ? cachedSkills.length : 0}/${expectedSkills.length})`);
          }
        }
      }
      const item = { pluginId, marketplace, scope, projectPath, cachedVersion, expectedVersion: targetVersion, installPath };
      entries.push(item);
      if (reasons.length) stale.push({ ...item, reason: reasons.join("; ") });
    }
  }

  if (stale.length) {
    const fixCommand = formatCacheFixCommand(stale);
    const summary = stale.map((s) => `${s.pluginId} (${s.scope}) ${s.reason}`).join("; ");
    const hasUpdatable = stale.some((s) => UPDATABLE_CLAUDE_SCOPES.has(s.scope));
    return {
      ok: false,
      status: "stale",
      file,
      expectedVersion: targetVersion,
      entries,
      stale,
      fixCommand,
      detail: hasUpdatable ? `${summary}; run ${fixCommand} (or tedy sync)` : `${summary}; ${fixCommand}`,
    };
  }
  const summary = entries.map((e) => `${e.pluginId} at ${e.cachedVersion || targetVersion || "unknown"} (${e.scope})`).join(", ");
  return { ok: true, status: "ok", file, expectedVersion: targetVersion, entries, stale: [], detail: summary };
}

export function syncClaudePluginCache({ env = process.env, installedPluginsFile, expectedVersion, expectedPluginDir, force = false, runCli } = {}) {
  const before = checkClaudePluginCache({ env, installedPluginsFile, expectedVersion, expectedPluginDir });
  if (before.status === "absent" || before.status === "not-installed") {
    return { ok: true, skipped: true, reason: before.status, updated: [], warnings: [], check: before };
  }
  if (before.status === "unreadable") {
    return { ok: false, skipped: false, reason: "unreadable", updated: [], warnings: [before.detail], check: before };
  }
  const targets = force ? before.entries : before.stale;
  if (!targets.length) {
    return { ok: true, skipped: true, reason: "up-to-date", updated: [], warnings: [], check: before };
  }
  const warnings = [];
  const runnable = [];
  for (const target of targets) {
    if (!UPDATABLE_CLAUDE_SCOPES.has(target.scope)) {
      warnings.push(`skipping non-updatable scope "${target.scope}" for ${target.pluginId}`);
      continue;
    }
    if (target.scope === "project" || target.scope === "local") {
      if (!target.projectPath || !isExistingDir(target.projectPath)) {
        warnings.push(`missing or non-directory projectPath for ${target.pluginId} (${target.scope}): ${target.projectPath || "unset"}`);
        continue;
      }
    }
    runnable.push(target);
  }
  if (!runnable.length) {
    return { ok: false, skipped: false, reason: "non-updatable", updated: [], warnings, check: before };
  }

  const fixCommand = before.fixCommand || formatCacheFixCommand(runnable);
  const execCli =
    runCli ??
    ((args, opts = {}) =>
      execFileSync("claude", args, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60_000,
        env,
        ...opts,
      }));
  const updated = [];
  const failedMarketplaces = new Set();
  let cliAvailable = false;
  let hadFailure = false;
  const marketplaces = [...new Set(runnable.map((item) => item.marketplace).filter(Boolean))];

  for (const marketplace of marketplaces) {
    try {
      execCli(["plugin", "marketplace", "update", marketplace], {});
      cliAvailable = true;
    } catch (error) {
      if (error?.code === "ENOENT" && !cliAvailable) {
        return {
          ok: true,
          skipped: true,
          reason: "claude-missing",
          updated,
          warnings: [...warnings, `claude CLI not found; run ${fixCommand}`],
          check: before,
        };
      }
      hadFailure = true;
      failedMarketplaces.add(marketplace);
      warnings.push(`claude plugin marketplace update ${marketplace} failed (${formatCliFailure(error)})`);
    }
  }

  for (const target of runnable) {
    if (failedMarketplaces.has(target.marketplace)) continue;
    const opts = target.scope === "project" || target.scope === "local" ? { cwd: target.projectPath } : {};
    try {
      execCli(["plugin", "update", target.pluginId, "--scope", target.scope], opts);
      cliAvailable = true;
      updated.push({ pluginId: target.pluginId, scope: target.scope, projectPath: target.projectPath });
    } catch (error) {
      hadFailure = true;
      warnings.push(`claude plugin update ${target.pluginId} --scope ${target.scope} failed (${formatCliFailure(error)})`);
    }
  }

  const after = checkClaudePluginCache({ env, installedPluginsFile, expectedVersion, expectedPluginDir });
  if (hadFailure) {
    return {
      ok: false,
      skipped: false,
      reason: "cli-failed",
      updated,
      warnings: [...warnings, `run ${after.fixCommand || fixCommand}`],
      check: after,
    };
  }
  if (!after.ok) {
    return {
      ok: false,
      skipped: false,
      reason: "still-stale",
      updated,
      warnings: [...warnings, `Claude plugin cache still differs after update: ${after.detail}`],
      check: after,
    };
  }
  return { ok: true, skipped: false, reason: "updated", updated, warnings, check: after };
}

export function precheckAllHostTargets({
  sourceDir,
  gemini,
  codex,
  claudeSettings,
  env,
  installedPluginsFile,
  expectedPluginDir,
  extraChecks = [],
} = {}) {
  const errors = [];
  if (sourceDir !== undefined) {
    const src = typeof sourceDir === "string" && sourceDir.trim() ? resolve(sourceDir) : null;
    const manifestFile = src ? join(src, ".claude-plugin", "plugin.json") : null;
    if (!manifestFile || !existsSync(manifestFile)) {
      errors.push(`cannot locate canonical plugin source (.claude-plugin/plugin.json)${manifestFile ? `: ${manifestFile}` : ""}`);
    } else {
      try {
        if (!statSync(manifestFile).isFile()) {
          errors.push(`canonical plugin manifest is not a regular file: ${manifestFile}`);
        } else {
          const parsed = JSON.parse(readFileSync(manifestFile, "utf8"));
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            errors.push(`invalid canonical plugin manifest JSON object: ${manifestFile}`);
          }
        }
      } catch (error) {
        errors.push(`invalid canonical plugin manifest ${manifestFile}: ${error.message}`);
      }
    }
  }
  if (claudeSettings && existsSync(claudeSettings)) {
    try {
      if (!statSync(claudeSettings).isFile()) {
        errors.push(`refusing to overwrite non-file Claude settings path ${claudeSettings}`);
      } else {
        const parsed = JSON.parse(readFileSync(claudeSettings, "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          errors.push(`refusing to overwrite non-object Claude settings file ${claudeSettings}`);
        } else if (parsed.permissions !== undefined) {
          if (!parsed.permissions || typeof parsed.permissions !== "object" || Array.isArray(parsed.permissions)) {
            errors.push(`invalid Claude settings permissions object in ${claudeSettings}`);
          } else {
            if (parsed.permissions.ask !== undefined && !Array.isArray(parsed.permissions.ask)) {
              errors.push(`invalid Claude settings permissions.ask array in ${claudeSettings}`);
            }
            if (parsed.permissions.deny !== undefined && !Array.isArray(parsed.permissions.deny)) {
              errors.push(`invalid Claude settings permissions.deny array in ${claudeSettings}`);
            }
          }
        }
      }
    } catch (error) {
      errors.push(`refusing to overwrite invalid Claude settings file ${claudeSettings}: ${error.message}`);
    }
  }
  if (env || installedPluginsFile) {
    const cacheCheck = checkClaudePluginCache({
      env: env ?? process.env,
      installedPluginsFile,
      expectedPluginDir: expectedPluginDir ?? (typeof sourceDir === "string" && sourceDir.trim() ? sourceDir : undefined),
    });
    if (cacheCheck.status === "unreadable") {
      errors.push(`unreadable Claude plugin registry: ${cacheCheck.detail}`);
    }
  }
  if (gemini && typeof sourceDir === "string" && sourceDir.trim()) {
    const gTarget = resolve(join(resolve(gemini), "config", "plugins", "tedy"));
    if (resolve(sourceDir) === gTarget) {
      errors.push(`sourceDir cannot equal target Antigravity plugin directory: ${gTarget}`);
    }
  }
  for (const checkFn of extraChecks) {
    try {
      const res = typeof checkFn === "function" ? checkFn() : null;
      if (res && !res.ok && Array.isArray(res.errors)) errors.push(...res.errors);
    } catch (error) {
      errors.push(`host precheck error: ${error.message}`);
    }
  }
  for (const cDir of normalizeCodexList(codex)) {
    const res = precheckCodexTarget({ sourceDir, codex: cDir });
    if (!res.ok) errors.push(...res.errors);
  }
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}
