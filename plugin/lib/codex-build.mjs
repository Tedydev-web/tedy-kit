import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readT3CodexHomes } from "./codex-transcripts.mjs";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";

const DEFAULT_SOURCE = fileURLToPath(new URL("../", import.meta.url));
const FALLBACK_ROLES = ["advisor", "dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup", "tester"];
const COPY_CODE_DIRS = ["gates", "lib", "scripts", "deployers", "trackers"];
const MANAGED_BEGIN = "<!-- tedy-kit:begin -->";
const MANAGED_END = "<!-- tedy-kit:end -->";
const CODEX_HOOK_MARKER = "codex-hook";
const CODEX_HOOKS_DESCRIPTION = "Codex lifecycle hooks (includes tedy-kit managed entries)";
const CODEX_SKILL_TRIGGERS = {
  advisor: "research, design and architecture questions, and changes to tedy-kit itself",
  dev: "implement a task, fix a bug or a failing test, answer review comments on the user's own pull request",
  devops: "infrastructure, deployment, CI/CD, secrets, or an incident on a running system",
  pending: "show what waits on the user, and archive a finished draft",
  pm: "create or update tracker tasks, draft or check Google Doc and Figma comments",
  reconcile: "compare one scope across the PRD, Figma, the backend contract and the frontend",
  "review-pr": "review a teammate's pull request, or go on with a review draft",
  setup: "build or change the project map or a setting of the kit, or explain the kit",
  tester: "test a task, a branch or a fix in the running app and capture evidence",
};

export function codexDir(env = process.env) {
  const explicit = env.TEDY_CODEX_DIR || env.CODEX_HOME;
  if (explicit) return resolve(expandHome(explicit));
  return join(env.HOME || homedir(), ".codex");
}

function safeReal(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

export function t3CodexHomePaths(env = process.env) {
  const home = env.HOME || homedir();
  const t3Home = env.T3CODE_HOME ? resolve(expandHome(env.T3CODE_HOME)) : join(home, ".t3");
  const settingsFile = env.TEDY_T3_SETTINGS || join(t3Home, "userdata", "settings.json");
  return readT3CodexHomes(settingsFile, home);
}

export function discoverCodexDirs(env = process.env) {
  if (env.TEDY_CODEX_DIR) return [resolve(expandHome(env.TEDY_CODEX_DIR))];
  const candidates = [codexDir(env), ...t3CodexHomePaths(env)];
  const seen = new Set();
  const unique = [];
  for (const dir of candidates) {
    const key = safeReal(dir);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(dir);
  }
  return unique;
}

export function activeCodexDirs(env = process.env) {
  if (env.TEDY_CODEX_DIR) return [resolve(expandHome(env.TEDY_CODEX_DIR))];
  return discoverCodexDirs(env).filter((dir) => existsSync(dir));
}

function writeAtomicText(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, filePath);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

function pathExistsOrSymlink(target) {
  try {
    lstatSync(target);
    return true;
  } catch {
    return false;
  }
}

function discoverRoles(sourceDir = DEFAULT_SOURCE) {
  const skillsRoot = join(sourceDir, "skills");
  if (!existsSync(skillsRoot)) return FALLBACK_ROLES;
  const found = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(skillsRoot, entry.name, "SKILL.md")))
    .map((entry) => (entry.name.startsWith("tedy-") ? entry.name.slice(5) : entry.name))
    .sort();
  return found.length ? found : FALLBACK_ROLES;
}

function splitFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return match ? { front: match[1], body: match[2] } : { front: null, body: text };
}

