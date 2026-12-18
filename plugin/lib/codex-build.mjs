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
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";

const DEFAULT_SOURCE = fileURLToPath(new URL("../", import.meta.url));
const FALLBACK_ROLES = ["advisor", "dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup", "tester"];
const COPY_CODE_DIRS = ["gates", "lib", "scripts", "deployers", "trackers"];
const MANAGED_BEGIN = "<!-- tedy-kit:begin -->";
const MANAGED_END = "<!-- tedy-kit:end -->";
const CODEX_HOOK_MARKER = "codex-hook";
const CODEX_PRETOOL_MATCHER = "Bash|exec_command|shell|shell_command|Edit|Write|MultiEdit|NotebookEdit|Read|Grep|Glob|apply_patch|Agent|spawn_agent|mcp__.*";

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
  const t3Home = env.T3CODE_HOME ? resolve(expandHome(env.T3CODE_HOME)) : join(env.HOME || homedir(), ".t3");
  const settingsFile = env.TEDY_T3_SETTINGS || join(t3Home, "userdata", "settings.json");
  if (!existsSync(settingsFile)) return [];
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, "utf8"));
    const containers = [parsed?.providerInstances, parsed?.providers];
    const out = [];
    for (const map of containers) {
      if (!map || typeof map !== "object") continue;
      for (const provider of Object.values(map)) {
        if (provider?.driver !== "codex") continue;
        const homePath = provider?.config?.homePath;
        if (typeof homePath === "string" && homePath.trim()) {
          out.push(resolve(expandHome(homePath.trim())));
        }
      }
    }
    return out;
  } catch {
    return [];
  }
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
    .replaceAll("run /reload-plugins in this session", "run `tedy sync` and re-trust hooks in `/hooks`")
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

export function buildCodexHooksConfig(targetDir) {
  const cli = join(resolve(targetDir), "scripts", "tedy.mjs");
  const cmd = (event) => `node ${JSON.stringify(cli)} ${CODEX_HOOK_MARKER} ${event}`;
  return {
    description: "tedy-kit lifecycle hooks for OpenAI Codex CLI",
    hooks: {
      SessionStart: [
        {
          matcher: "startup|resume|clear|compact|fork",
          hooks: [{ type: "command", command: cmd("SessionStart"), timeout: 15, statusMessage: "Loading tedy-kit context" }],
        },
      ],
      PreToolUse: [
        {
          matcher: CODEX_PRETOOL_MATCHER,
          hooks: [{ type: "command", command: cmd("PreToolUse"), timeout: 15, statusMessage: "Checking tedy-kit gates" }],
        },
      ],
      PostToolUse: [
        {
          matcher: "request_user_input|AskUserQuestion",
          hooks: [{ type: "command", command: cmd("PostToolUse"), timeout: 10 }],
        },
      ],
      PreCompact: [
        {
          matcher: "manual|auto",
          hooks: [{ type: "command", command: cmd("PreCompact"), timeout: 10 }],
        },
      ],
    },
  };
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
            shortDescription: "Role workflows, verification gates, and project maps",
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

export function stripManagedCodexHooks(existingRaw) {
  const base = existingRaw && typeof existingRaw === "object" && !Array.isArray(existingRaw) ? existingRaw : {};
  const existingHooks = base.hooks && typeof base.hooks === "object" && !Array.isArray(base.hooks) ? base.hooks : {};
  const nextHooks = {};
  let removed = 0;
  for (const [event, groups] of Object.entries(existingHooks)) {
    if (!Array.isArray(groups)) continue;
    const keptGroups = groups
      .map((group) => {
        if (!Array.isArray(group?.hooks)) return group;
        const keptHandlers = group.hooks.filter((h) => {
          const managed = isManagedCodexHookCommand(h?.command);
          if (managed) removed += 1;
          return !managed;
        });
        return keptHandlers.length ? { ...group, hooks: keptHandlers } : null;
      })
      .filter(Boolean);
    if (keptGroups.length) nextHooks[event] = keptGroups;
  }
  return { cleaned: { ...base, hooks: nextHooks }, removed };
}

export function mergeCodexUserHooks(existingRaw, targetDir) {
  const { cleaned } = stripManagedCodexHooks(existingRaw);
  const existingHooks = cleaned.hooks;
  const desired = buildCodexHooksConfig(targetDir).hooks;
  const mergedHooks = {};
  const allEvents = new Set([...Object.keys(existingHooks), ...Object.keys(desired)]);
  for (const event of allEvents) {
    const userGroups = Array.isArray(existingHooks[event]) ? existingHooks[event] : [];
    const managedGroups = desired[event] ?? [];
    const combined = [...userGroups, ...managedGroups];
    if (combined.length) mergedHooks[event] = combined;
  }
  return {
    ...cleaned,
    description: cleaned.description || "Codex lifecycle hooks (includes tedy-kit managed entries)",
    hooks: mergedHooks,
  };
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
      if (!statSync(hooksFile).isFile()) {
        errors.push(`refusing to overwrite non-file Codex hooks path ${hooksFile}`);
      } else {
        const parsed = JSON.parse(readFileSync(hooksFile, "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          errors.push(`refusing to overwrite non-object Codex hooks file ${hooksFile}`);
        }
      }
    } catch (error) {
      errors.push(`refusing to overwrite invalid Codex hooks file ${hooksFile}: ${error.message}`);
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
    const after = existing.slice(end + MANAGED_END.length).trimStart();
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
    `- Skills live under \`${skillsDir}/tedy-*\` (\`$tedy-dev\`, \`$tedy-review-pr\`, \`$tedy-advisor\`, etc.).`,
  ].filter(Boolean);
  writeAtomicText(agentsMd, upsertManagedAgentsMd(existingAgents, managedLines, agentsMd));

  const hooksFile = join(cDir, "hooks.json");
  let existingHooksObj = {};
  if (existsSync(hooksFile)) {
    try {
      existingHooksObj = JSON.parse(readFileSync(hooksFile, "utf8"));
    } catch (error) {
      throw new Error(`refusing to overwrite invalid Codex hooks file ${hooksFile}: ${error.message}`);
    }
  }
  writeAtomicText(hooksFile, `${JSON.stringify(mergeCodexUserHooks(existingHooksObj, pluginTarget), null, 2)}\n`);
  return {
    pluginDir: pluginTarget,
    version: built.version,
    skillsLinked,
    ...(skillsSkipped.length ? { skillsSkipped } : {}),
    hooksFile,
    agentsMd,
  };
}
