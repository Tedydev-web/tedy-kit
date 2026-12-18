import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { syncAntigravity } from "./antigravity-build.mjs";
import { isManagedCodexHookCommand, syncCodex } from "./codex-build.mjs";
import { uninstallHostTargets } from "./host-sync.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const PLUGIN_ROOT = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const REPO_ROOT = resolve(PLUGIN_ROOT, "..");
const RUNTIME_DIRS = ["gates", "lib", "scripts", "deployers", "trackers"];
const TRANSFORMED_MD_DIRS = new Set(["deployers", "trackers"]);
const FORBIDDEN_BUNDLE_TOP = new Set(["evals", "tests", ".git", "node_modules"]);
const CLAUDE_ONLY_LEAK_RE = /(?:\bAskUserQuestion\b|\$\{CLAUDE_PLUGIN_ROOT\}|\/tedy:(?:advisor|dev|devops|pending|pm|reconcile|review-pr|setup|tester)\b)/;
const SAFE_SKILL_ID_RE = /^[a-z0-9-]+$/;

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function walkTree(rootDir, relPrefix = "", out = { files: [], symlinks: [] }) {
  const cur = relPrefix ? join(rootDir, relPrefix) : rootDir;
  if (!existsSync(cur)) return out;
  const entries = readdirSync(cur, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      out.symlinks.push(rel);
    } else if (entry.isDirectory()) {
      walkTree(rootDir, rel, out);
    } else if (entry.isFile()) {
      out.files.push(rel);
    }
  }
  return out;
}

function hashTree(rootDir) {
  const { files, symlinks } = walkTree(rootDir);
  const map = {};
  for (const rel of files) {
    map[rel] = sha256File(join(rootDir, rel));
  }
  return { map, symlinks };
}

function hasFrontmatterName(markdownText, expectedName) {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(String(markdownText ?? "").replace(/\r\n?/g, "\n"));
  if (!match) return false;
  return match[1]
    .split("\n")
    .some((line) => {
      const m = /^name:\s*(.+)$/.exec(line);
      return Boolean(m && m[1].trim() === expectedName);
    });
}

