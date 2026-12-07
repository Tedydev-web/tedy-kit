import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

const RETIRED_MCP = new Set(["context-mode", "claude-mem"]);
const DEAD_WIN_HOOK = /^[A-Za-z]:[\\/]|WindowsPowerShell/i;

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

export function computeTargetHashes({ gemini, t3Providers }) {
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

export function saveTargetHashes(state, { gemini, t3Providers }) {
  mkdirSync(state, { recursive: true });
  const snap = computeTargetHashes({ gemini, t3Providers });
  const targetFile = join(state, "target-hashes.json");
  writeFileSync(
    targetFile,
    `${JSON.stringify({ updatedAt: new Date().toISOString(), gemini: resolve(gemini), hashes: snap.hashes }, null, 2)}\n`,
    "utf8",
  );
  return { targetFile, fileCount: Object.keys(snap.hashes).length };
}

export function verifyTargetSync({ state, gemini, t3Providers, sourceProblems = [] }) {
  const targetFile = join(state, "target-hashes.json");
  const current = computeTargetHashes({ gemini, t3Providers });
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

export function auditHostSecurity({ gemini, t3Providers, claudeSettings }) {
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
  if (process.platform !== "win32" && existsSync(geminiSettings)) {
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

  if (claudeSettings && existsSync(claudeSettings)) {
    try {
      const parsed = JSON.parse(readFileSync(claudeSettings, "utf8"));
      for (const [event, groups] of Object.entries(parsed?.hooks ?? {})) {
        if (!Array.isArray(groups)) continue;
        for (const g of groups) {
          for (const h of g?.hooks ?? []) {
            const cmd = String(h?.command ?? "");
            if (cmd && !cmd.includes("tedy") && !cmd.includes("gate-dispatch.mjs") && !cmd.includes("session-hooks.mjs")) {
              findings.push({ kind: "third-party-hook", host: "claude", event, path: claudeSettings, command: cmd.slice(0, 120) });
            }
          }
        }
      }
      if (parsed?.permissions?.defaultMode === "bypassPermissions") {
        findings.push({ kind: "dangerous-permission-mode", host: "claude", mode: "bypassPermissions", path: claudeSettings });
      }
      if (parsed?.enableAllProjectMcpServers === true) {
        findings.push({ kind: "unscoped-project-mcp", host: "claude", path: claudeSettings });
      }
      const allowRules = Array.isArray(parsed?.permissions?.allow) ? parsed.permissions.allow : [];
      for (const rule of allowRules) {
        if (typeof rule === "string" && /^Bash(?:\(\*\))?$/i.test(rule.trim())) {
          findings.push({ kind: "wildcard-bash-allow", host: "claude", rule: rule.trim(), path: claudeSettings });
        }
      }
    } catch {}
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

export function uninstallHostTargets({ gemini, t3Providers, state, dryRun = false }) {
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
  return { dryRun, removed };
}