export function rewriteMarkdownBodyForCodex(text, targetDir, roles = discoverRoles()) {
  const roleAlt = roles.join("|");
  return String(text ?? "")
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", targetDir)
    .replace(new RegExp(`skills/(${roleAlt})/`, "g"), "skills/tedy-$1/")
    .replaceAll("/tedy:*", "$tedy-*")
    .replace(new RegExp(`/tedy:(${roleAlt})\\b`, "g"), "$$tedy-$1")
    .replace(new RegExp(`\\btedy:(${roleAlt})\\b`, "g"), "tedy-$1")
    .replaceAll("tedy:reviewer", "tedy-reviewer")
    .replaceAll("tedy:test-runner", "tedy-test-runner")
    .replaceAll("AskUserQuestion", "request_user_input")
    .replaceAll("run /reload-plugins in this session", "run `tedy sync`")
    .replaceAll("/reload-plugins", "tedy sync");
}

export function compileRulesForCodex(text, pluginTarget = "~/.codex/plugins/tedy") {
  return rewriteMarkdownBodyForCodex(String(text ?? ""), pluginTarget);
}

function compileSkillFileForCodex(text, targetDir, role, roles) {
  const roleAlt = roles.join("|");
  const { front, body } = splitFrontmatter(text);
  const nextFront = front
    ? front
        .replace(new RegExp(`^name:\\s*${role}\\s*$`, "m"), `name: tedy-${role}`)
        .replace(/^argument-hint:.*\n?/gm, "")
        .replaceAll("/tedy:*", "$tedy-*")
        .replace(new RegExp(`/tedy:(${roleAlt})\\b`, "g"), "$$tedy-$1")
        .trimEnd()
    : null;
  const nextBody = rewriteMarkdownBodyForCodex(body, targetDir, roles);
  return nextFront ? `---\n${nextFront}\n---\n${nextBody}` : nextBody;
}

function copyTree(src, dst, transform) {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === "evals" || entry.name === "tests" || entry.name === ".DS_Store") continue;
    const from = join(src, entry.name);
    const to = join(dst, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to, transform);
    } else if (entry.isFile()) {
      const content = readFileSync(from);
      if (transform && /\.(?:md|json|txt)$/i.test(entry.name)) {
        writeFileSync(to, transform(content.toString("utf8"), from, to), "utf8");
      } else {
        writeFileSync(to, content);
      }
      const mode = lstatSync(from).mode;
      if (mode & 0o111) chmodSync(to, 0o755);
    }
  }
}