function pathExistsOrSymlink(targetPath) {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function runDistributionAcceptance({ sourceDir = PLUGIN_ROOT, manifestPath = join(REPO_ROOT, "kit.manifest.json") } = {}) {
  const srcRoot = resolve(sourceDir);
  const claudeManifest = JSON.parse(readFileSync(join(srcRoot, ".claude-plugin", "plugin.json"), "utf8"));
  const kitManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const scratch = mkdtempSync(join(tmpdir(), "tedy-dist-accept-"));
  const invariants = [];
  let bundleFileCount = 0;
  let verifiedRuntimeFiles = 0;

  try {
    const geminiDir = join(scratch, "gemini");
    const pluginsRoot = join(geminiDir, "config", "plugins");
    const targetPlugin = join(pluginsRoot, "tedy");
    const siblingPlugin = join(pluginsRoot, "other-plugin");
    const profileDir = join(scratch, "profile");
    const stateDir = join(scratch, "state");
    const t3Providers = join(scratch, "t3-providers");
    const t3ProvA = join(t3Providers, "prov-alpha");
    const noSharedCore = join(scratch, "absent-shared-core.md");
    for (const d of [pluginsRoot, siblingPlugin, profileDir, stateDir, t3ProvA]) {
      mkdirSync(d, { recursive: true });
    }

    const profileMarker = `${JSON.stringify({ preserved: true, marker: "dist-accept-v054" }, null, 2)}\n`;
    writeFileSync(join(profileDir, "config.json"), profileMarker, "utf8");
    writeFileSync(join(profileDir, "rules.md"), "# User rules\nUse AskUserQuestion for one-way doors.\n", "utf8");
    const siblingManifest = `${JSON.stringify({ name: "other-plugin", version: "1.0.0" }, null, 2)}\n`;
    writeFileSync(join(siblingPlugin, "plugin.json"), siblingManifest, "utf8");
    const userGeminiCustom = "# User custom instructions\nKeep this unrelated section intact.";
    writeFileSync(join(geminiDir, "GEMINI.md"), `${userGeminiCustom}\n`, "utf8");

    const syncOpts = {
      sourceDir: srcRoot,
      gemini: geminiDir,
      t3Providers,
      profile: profileDir,
      sharedCoreFile: noSharedCore,
      env: { TEDY_STATE_DIR: stateDir },
    };
    const initialSync = syncAntigravity(syncOpts);
    const { map: initialTree, symlinks: bundleSymlinks } = hashTree(targetPlugin);
    const allRelFiles = Object.keys(initialTree);
    bundleFileCount = allRelFiles.length;

    const inv1Errors = [];
    if (bundleSymlinks.length > 0) {
      inv1Errors.push(`unexpected symlinks inside built bundle: ${bundleSymlinks.join(", ")}`);
    }
    const agyManifestPath = join(targetPlugin, "plugin.json");
    if (!existsSync(agyManifestPath)) {
      inv1Errors.push("missing built Antigravity plugin.json");
    } else {
      const agyManifest = JSON.parse(readFileSync(agyManifestPath, "utf8"));
      if (agyManifest.version !== claudeManifest.version) {
        inv1Errors.push(`version mismatch: agy=${agyManifest.version} claude=${claudeManifest.version}`);
      }
      if (agyManifest.name !== "tedy") {
        inv1Errors.push(`unexpected plugin name: ${agyManifest.name}`);
      }
    }
    for (const rel of allRelFiles) {
      const top = rel.split("/")[0];
      if (FORBIDDEN_BUNDLE_TOP.has(top)) {
        inv1Errors.push(`forbidden dev artifact shipped in bundle: ${rel}`);
      }
      if (rel.endsWith(".md")) {
        const text = readFileSync(join(targetPlugin, rel), "utf8");
        const leak = CLAUDE_ONLY_LEAK_RE.exec(text);
        if (leak) inv1Errors.push(`Claude-only token "${leak[0]}" leaked into ${rel}`);
      }
    }
    const compiledRulesPath = join(geminiDir, "tedy-rules.agy.md");
    if (!existsSync(compiledRulesPath)) {
      inv1Errors.push("syncAntigravity did not emit tedy-rules.agy.md");
    } else if (CLAUDE_ONLY_LEAK_RE.test(readFileSync(compiledRulesPath, "utf8"))) {
      inv1Errors.push("Claude-only token leaked into tedy-rules.agy.md");
    }
    if (!initialSync.linkedProviders.includes("prov-alpha")) {
      inv1Errors.push("syncAntigravity did not link T3 provider directory");
    }
    invariants.push({
      id: "clean-room-build-and-purity",
      ok: inv1Errors.length === 0,
      detail: inv1Errors.length === 0 ? `${bundleFileCount} files clean via syncAntigravity` : inv1Errors.join("; "),
      errors: inv1Errors,
    });

    const inv2Errors = [];
    const expectedSkills = Array.isArray(kitManifest?.skills)
      ? kitManifest.skills.map((s) => s.id)
      : readdirSync(join(srcRoot, "skills"), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort(cmp);
    for (const skillId of expectedSkills) {
      if (typeof skillId !== "string" || !SAFE_SKILL_ID_RE.test(skillId)) {
        inv2Errors.push(`unsafe skill id "${String(skillId)}"`);
        continue;
      }
      const claudeSkill = join(srcRoot, "skills", skillId, "SKILL.md");
      const agySkill = join(targetPlugin, "skills", `tedy-${skillId}`, "SKILL.md");
      if (!existsSync(claudeSkill)) inv2Errors.push(`missing Claude skill ${skillId}`);
      if (!existsSync(agySkill)) {
        inv2Errors.push(`missing Antigravity skill tedy-${skillId}`);
      } else if (!hasFrontmatterName(readFileSync(agySkill, "utf8"), `tedy-${skillId}`)) {
        inv2Errors.push(`invalid compiled frontmatter name for tedy-${skillId}`);
      }
    }
    for (const dir of RUNTIME_DIRS) {
      const srcDir = join(srcRoot, dir);
      if (!existsSync(srcDir)) continue;
      const { files: srcFiles, symlinks: srcSymlinks } = walkTree(srcDir);
      if (srcSymlinks.length > 0) {
        inv2Errors.push(`unexpected symlinks in source ${dir}: ${srcSymlinks.join(", ")}`);
      }
      for (const rel of srcFiles) {
        const srcFile = join(srcDir, rel);
        const dstFile = join(targetPlugin, dir, rel);
        if (!existsSync(dstFile)) {
          inv2Errors.push(`missing runtime file ${dir}/${rel}`);
          continue;
        }
        verifiedRuntimeFiles += 1;
        if (TRANSFORMED_MD_DIRS.has(dir) && rel.endsWith(".md")) {
          if (CLAUDE_ONLY_LEAK_RE.test(readFileSync(dstFile, "utf8"))) {
            inv2Errors.push(`Claude-only token leaked into transformed ${dir}/${rel}`);
          }
          continue;
        }
        if (sha256File(srcFile) !== sha256File(dstFile)) {
          inv2Errors.push(`SHA-256 mismatch on ${dir}/${rel}`);
        }
        if (dir === "scripts" && rel.endsWith(".mjs")) {
          if ((statSync(dstFile).mode & 0o100) === 0) {
            inv2Errors.push(`script lacks owner execute bit: ${dir}/${rel}`);
          }
        }
      }
    }
    invariants.push({
      id: "byte-parity-and-manifest-completeness",
      ok: inv2Errors.length === 0,
      detail: inv2Errors.length === 0 ? `${expectedSkills.length} skills and ${verifiedRuntimeFiles} runtime files (including trackers) SHA-256 verified` : inv2Errors.join("; "),
      errors: inv2Errors,
    });

    const inv3Errors = [];
    const staleSkillDir = join(targetPlugin, "skills", "tedy-legacy-removed");
    mkdirSync(staleSkillDir, { recursive: true });
    writeFileSync(join(staleSkillDir, "SKILL.md"), "---\nname: tedy-legacy-removed\n---\nstale\n", "utf8");
    const tamperedRuntime = join(targetPlugin, "lib", "cli-exit.mjs");
    if (existsSync(tamperedRuntime)) {
      writeFileSync(tamperedRuntime, "export function exitAfterOutput() { return -1; }\n", "utf8");
    }
    syncAntigravity(syncOpts);
    if (existsSync(staleSkillDir)) {
      inv3Errors.push("stale removed skill survived upgrade syncAntigravity");
    }
    const { map: upgradedTree } = hashTree(targetPlugin);
    if (JSON.stringify(upgradedTree) !== JSON.stringify(initialTree)) {
      inv3Errors.push("upgrade syncAntigravity did not restore byte-identical SHA-256 tree");
    }
    if (readFileSync(join(profileDir, "config.json"), "utf8") !== profileMarker) {
      inv3Errors.push("isolated user profile config was mutated during upgrade syncAntigravity");
    }
    const syncedGemini = readFileSync(join(geminiDir, "GEMINI.md"), "utf8");
    if (!syncedGemini.includes(userGeminiCustom)) {
      inv3Errors.push("user custom lines in GEMINI.md were lost during syncAntigravity");
    }
    invariants.push({
      id: "upgrade-idempotency-and-stale-cleanup",
      ok: inv3Errors.length === 0,
      detail: inv3Errors.length === 0 ? "stale files removed and SHA-256 tree restored via syncAntigravity" : inv3Errors.join("; "),
      errors: inv3Errors,
    });

    const inv4Errors = [];
    const uninstallRes = uninstallHostTargets({ gemini: geminiDir, t3Providers, state: stateDir, dryRun: false });
    if (pathExistsOrSymlink(targetPlugin)) {
      inv4Errors.push("target plugin directory remained after uninstallHostTargets");
    }
    if (pathExistsOrSymlink(compiledRulesPath)) {
      inv4Errors.push("tedy-rules.agy.md remained after uninstallHostTargets");
    }
    if (pathExistsOrSymlink(join(stateDir, "target-hashes.json"))) {
      inv4Errors.push("target-hashes.json remained after uninstallHostTargets");
    }
    const remainingEntries = readdirSync(pluginsRoot).sort(cmp);
    if (remainingEntries.some((entry) => entry.startsWith("tedy"))) {
      inv4Errors.push(`leftover tedy entries after uninstallHostTargets: ${remainingEntries.join(", ")}`);
    }
    if (!existsSync(join(siblingPlugin, "plugin.json")) || readFileSync(join(siblingPlugin, "plugin.json"), "utf8") !== siblingManifest) {
      inv4Errors.push("unrelated sibling plugin was damaged during uninstallHostTargets");
    }
    if (readFileSync(join(profileDir, "config.json"), "utf8") !== profileMarker) {
      inv4Errors.push("user profile config was damaged during uninstallHostTargets");
    }
    const afterGemini = existsSync(join(geminiDir, "GEMINI.md")) ? readFileSync(join(geminiDir, "GEMINI.md"), "utf8") : "";
    if (!afterGemini.includes(userGeminiCustom) || /@\[(?:shared-core|tedy-rules)\]\(/.test(afterGemini)) {
      inv4Errors.push("GEMINI.md did not strip managed imports cleanly while preserving user lines");
    }
    if (uninstallRes.removed.length === 0) {
      inv4Errors.push("uninstallHostTargets reported zero removed paths");
    }
    invariants.push({
      id: "uninstall-cleanliness-and-sibling-preservation",
      ok: inv4Errors.length === 0,
      detail: inv4Errors.length === 0 ? `uninstallHostTargets removed ${uninstallRes.removed.length} targets; sibling plugin and base profile intact` : inv4Errors.join("; "),
      errors: inv4Errors,
    });

    return {
      ok: invariants.every((inv) => inv.ok),
      version: claudeManifest.version,
      bundleFileCount,
      verifiedRuntimeFiles,
      invariants,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runCodexDistributionAcceptance({ sourceDir = PLUGIN_ROOT, manifestPath = join(REPO_ROOT, "kit.manifest.json") } = {}) {
  const srcRoot = resolve(sourceDir);
  const claudeManifest = JSON.parse(readFileSync(join(srcRoot, ".claude-plugin", "plugin.json"), "utf8"));
  const kitManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : null;
  const scratch = mkdtempSync(join(tmpdir(), "tedy-codex-dist-accept-"));
  const errors = [];

  try {
    const codexDir = join(scratch, "codex");
    const targetPlugin = join(codexDir, "plugins", "tedy");
    const skillsRoot = join(codexDir, "skills");
    const profileDir = join(scratch, "profile");
    const stateDir = join(scratch, "state");
    const noSharedCore = join(scratch, "absent-shared-core.md");
    for (const d of [codexDir, profileDir, stateDir]) mkdirSync(d, { recursive: true });

    const profileMarker = `${JSON.stringify({ preserved: true, marker: "codex-dist-accept" }, null, 2)}\n`;
    writeFileSync(join(profileDir, "config.json"), profileMarker, "utf8");
    writeFileSync(join(profileDir, "rules.md"), "# User rules\nUse AskUserQuestion for one-way doors.\n", "utf8");
    const userAgentsCustom = "# User custom Codex instructions\nKeep this unrelated section intact.";
    writeFileSync(join(codexDir, "AGENTS.md"), `${userAgentsCustom}\n`, "utf8");
    const userHookCmd = "echo user-custom-codex-hook";
    writeFileSync(
      join(codexDir, "hooks.json"),
      `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: userHookCmd }] }] } }, null, 2)}\n`,
      "utf8",
    );

    const syncOpts = {
      sourceDir: srcRoot,
      codex: codexDir,
      profile: profileDir,
      sharedCoreFile: noSharedCore,
      env: { TEDY_STATE_DIR: stateDir },
    };
    syncCodex(syncOpts);
    const { map: initialTree, symlinks: bundleSymlinks } = hashTree(targetPlugin);
    if (bundleSymlinks.length > 0) {
      errors.push(`unexpected symlinks inside built Codex bundle: ${bundleSymlinks.join(", ")}`);
    }
    const codexManifestPath = join(targetPlugin, ".codex-plugin", "plugin.json");
    if (!existsSync(codexManifestPath)) {
      errors.push("missing built Codex .codex-plugin/plugin.json");
    } else {
      const codexManifest = JSON.parse(readFileSync(codexManifestPath, "utf8"));
      if (codexManifest.version !== claudeManifest.version) {
        errors.push(`codex version mismatch: codex=${codexManifest.version} claude=${claudeManifest.version}`);
      }
      if (codexManifest.name !== "tedy") {
        errors.push(`unexpected Codex plugin name: ${codexManifest.name}`);
      }
    }
    for (const rel of Object.keys(initialTree)) {
      const top = rel.split("/")[0];
      if (FORBIDDEN_BUNDLE_TOP.has(top)) {
        errors.push(`forbidden dev artifact shipped in Codex bundle: ${rel}`);
      }
      if (rel.endsWith(".md")) {
        const leak = CLAUDE_ONLY_LEAK_RE.exec(readFileSync(join(targetPlugin, rel), "utf8"));
        if (leak) errors.push(`Claude-only token "${leak[0]}" leaked into Codex ${rel}`);
      }
    }
    const expectedSkills = Array.isArray(kitManifest?.skills)
      ? kitManifest.skills.map((s) => s.id)
      : readdirSync(join(srcRoot, "skills"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(cmp);
    for (const skillId of expectedSkills) {
      const linkPath = join(skillsRoot, `tedy-${skillId}`);
      if (!pathExistsOrSymlink(linkPath)) {
        errors.push(`missing Codex skill symlink tedy-${skillId}`);
      }
      const skillFile = join(targetPlugin, "skills", `tedy-${skillId}`, "SKILL.md");
      if (!existsSync(skillFile) || !hasFrontmatterName(readFileSync(skillFile, "utf8"), `tedy-${skillId}`)) {
        errors.push(`invalid Codex compiled skill frontmatter for tedy-${skillId}`);
      }
    }
    const extractCodexHookCommands = (parsed) =>
      Object.values(parsed?.hooks ?? {}).flatMap((groups) =>
        (Array.isArray(groups) ? groups : []).flatMap((group) =>
          (Array.isArray(group?.hooks) ? group.hooks : []).map((h) => String(h?.command ?? "")),
        ),
      );
    const syncedHooks = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"));
    const syncedHookCmds = extractCodexHookCommands(syncedHooks);
    if (!syncedHookCmds.includes(userHookCmd) || !syncedHookCmds.some(isManagedCodexHookCommand)) {
      errors.push("syncCodex did not inject managed hooks alongside preserved user hook");
    }
    for (const ev of ["SessionStart", "PreToolUse", "PostToolUse", "PreCompact", "Stop"]) {
      const evCmds = (Array.isArray(syncedHooks?.hooks?.[ev]) ? syncedHooks.hooks[ev] : []).flatMap((g) =>
        (Array.isArray(g?.hooks) ? g.hooks : []).map((h) => String(h?.command ?? "")),
      );
      if (!evCmds.some(isManagedCodexHookCommand)) {
        errors.push(`syncCodex missing managed Codex hook for ${ev}`);
      }
    }
    const syncedAgents = readFileSync(join(codexDir, "AGENTS.md"), "utf8");
    if (!syncedAgents.includes(userAgentsCustom) || !syncedAgents.includes("<!-- tedy-kit:begin -->")) {
      errors.push("syncCodex did not preserve user AGENTS.md alongside managed block");
    }

    const staleSkillDir = join(targetPlugin, "skills", "tedy-legacy-removed");
    mkdirSync(staleSkillDir, { recursive: true });
    writeFileSync(join(staleSkillDir, "SKILL.md"), "---\nname: tedy-legacy-removed\n---\nstale\n", "utf8");
    const tamperedRuntime = join(targetPlugin, "lib", "cli-exit.mjs");
    if (existsSync(tamperedRuntime)) {
      writeFileSync(tamperedRuntime, "export function exitAfterOutput() { return -1; }\n", "utf8");
    }
    syncCodex(syncOpts);
    if (existsSync(staleSkillDir)) {
      errors.push("stale removed skill survived upgrade syncCodex");
    }
    const { map: upgradedTree } = hashTree(targetPlugin);
    if (JSON.stringify(upgradedTree) !== JSON.stringify(initialTree)) {
      errors.push("upgrade syncCodex did not restore byte-identical SHA-256 tree");
    }

    uninstallHostTargets({
      gemini: join(scratch, "absent-gemini"),
      t3Providers: join(scratch, "absent-t3"),
      codex: [codexDir],
      state: stateDir,
      dryRun: false,
    });
    if (pathExistsOrSymlink(targetPlugin)) {
      errors.push("Codex plugin directory remained after uninstallHostTargets");
    }
    const remainingLinks = existsSync(skillsRoot) ? readdirSync(skillsRoot).filter((n) => n.startsWith("tedy-")) : [];
    if (remainingLinks.length > 0) {
      errors.push(`leftover Codex skill symlinks after uninstallHostTargets: ${remainingLinks.join(", ")}`);
    }
    const afterAgents = readFileSync(join(codexDir, "AGENTS.md"), "utf8");
    if (!afterAgents.includes(userAgentsCustom) || afterAgents.includes("<!-- tedy-kit:begin -->")) {
      errors.push("uninstallHostTargets failed to strip managed block cleanly from Codex AGENTS.md");
    }
    const afterHooks = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"));
    const afterHookCmds = extractCodexHookCommands(afterHooks);
    if (!afterHookCmds.includes(userHookCmd) || afterHookCmds.some(isManagedCodexHookCommand)) {
      errors.push("uninstallHostTargets failed to strip managed Codex hooks while preserving user hook");
    }
    if (readFileSync(join(profileDir, "config.json"), "utf8") !== profileMarker) {
      errors.push("isolated user profile config was damaged during Codex lifecycle");
    }

    return { ok: errors.length === 0, version: claudeManifest.version, bundleFileCount: Object.keys(initialTree).length, errors };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function runArchiveExportSmoke(repo = REPO_ROOT, { ref = "HEAD" } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), "tedy-archive-smoke-"));
  const archiveDir = join(scratch, "export");
  const isoHome = join(scratch, "home");
  const errors = [];
  let agyResult = null;
  let codexResult = null;

  try {
    mkdirSync(archiveDir, { recursive: true });
    mkdirSync(isoHome, { recursive: true });
    const gitEnv = scrubGitEnv(process.env);
    const tarBuf = execFileSync("git", [...SAFE_GIT_FLAGS, "-C", resolve(repo), "archive", "--format=tar", ref], {
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      env: gitEnv,
    });
    execFileSync("tar", ["-xf", "-", "-C", archiveDir], {
      input: tarBuf,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });

    if (existsSync(join(archiveDir, ".git"))) {
      errors.push("archive export unexpectedly contains .git");
    }
    if (existsSync(join(archiveDir, "docs", "prior-art", "private"))) {
      errors.push("archive export leaked gitignored docs/prior-art/private");
    }
    const manifestPath = join(archiveDir, "kit.manifest.json");
    const pluginDir = join(archiveDir, "plugin");
    const pluginJson = JSON.parse(readFileSync(join(pluginDir, ".claude-plugin", "plugin.json"), "utf8"));

    agyResult = runDistributionAcceptance({ sourceDir: pluginDir, manifestPath });
    if (!agyResult.ok) {
      for (const inv of agyResult.invariants.filter((i) => !i.ok)) {
        errors.push(`archive agy ${inv.id}: ${inv.detail}`);
      }
    }
    codexResult = runCodexDistributionAcceptance({ sourceDir: pluginDir, manifestPath });
    if (!codexResult.ok) {
      for (const err of codexResult.errors) errors.push(`archive codex: ${err}`);
    }

    const cliEnv = {
      ...gitEnv,
      HOME: isoHome,
      TEDY_PROFILE_DIR: join(isoHome, ".config", "tedy"),
      TEDY_STATE_DIR: join(isoHome, ".local", "state", "tedy"),
      TEDY_CODEX_DIR: join(isoHome, ".codex"),
    };
    const cliPath = join(archiveDir, "bin", "tedy.mjs");
    const helpOut = execFileSync(process.execPath, [cliPath, "--help"], { cwd: archiveDir, env: cliEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (!helpOut.includes("tedy ")) {
      errors.push("archive bin/tedy.mjs --help did not print usage");
    }
    const verOut = execFileSync(process.execPath, [cliPath, "version"], { cwd: archiveDir, env: cliEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    if (!verOut.includes(pluginJson.version)) {
      errors.push(`archive bin/tedy.mjs version ("${verOut}") did not match plugin.json (${pluginJson.version})`);
    }

    return {
      ok: errors.length === 0,
      ref,
      version: pluginJson.version,
      agyOk: Boolean(agyResult?.ok),
      codexOk: Boolean(codexResult?.ok),
      errors,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