export function buildCodexPlugin(targetDir, { sourceDir = DEFAULT_SOURCE } = {}) {
  const src = resolve(sourceDir);
  const dst = resolve(targetDir);
  const manifestFile = join(src, ".claude-plugin", "plugin.json");
  if (!existsSync(manifestFile)) throw new Error(`missing canonical plugin manifest: ${manifestFile}`);
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const roles = discoverRoles(src);
  const parent = dirname(dst);
  const stagingRoot = join(dirname(parent), ".tedy-staging");
  mkdirSync(parent, { recursive: true });
  mkdirSync(stagingRoot, { recursive: true });
  const stage = join(stagingRoot, `codex-stage-${process.pid}-${Date.now()}`);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  try {
    for (const dir of COPY_CODE_DIRS) {
      const from = join(src, dir);
      if (!existsSync(from)) continue;
      if (dir === "deployers" || dir === "trackers") {
        copyTree(from, join(stage, dir), (text, srcFile) =>
          srcFile.endsWith(".md") ? rewriteMarkdownBodyForCodex(text, dst, roles) : text,
        );
      } else {
        copyTree(from, join(stage, dir));
      }
    }
    const sharedFrom = join(src, "shared");
    if (existsSync(sharedFrom)) {
      copyTree(sharedFrom, join(stage, "shared"), (text, from) =>
        from.endsWith(".md") ? rewriteMarkdownBodyForCodex(text, dst, roles) : text,
      );
    }
    for (const role of roles) {
      const roleSrc = join(src, "skills", role);
      const roleDst = join(stage, "skills", `tedy-${role}`);
      copyTree(roleSrc, roleDst, (text, from) => {
        if (from.endsWith("SKILL.md")) return compileSkillFileForCodex(text, dst, role, roles);
        if (from.endsWith(".md")) return rewriteMarkdownBodyForCodex(text, dst, roles);
        return text;
      });
    }
    mkdirSync(join(stage, ".codex-plugin"), { recursive: true });
    writeFileSync(
      join(stage, ".codex-plugin", "plugin.json"),
      `${JSON.stringify(
        {
          name: manifest.name || "tedy",
          version: manifest.version,
          description: manifest.description || "Role-based development, review, QA, and advisory workflows for Codex CLI",
          skills: "./skills/",
          interface: {
            displayName: "Tedy Kit",
            shortDescription: "Role workflows and project maps",
            category: "Developer Tools",
          },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const backup = join(stagingRoot, `codex-old-${process.pid}-${Date.now()}`);
    const hadOld = pathExistsOrSymlink(dst);
    if (hadOld) renameSync(dst, backup);
    try {
      renameSync(stage, dst);
    } catch (error) {
      if (hadOld && pathExistsOrSymlink(backup) && !pathExistsOrSymlink(dst)) renameSync(backup, dst);
      throw error;
    }
    if (hadOld) rmSync(backup, { recursive: true, force: true });
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  return { pluginDir: dst, version: manifest.version, roles };
}

export function isManagedCodexHookCommand(command) {
  const cmd = String(command ?? "");
  return cmd.includes(` ${CODEX_HOOK_MARKER} `) && (cmd.includes("tedy.mjs") || cmd.includes("/plugins/tedy/"));
}

function stripManagedCodexHooks(existingRaw) {
  const base = existingRaw && typeof existingRaw === "object" && !Array.isArray(existingRaw) ? existingRaw : {};
  const existingHooks = base.hooks && typeof base.hooks === "object" && !Array.isArray(base.hooks) ? base.hooks : {};
  const nextHooks = {};
  let removed = 0;
  for (const [event, groups] of Object.entries(existingHooks)) {
    const before = removed;
    const keptGroups = !Array.isArray(groups) ? groups : groups.flatMap((group) => {
      if (!Array.isArray(group?.hooks)) return [group];
      const keptHandlers = group.hooks.filter((h) => !isManagedCodexHookCommand(h?.command));
      if (keptHandlers.length === group.hooks.length) return [group];
      removed += group.hooks.length - keptHandlers.length;
      return keptHandlers.length ? [{ ...group, hooks: keptHandlers }] : [];
    });
    if (removed === before || keptGroups.length) nextHooks[event] = keptGroups;
  }
  return { cleaned: { ...base, hooks: nextHooks }, removed };
}

function readCodexHooks(file) {
  try {
    if (!statSync(file).isFile()) throw new Error("it is not a regular file");
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("it holds no JSON object");
    return parsed;
  } catch (error) {
    throw new Error(`invalid Codex hooks file ${file}: ${error.message}`);
  }
}

export function removeManagedCodexHooks(codex, { dryRun = false } = {}) {
  const file = join(codex, "hooks.json");
  if (!existsSync(file)) return 0;
  const { cleaned, removed } = stripManagedCodexHooks(readCodexHooks(file));
  if (!removed || dryRun) return removed;
  if (cleaned.description === CODEX_HOOKS_DESCRIPTION) delete cleaned.description;
  const nothingLeft = Object.keys(cleaned).length === 1 && !Object.keys(cleaned.hooks).length;
  if (nothingLeft && !lstatSync(file).isSymbolicLink()) {
    rmSync(file);
    return removed;
  }
  const real = realpathSync(file);
  const { mode } = statSync(real);
  writeAtomicText(real, `${JSON.stringify(cleaned, null, 2)}\n`);
  chmodSync(real, mode & 0o777);
  return removed;
}

function ensureSymlink(linkPath, targetPath) {
  let st = null;
  try {
    st = lstatSync(linkPath);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (st) {
    if (st.isSymbolicLink()) {
      try {
        if (realpathSync(linkPath) === realpathSync(targetPath)) return { linked: true, skipped: false };
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      unlinkSync(linkPath);
    } else {
      return { linked: false, skipped: true };
    }
  }
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(targetPath, linkPath);
  return { linked: true, skipped: false };
}

function countMarkerOccurrences(text, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const next = text.indexOf(needle, pos);
    if (next === -1) break;
    count += 1;
    pos = next + needle.length;
  }
  return count;
}

export function validateManagedAgentsBlock(text, filePath = "AGENTS.md") {
  const raw = String(text ?? "");
  const beginCount = countMarkerOccurrences(raw, MANAGED_BEGIN);
  const endCount = countMarkerOccurrences(raw, MANAGED_END);
  if (beginCount === 0 && endCount === 0) return { ok: true, count: 0 };
  const start = raw.indexOf(MANAGED_BEGIN);
  const end = raw.indexOf(MANAGED_END);
  if (beginCount === 1 && endCount === 1 && end > start) return { ok: true, count: 1 };
  return {
    ok: false,
    error: `invalid managed marker block in ${filePath} (begin=${beginCount}, end=${endCount}); fix duplicate or unclosed markers before syncing`,
  };
}

export function precheckCodexTarget({ sourceDir, codex = codexDir() } = {}) {
  const errors = [];
  const src = sourceDir === undefined ? resolve(DEFAULT_SOURCE) : typeof sourceDir === "string" && sourceDir.trim() ? resolve(sourceDir) : null;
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
  const cDir = resolve(codex);
  const pluginTarget = join(cDir, "plugins", "tedy");
  if (src && resolve(src) === resolve(pluginTarget)) {
    errors.push(`sourceDir cannot equal target Codex plugin directory: ${pluginTarget}`);
  }
  const hooksFile = join(cDir, "hooks.json");
  if (existsSync(hooksFile)) {
    try {
      readCodexHooks(hooksFile);
    } catch (error) {
      errors.push(`refusing to overwrite ${error.message}`);
    }
  }
  const agentsMd = join(cDir, "AGENTS.md");
  if (existsSync(agentsMd)) {
    try {
      if (!statSync(agentsMd).isFile()) {
        errors.push(`refusing to overwrite non-file Codex AGENTS.md path ${agentsMd}`);
      } else {
        const check = validateManagedAgentsBlock(readFileSync(agentsMd, "utf8"), agentsMd);
        if (!check.ok) errors.push(check.error);
      }
    } catch (error) {
      errors.push(`cannot read Codex AGENTS.md ${agentsMd}: ${error.message}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function stripManagedAgentsBlock(existing) {
  const start = existing.indexOf(MANAGED_BEGIN);
  const end = existing.indexOf(MANAGED_END);
  if (start === -1 || end === -1 || end <= start) return { hadManaged: false, text: existing };
  const before = existing.slice(0, start).trimEnd();
  const after = existing.slice(end + MANAGED_END.length).trimStart();
  const combined = [before, after].filter(Boolean).join("\n\n").trim();
  return { hadManaged: true, text: combined ? `${combined}\n` : "" };
}

function upsertManagedAgentsMd(existing, lines, filePath = "AGENTS.md") {
  const check = validateManagedAgentsBlock(existing, filePath);
  if (!check.ok) throw new Error(check.error);
  const block = [MANAGED_BEGIN, ...lines, MANAGED_END].join("\n");
  if (check.count === 1) {
    const start = existing.indexOf(MANAGED_BEGIN);
    const end = existing.indexOf(MANAGED_END);
    const before = existing.slice(0, start).trimEnd();
    const after = existing.slice(end + MANAGED_END.length).trim();
    return `${[before, block, after].filter(Boolean).join("\n\n")}\n`;
  }
  const rest = existing.trim();
  return rest ? `${block}\n\n${rest}\n` : `${block}\n`;
}

export function syncCodex({
  sourceDir,
  codex = codexDir(),
  profile = profileDir(),
  sharedCoreFile,
  env = process.env,
} = {}) {
  const effectiveSharedCore = sharedCoreFile ?? (env.TEDY_SHARED_CORE || join(env.HOME || homedir(), ".agents", "shared-core.md"));
  const cDir = resolve(codex);
  const precheck = precheckCodexTarget({ sourceDir, codex: cDir });
  if (!precheck.ok) throw new Error(precheck.errors.join("; "));
  const src = resolve(sourceDir ?? DEFAULT_SOURCE);
  const pluginTarget = join(cDir, "plugins", "tedy");
  removeManagedCodexHooks(cDir);
  const built = buildCodexPlugin(pluginTarget, { sourceDir: src });
  const skillsDir = join(cDir, "skills");
  mkdirSync(skillsDir, { recursive: true });
  const expectedSkills = new Set(built.roles.map((r) => `tedy-${r}`));
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.name.startsWith("tedy-") || expectedSkills.has(entry.name)) continue;
    const full = join(skillsDir, entry.name);
    if (lstatSync(full).isSymbolicLink()) unlinkSync(full);
  }
  const skillsLinked = [];
  const skillsSkipped = [];
  for (const role of built.roles) {
    const name = `tedy-${role}`;
    const res = ensureSymlink(join(skillsDir, name), join(pluginTarget, "skills", name));
    if (res.linked) skillsLinked.push(name);
    else skillsSkipped.push(name);
  }
  const compiledCoreFile = join(cDir, "shared-core.codex.md");
  const compiledRulesFile = join(cDir, "tedy-rules.codex.md");
  const fallbackCoreFile = join(pluginTarget, "shared", "agent-core.md");
  const coreSource = existsSync(effectiveSharedCore) ? effectiveSharedCore : fallbackCoreFile;
  if (existsSync(coreSource)) {
    writeAtomicText(compiledCoreFile, compileRulesForCodex(readFileSync(coreSource, "utf8"), pluginTarget));
  }
  const rulesSource = join(profile, "rules.md");
  if (existsSync(rulesSource)) {
    writeAtomicText(compiledRulesFile, compileRulesForCodex(readFileSync(rulesSource, "utf8"), pluginTarget));
  } else if (existsSync(compiledRulesFile)) {
    rmSync(compiledRulesFile, { force: true });
  }
  const agentsMd = join(cDir, "AGENTS.md");
  const existingAgents = existsSync(agentsMd) ? readFileSync(agentsMd, "utf8") : "";
  const managedLines = [
    "# Tedy Kit (Codex managed rules)",
    existsSync(compiledCoreFile) ? `- Read and follow \`${compiledCoreFile}\`.` : null,
    existsSync(compiledRulesFile) ? `- Read and follow \`${compiledRulesFile}\`.` : null,
    `- Skills live under \`${skillsDir}/tedy-*\`. Open the one whose line fits before you start on:`,
    ...built.roles.filter((role) => CODEX_SKILL_TRIGGERS[role] && skillsLinked.includes(`tedy-${role}`)).map((role) => `  - \`$tedy-${role}\`: ${CODEX_SKILL_TRIGGERS[role]}.`),
    "- No hook and no gate of the kit runs in Codex. Nothing stops a push, a merge, a publish, a deploy, a delete, or a run of code from somebody else's pull request: ask the user first (only a run that `pr-execution-surface.mjs` ends with `run allowed by rule: app` needs no question). Where a page says that a gate refuses or asks, or that a hook records an answer, keep to the rule yourself, and take the user's answer in this thread as the record.",
    `- Read the chat language and \`gates.approvals\` in \`${join(profile, "config.json")}\`; nothing tells you them at the start of a session.`,
  ].filter(Boolean);
  writeAtomicText(agentsMd, upsertManagedAgentsMd(existingAgents, managedLines, agentsMd));
  return {
    pluginDir: pluginTarget,
    version: built.version,
    skillsLinked,
    ...(skillsSkipped.length ? { skillsSkipped } : {}),
    agentsMd,
  };
}
