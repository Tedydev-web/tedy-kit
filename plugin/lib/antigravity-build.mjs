import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { geminiDir, releaseDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { activeCodexDirs, saveTargetHashes } from "./host-sync.mjs";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";

const DEFAULT_SOURCE = fileURLToPath(new URL("../", import.meta.url));
const FALLBACK_ROLES = ["advisor", "dev", "devops", "pending", "pm", "reconcile", "review-pr", "setup", "tester"];
const COPY_CODE_DIRS = ["gates", "lib", "scripts", "deployers"];

function discoverRoles(sourceDir = DEFAULT_SOURCE) {
  const skillsRoot = join(sourceDir, "skills");
  if (!existsSync(skillsRoot)) return FALLBACK_ROLES;
  const found = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(skillsRoot, entry.name, "SKILL.md")))
    .map((entry) => (entry.name.startsWith("tedy-") ? entry.name.slice(5) : entry.name))
    .sort();
  return found.length ? found : FALLBACK_ROLES;
}

const LOGO_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" fill="none">',
  '  <rect x="28" y="28" width="200" height="200" rx="44" fill="#0F172A"/>',
  '  <rect x="34" y="34" width="188" height="188" rx="38" stroke="#38BDF8" stroke-opacity="0.35" stroke-width="4"/>',
  '  <path d="M76 86H180V110H141V178H115V110H76V86Z" fill="#F8FAFC"/>',
  '  <circle cx="172" cy="168" r="12" fill="#38BDF8"/>',
  "</svg>",
  "",
].join("\n");

const SUGGESTED_PROMPTS = [
  "/tedy-review-pr Review an open pull request against spec, design and code",
  "/tedy-dev Implement a tracker task or bug fix end to end",
  "/tedy-reconcile Cross-check PRD, Figma and repository code",
];

function splitFrontmatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  return match ? { front: match[1], body: match[2] } : { front: null, body: text };
}

export function rewriteMarkdownBody(text, targetDir, roles = discoverRoles()) {
  const roleAlt = roles.join("|");
  const roleExamples = roles.map((r) => `\`tedy-${r}\``).join(", ");
  return text
    .replaceAll("${CLAUDE_PLUGIN_ROOT}", targetDir)
    .replace(new RegExp(`skills/(${roleAlt})/`, "g"), "skills/tedy-$1/")
    .replaceAll("/tedy:*", "/tedy-*")
    .replace(new RegExp(`/tedy:(${roleAlt})\\b`, "g"), "/tedy-$1")
    .replace(new RegExp(`\\btedy:(${roleAlt})\\b`, "g"), "tedy-$1")
    .replaceAll("tedy:reviewer", "tedy-reviewer")
    .replaceAll("tedy:test-runner", "tedy-test-runner")
    .replace(
      /through the Skill tool \([^)]+\)/g,
      `by reading \`${targetDir}/skills/<skill>/SKILL.md\` with \`read_file\` (${roleExamples})`,
    )
    .replace(
      /spawn (the )?`(tedy-reviewer|tedy-test-runner)`( agent)? in the foreground/g,
      "spawn $1`$2`$3 via `invoke_subagent` (ending the turn to wait for its `send_message` report before continuing)",
    )
    .replaceAll(
      "spawned in the foreground:",
      "spawned via `invoke_subagent` (ending the turn to wait for its `send_message` report before continuing):",
    )
    .replaceAll(
      ", in the foreground,",
      " via `invoke_subagent` (ending the turn to wait for its `send_message` report before continuing),",
    )
    .replaceAll(
      "spawn the agent in the foreground,",
      "spawn the agent via `invoke_subagent` (ending the turn to wait for its `send_message` report before continuing),",
    )
    .replaceAll(
      "start a server with the Bash tool's background option, not with `&`",
      "start a server with `run_command` (`IsDaemon: true` or `WaitMsBeforeAsync: 500`), not with `&`",
    )
    .replaceAll("Open every screenshot with Read", "Open every screenshot with `read_file`")
    .replaceAll("with Write (", "with `write_file` (")
    .replaceAll("Write and Edit work only", "`write_file` and `edit_file` work only")
    .replaceAll("the variable is not set in Bash.", "the variable is not set in `run_command`.")
    .replaceAll("as a plain Bash command", "as a plain `run_command` call")
    .replaceAll("every Bash command you run", "every `run_command` call you run")
    .replaceAll("your Bash commands and your file writes", "your `run_command` calls and your file writes")
    .replaceAll("hooks and Bash both see it", "hooks and `run_command` both see it")
    .replaceAll("in Bash or context-mode shell", "in `run_command` or context-mode shell")
    .replaceAll(
      "(options from findings, recommended first, each with its consequence)",
      "(plain-string `options` array from findings, `(Recommended) ` first; state consequences in `question` or the analysis above)",
    )
    .replaceAll(
      "options drawn from what you found, the recommended option first, each option stating its consequence.",
      "plain-string `options` drawn from what you found, `(Recommended) ` first, stating consequences in `question` or the analysis above.",
    )
    .replaceAll(
      "No question before a command whose own prompt approves it (push, merge, publish, release.mjs);",
      "One-way doors (publish, merge, ready, release.mjs) use one `ask_question` carrying `[AP-<8hex>]`, never raw shell prompts;",
    )
    .replaceAll(
      "each approved at its publish prompt,",
      "running via `--moves` in standard/light mode or `[AP-<8hex>]` in strict mode,",
    )
    .replaceAll(
      "at the command prompt after the text is quoted",
      "through one `[AP-<8hex>]` `ask_question` card after the text is quoted",
    )
    .replaceAll("run /reload-plugins in this session", "run `profile.mjs antigravity-sync`")
    .replaceAll("/reload-plugins", "profile.mjs antigravity-sync")
    .replaceAll("1–4 questions per `AskUserQuestion` call, 2–4 options per question, header at most 12 characters.", "1–4 questions per `ask_question` call (`questions: [{ question, options, is_multi_select }]`), 2–4 plain-string options per question.")
    .replaceAll("The recommended option comes first with `(Recommended)` in its label. Every option description states its consequence: what happens next and what it costs.", "The recommended option comes first prefixed with `(Recommended) ` in its option string; state consequences in the reply analysis or `question` text.")
    .replaceAll("`multiSelect: true`", "`is_multi_select: true`")
    .replaceAll("Options, the recommended one first with ` (Recommended)` after its label:", "Options (`options` string array in `ask_question`), the recommended one first prefixed with `(Recommended) ` and using the exact label strings from `labels.mjs` without extra description text appended to the option strings (put changed-test counts and surface details in `question`):")
    .replaceAll("AskUserQuestion", "ask_question");
}

export function compileRulesForAgy(text, pluginTarget = "~/.gemini/config/plugins/tedy") {
  return rewriteMarkdownBody(String(text ?? ""), pluginTarget);
}

function compileSkillFile(text, targetDir, role, roles = discoverRoles()) {
  const roleAlt = roles.join("|");
  const { front, body } = splitFrontmatter(text);
  const nextFront = front
    ? front
        .replace(new RegExp(`^name:\\s*${role}\\s*$`, "m"), `name: tedy-${role}`)
        .replace(/^argument-hint:.*\n?/gm, "")
        .replaceAll("/tedy:*", "/tedy-*")
        .replace(new RegExp(`/tedy:(${roleAlt})\\b`, "g"), "/tedy-$1")
        .trimEnd()
    : null;
  const nextBody = rewriteMarkdownBody(body, targetDir, roles);
  return nextFront ? `---\n${nextFront}\n---\n${nextBody}` : nextBody;
}

function compileAgentFile(text, targetDir, kind) {
  const { front, body } = splitFrontmatter(text);
  const descMatch = /^description:\s*(.+)$/m.exec(front ?? "");
  const rawDesc = (descMatch?.[1] ?? "").replace(/where the host starts it in the background, end the turn and continue from its completion notice\./, "end the turn after invoke_subagent and continue when its send_message arrives.");
  const isReviewer = kind === "reviewer";
  const name = isReviewer ? "tedy-reviewer" : "tedy-test-runner";
  const tools = isReviewer
    ? ["read_file", "run_command", "manage_task", "send_message"]
    : ["read_file", "write_file", "edit_file", "run_command", "manage_task", "send_message"];
  const yaml = [
    "---",
    `name: ${name}`,
    `description: ${JSON.stringify(rawDesc)}`,
    "mainAgent: false",
    "subagent: true",
    "model: inherit",
    "commandExecutionPolicy: sandbox",
    "inheritMcp: true",
    "tools:",
    ...tools.map((tool) => `  - ${tool}`),
    "---",
  ].join("\n");
  const lines = isReviewer ? "Take the line number of every finding from `rg -n`: `read_file` prints none.\n\n" : "";
  const nextBody = `${rewriteMarkdownBody(body, targetDir).trimEnd()}\n\n## Antigravity delivery\n\n${lines}Send your complete report back to the spawning conversation with \`send_message\` (passing its conversation ID as \`Recipient\`) before ending your turn.\n`;
  return `${yaml}\n${nextBody}`;
}

function collectDirFiles(srcRoot, relPrefix, files, { transformMd, targetDir, roles, skipNames = new Set(), executable = false } = {}) {
  const current = relPrefix ? join(srcRoot, relPrefix) : srcRoot;
  if (!existsSync(current)) return;
  for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (skipNames.has(entry.name)) continue;
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const abs = join(srcRoot, rel);
    if (entry.isDirectory()) {
      collectDirFiles(srcRoot, rel, files, { transformMd, targetDir, roles, skipNames, executable });
    } else if (entry.isFile()) {
      const raw = readFileSync(abs);
      if (transformMd && entry.name.endsWith(".md")) {
        files.set(rel, { content: Buffer.from(rewriteMarkdownBody(raw.toString("utf8"), targetDir, roles), "utf8"), mode: 0o644 });
      } else {
        files.set(rel, { content: raw, mode: executable && entry.name.endsWith(".mjs") ? 0o755 : 0o644 });
      }
    }
  }
}

export function buildBundleMap(sourceDir, targetDir) {
  const src = resolve(sourceDir);
  const dst = resolve(targetDir);
  const claudeManifest = JSON.parse(readFileSync(join(src, ".claude-plugin", "plugin.json"), "utf8"));
  const files = new Map();

  const pluginJson = {
    $schema: "https://antigravity.google/schemas/v1/plugin.json",
    name: "tedy",
    displayName: "Tedy Kit",
    version: claudeManifest.version,
    description: "Pull request review, feature development, project management and DevOps workflows with cross-source reconciliation and execution gates.",
    author: { name: claudeManifest.author?.name ?? "tedydev" },
    license: claudeManifest.license ?? "MIT",
    logo: "assets/logo.svg",
    suggestedPrompts: SUGGESTED_PROMPTS,
  };
  files.set("plugin.json", { content: Buffer.from(`${JSON.stringify(pluginJson, null, 2)}\n`, "utf8"), mode: 0o644 });
  files.set("assets/logo.svg", { content: Buffer.from(LOGO_SVG, "utf8"), mode: 0o644 });

  const hooksJson = {
    "tedy-gates": {
      enabled: true,
      SessionStart: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs SessionStart", timeout: 15 }],
      PreInvocation: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs PreInvocation", timeout: 10 }],
      PostInvocation: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs PostInvocation", timeout: 10 }],
      PreToolUse: [{ matcher: "", hooks: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs PreToolUse", timeout: 60 }] }],
      PostToolUse: [{ matcher: "run_command|invoke_subagent|ask_question|call_mcp_tool|mcp_.*_ctx_(execute|execute_file|batch_execute|batch)", hooks: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs PostToolUse", timeout: 15 }] }],
      Stop: [{ type: "command", command: "node ./scripts/antigravity-hook.mjs Stop", timeout: 15 }],
    },
  };
  files.set("hooks.json", { content: Buffer.from(`${JSON.stringify(hooksJson, null, 2)}\n`, "utf8"), mode: 0o644 });

  const roles = discoverRoles(src);
  for (const dir of COPY_CODE_DIRS) {
    collectDirFiles(src, dir, files, { transformMd: dir === "deployers", targetDir: dst, roles, executable: dir === "scripts" });
  }
  collectDirFiles(src, "trackers", files, { transformMd: true, targetDir: dst, roles });
  collectDirFiles(src, "shared", files, { transformMd: true, targetDir: dst, roles });

  for (const role of roles) {
    const roleSrc = join(src, "skills", role);
    const subFiles = new Map();
    collectDirFiles(roleSrc, "", subFiles, { transformMd: false, targetDir: dst, roles, skipNames: new Set(["evals"]) });
    for (const [subRel, item] of subFiles.entries()) {
      const outRel = `skills/tedy-${role}/${subRel}`;
      if (subRel === "SKILL.md") {
        files.set(outRel, { content: Buffer.from(compileSkillFile(item.content.toString("utf8"), dst, role, roles), "utf8"), mode: 0o644 });
      } else if (subRel.endsWith(".md")) {
        files.set(outRel, { content: Buffer.from(rewriteMarkdownBody(item.content.toString("utf8"), dst, roles), "utf8"), mode: 0o644 });
      } else {
        files.set(outRel, item);
      }
    }
  }

  for (const kind of ["reviewer", "test-runner"]) {
    const raw = readFileSync(join(src, "agents", `${kind}.md`), "utf8");
    files.set(`agents/tedy-${kind}.md`, { content: Buffer.from(compileAgentFile(raw, dst, kind), "utf8"), mode: 0o644 });
  }

  return files;
}

export function buildAntigravityPlugin(targetDir, { sourceDir = DEFAULT_SOURCE } = {}) {
  const dst = resolve(targetDir);
  const parent = dirname(dst);
  mkdirSync(parent, { recursive: true });
  const stageBase = basename(parent) === "plugins" ? join(dirname(dirname(parent)), ".tedy-staging") : parent;
  mkdirSync(stageBase, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}`;
  const stage = join(stageBase, `.${basename(dst)}.stage-${stamp}`);
  rmSync(stage, { recursive: true, force: true });
  const files = buildBundleMap(sourceDir, dst);
  for (const [rel, { content, mode }] of files.entries()) {
    const full = join(stage, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, { mode });
    chmodSync(full, mode);
  }
  const backup = join(stageBase, `.${basename(dst)}.prev-${stamp}`);
  if (existsSync(dst)) renameSync(dst, backup);
  try {
    renameSync(stage, dst);
  } catch (error) {
    if (existsSync(backup) && !existsSync(dst)) renameSync(backup, dst);
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  rmSync(backup, { recursive: true, force: true });
  if (stageBase !== parent) {
    try {
      if (readdirSync(stageBase).length === 0) rmSync(stageBase, { recursive: true, force: true });
    } catch {}
  }
  return { targetDir: dst, fileCount: files.size };
}

function listActualFiles(root, prefix = "", out = new Map()) {
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(root, entry.name);
    if (entry.isDirectory()) listActualFiles(full, rel, out);
    else if (entry.isFile()) out.set(rel, readFileSync(full));
    else out.set(rel, null);
  }
  return out;
}

export function resolveClaudeSource(sourceDir = DEFAULT_SOURCE, env = process.env) {
  if (sourceDir) {
    const direct = resolve(sourceDir);
    if (existsSync(join(direct, ".claude-plugin", "plugin.json"))) return direct;
    if (existsSync(join(direct, "plugin", ".claude-plugin", "plugin.json"))) return join(direct, "plugin");
  }
  const candidates = [];
  const knownFile = env.TEDY_KNOWN_MARKETPLACES || join(homedir(), ".claude", "plugins", "known_marketplaces.json");
  try {
    const entry = JSON.parse(readFileSync(knownFile, "utf8"))?.["tedy-kit"];
    const mktPath = entry?.source?.path ?? entry?.installLocation;
    if (typeof mktPath === "string" && mktPath) candidates.push(mktPath);
  } catch {}
  candidates.push(releaseDir(env));
  for (const candidate of candidates) {
    const abs = resolve(candidate);
    if (existsSync(join(abs, ".claude-plugin", "plugin.json"))) return abs;
    if (existsSync(join(abs, "plugin", ".claude-plugin", "plugin.json"))) return join(abs, "plugin");
  }
  return null;
}

export function checkAntigravityPlugin(targetDir, { sourceDir, env = process.env } = {}) {
  const dst = resolve(targetDir);
  if (!existsSync(dst)) return [`missing bundle directory: ${dst}`];
  const src = sourceDir !== undefined ? resolveClaudeSource(sourceDir, {}) ?? resolve(sourceDir) : resolveClaudeSource(DEFAULT_SOURCE, env);
  if (!src || !existsSync(join(src, ".claude-plugin", "plugin.json"))) {
    return [`cannot locate canonical plugin source (.claude-plugin/plugin.json) for ${dst}`];
  }
  const expected = buildBundleMap(src, dst);
  const actual = listActualFiles(dst);
  const diffs = [];
  for (const [rel, { content }] of expected.entries()) {
    const got = actual.get(rel);
    if (!got) diffs.push(`missing or non-regular file: ${rel}`);
    else if (!got.equals(content)) diffs.push(`modified: ${rel}`);
  }
  for (const rel of actual.keys()) {
    if (!expected.has(rel)) diffs.push(`extra file: ${rel}`);
  }
  return diffs;
}

const AGY_IMPORT_LINE = /^@\[([^\]]+)\]\(([^)]+)\)\s*$/;
const GEMINI_CAP_BYTES = 24_000;

function toPortableHomePath(filePath, env = process.env) {
  const home = env?.HOME || homedir();
  const abs = resolve(filePath);
  if (abs === home) return "~";
  if (abs.startsWith(`${home}/`)) return `~${abs.slice(home.length)}`;
  return filePath;
}

export function geminiMdInlinedInfo(file, env = process.env) {
  if (!existsSync(file)) return { exists: false, imports: [], missing: [], bytes: 0 };
  const home = env?.HOME || homedir();
  const resolveImport = (raw) => (raw === "~" ? home : raw.startsWith("~/") ? join(home, raw.slice(2)) : expandHome(raw));
  const rootAbs = resolve(file);
  const seen = new Set([rootAbs]);
  const imports = [];
  const missing = [];
  let bytes = 0;

  function walk(currentFile, isRoot) {
    const raw = readFileSync(currentFile, "utf8");
    const content = isRoot ? raw : splitFrontmatter(raw).body;
    bytes += Buffer.byteLength(content, "utf8");
    for (const line of content.split("\n")) {
      const match = AGY_IMPORT_LINE.exec(line.trim());
      if (!match) continue;
      const resolved = resolve(dirname(currentFile), resolveImport(match[2]));
      if (!existsSync(resolved)) {
        imports.push({ label: match[1], raw: match[2], path: resolved });
        missing.push(match[2]);
      } else if (!seen.has(resolved)) {
        seen.add(resolved);
        imports.push({ label: match[1], raw: match[2], path: resolved });
        walk(resolved, false);
      }
    }
  }

  walk(rootAbs, true);
  return { exists: true, imports, missing, bytes };
}

function isSymlink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function pathExistsOrSymlink(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function ensureSymlink(linkPath, targetPath) {
  if (isSymlink(linkPath)) {
    try {
      if (realpathSync(linkPath) === realpathSync(targetPath)) return;
    } catch {}
    unlinkSync(linkPath);
  } else if (pathExistsOrSymlink(linkPath)) {
    return;
  }
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(targetPath, linkPath);
}

function resolveExplicitOrDefaultSource(sourceDir, env = process.env) {
  if (sourceDir === undefined) return resolveClaudeSource(DEFAULT_SOURCE, env);
  if (typeof sourceDir !== "string" || !sourceDir.trim()) return null;
  const direct = resolve(sourceDir);
  if (existsSync(join(direct, ".claude-plugin", "plugin.json"))) return direct;
  if (existsSync(join(direct, "plugin", ".claude-plugin", "plugin.json"))) return join(direct, "plugin");
  return direct;
}

export function precheckAntigravityTarget({
  sourceDir,
  gemini = geminiDir(),
  profile = profileDir(),
  sharedCoreFile,
  includeDefaultRulesTemplate = false,
  env = process.env,
} = {}) {
  const errors = [];
  const effectiveSharedCore = sharedCoreFile ?? (env.TEDY_SHARED_CORE || join(env.HOME || homedir(), ".agents", "shared-core.md"));
  const src = resolveExplicitOrDefaultSource(sourceDir, env);
  const manifestFile = src ? join(src, ".claude-plugin", "plugin.json") : null;
  if (!manifestFile || !existsSync(manifestFile)) {
    errors.push("cannot locate canonical plugin source (.claude-plugin/plugin.json)");
    return { ok: false, errors };
  }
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
  const gDir = resolve(gemini);
  const pluginTarget = join(gDir, "config", "plugins", "tedy");
  if (resolve(src) === resolve(pluginTarget)) {
    errors.push(`sourceDir cannot equal target Antigravity plugin directory: ${pluginTarget}`);
  }
  const readRegularFile = (filePath, label) => {
    try {
      if (!statSync(filePath).isFile()) {
        errors.push(`${label} is not a regular file: ${filePath}`);
        return null;
      }
      return readFileSync(filePath, "utf8");
    } catch (error) {
      errors.push(`cannot read ${label} ${filePath}: ${error.message}`);
      return null;
    }
  };
  const geminiMd = join(gDir, "GEMINI.md");
  const rulesFile = join(profile, "rules.md");
  const compiledCoreFile = join(gDir, "shared-core.agy.md");
  const compiledRulesFile = join(gDir, "tedy-rules.agy.md");
  const compiledTarget = toPortableHomePath(pluginTarget, env);
  let existingLines = [];
  if (existsSync(geminiMd)) {
    const rawGemini = readRegularFile(geminiMd, "GEMINI.md");
    if (rawGemini !== null) {
      existingLines = rawGemini
        .split("\n")
        .filter((line) => line.trim() && !/^@\[(?:shared-core|tedy-rules)\]\(/.test(line.trim()));
    }
  }
  const managedLines = [];
  const inlinedBodies = [];
  const home = env?.HOME || homedir();
  const resolveImport = (raw) => (raw === "~" ? home : raw.startsWith("~/") ? join(home, raw.slice(2)) : expandHome(raw));
  const seen = new Set([resolve(geminiMd), resolve(compiledCoreFile), resolve(compiledRulesFile)]);
  let projectedBytes = 0;

  const walkRefsFromBody = (baseFile, bodyText) => {
    for (const line of bodyText.split("\n")) {
      const m = AGY_IMPORT_LINE.exec(line.trim());
      if (!m) continue;
      const target = resolve(dirname(baseFile), resolveImport(m[2]));
      if (!existsSync(target) || seen.has(target)) continue;
      seen.add(target);
      const rawTarget = readRegularFile(target, `GEMINI.md import ${m[2]}`);
      if (rawTarget === null) continue;
      const childBody = splitFrontmatter(rawTarget).body;
      projectedBytes += Buffer.byteLength(childBody, "utf8");
      walkRefsFromBody(target, childBody);
    }
  };

  const fallbackCoreFile = join(src, "shared", "agent-core.md");
  if (existsSync(effectiveSharedCore)) {
    const rawCore = readRegularFile(effectiveSharedCore, "shared-core.md");
    if (rawCore !== null) {
      const compiled = compileRulesForAgy(rawCore, compiledTarget);
      const body = splitFrontmatter(compiled).body;
      projectedBytes += Buffer.byteLength(body, "utf8");
      inlinedBodies.push({ base: compiledCoreFile, body });
      managedLines.push(`@[shared-core](${toPortableHomePath(compiledCoreFile, env)})`);
    }
  } else if (existsSync(fallbackCoreFile)) {
    const rawCore = readRegularFile(fallbackCoreFile, "agent-core.md");
    if (rawCore !== null) {
      const compiled = rewriteMarkdownBody(rawCore, pluginTarget, discoverRoles(src));
      const body = splitFrontmatter(compiled).body;
      projectedBytes += Buffer.byteLength(body, "utf8");
      inlinedBodies.push({ base: join(pluginTarget, "shared", "agent-core.md"), body });
      managedLines.push(`@[shared-core](${toPortableHomePath(join(pluginTarget, "shared", "agent-core.md"), env)})`);
    }
  }
  const effectiveRulesFile = existsSync(rulesFile)
    ? rulesFile
    : includeDefaultRulesTemplate && existsSync(join(src, "shared", "rules-template.md"))
      ? join(src, "shared", "rules-template.md")
      : null;
  if (effectiveRulesFile) {
    const rawRules = readRegularFile(effectiveRulesFile, "rules.md");
    if (rawRules !== null) {
      const compiled = compileRulesForAgy(rawRules, compiledTarget);
      const body = splitFrontmatter(compiled).body;
      projectedBytes += Buffer.byteLength(body, "utf8");
      inlinedBodies.push({ base: compiledRulesFile, body });
      managedLines.push(`@[tedy-rules](${toPortableHomePath(compiledRulesFile, env)})`);
    }
  }
  const nextGeminiMd = `${[...managedLines, ...existingLines].join("\n")}\n`;
  projectedBytes += Buffer.byteLength(nextGeminiMd, "utf8");
  for (const { base, body } of inlinedBodies) walkRefsFromBody(base, body);
  walkRefsFromBody(geminiMd, existingLines.join("\n"));
  if (projectedBytes > GEMINI_CAP_BYTES) {
    errors.push(`${geminiMd} inlines to ${projectedBytes} bytes, over Antigravity's ${GEMINI_CAP_BYTES}-byte rule cap`);
  }
  return { ok: errors.length === 0, errors };
}

export function syncAntigravity({
  sourceDir,
  gemini = geminiDir(),
  t3Providers = t3ProvidersDir(),
  profile = profileDir(),
  sharedCoreFile,
  env = process.env,
} = {}) {
  const effectiveSharedCore = sharedCoreFile ?? (env.TEDY_SHARED_CORE || join(env.HOME || homedir(), ".agents", "shared-core.md"));
  const gDir = resolve(gemini);
  const precheck = precheckAntigravityTarget({ sourceDir, gemini: gDir, profile, sharedCoreFile: effectiveSharedCore, env });
  if (!precheck.ok) throw new Error(precheck.errors.join("; "));
  const src = resolveExplicitOrDefaultSource(sourceDir, env);
  const pluginTarget = join(gDir, "config", "plugins", "tedy");
  buildAntigravityPlugin(pluginTarget, { sourceDir: src });

  const geminiMd = join(gDir, "GEMINI.md");
  const rulesFile = join(profile, "rules.md");
  const compiledRulesFile = join(gDir, "tedy-rules.agy.md");
  mkdirSync(gDir, { recursive: true });
  if (existsSync(rulesFile)) {
    writeFileSync(compiledRulesFile, compileRulesForAgy(readFileSync(rulesFile, "utf8"), toPortableHomePath(pluginTarget, env)), "utf8");
  } else if (existsSync(compiledRulesFile)) {
    rmSync(compiledRulesFile, { force: true });
  }
  const existingLines = existsSync(geminiMd)
    ? readFileSync(geminiMd, "utf8")
        .split("\n")
        .filter((line) => line.trim() && !/^@\[(?:shared-core|tedy-rules)\]\(/.test(line.trim()))
    : [];
  const managedLines = [];
  const compiledCoreFile = join(gDir, "shared-core.agy.md");
  const fallbackCoreFile = join(pluginTarget, "shared", "agent-core.md");
  if (existsSync(effectiveSharedCore)) {
    writeFileSync(compiledCoreFile, compileRulesForAgy(readFileSync(effectiveSharedCore, "utf8"), toPortableHomePath(pluginTarget, env)), "utf8");
    managedLines.push(`@[shared-core](${toPortableHomePath(compiledCoreFile, env)})`);
  } else {
    if (existsSync(compiledCoreFile)) rmSync(compiledCoreFile, { force: true });
    if (existsSync(fallbackCoreFile)) managedLines.push(`@[shared-core](${toPortableHomePath(fallbackCoreFile, env)})`);
  }
  if (existsSync(compiledRulesFile)) managedLines.push(`@[tedy-rules](${toPortableHomePath(compiledRulesFile, env)})`);
  const nextGeminiMd = `${[...managedLines, ...existingLines].join("\n")}\n`;
  writeFileSync(geminiMd, nextGeminiMd, "utf8");
  const info = geminiMdInlinedInfo(geminiMd, env);
  if (info.bytes > GEMINI_CAP_BYTES) {
    throw new Error(`${geminiMd} inlines to ${info.bytes} bytes, over Antigravity's ${GEMINI_CAP_BYTES}-byte rule cap`);
  }

  const linkedProviders = [];
  if (existsSync(t3Providers)) {
    for (const entry of readdirSync(t3Providers, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const provRoot = join(t3Providers, entry.name);
      const provConfig = join(provRoot, "config");
      mkdirSync(provConfig, { recursive: true });
      const provPlugins = join(provConfig, "plugins");
      if (!pathExistsOrSymlink(provPlugins) || isSymlink(provPlugins)) {
        ensureSymlink(provPlugins, join(gDir, "config", "plugins"));
      } else {
        ensureSymlink(join(provPlugins, "tedy"), pluginTarget);
      }
      ensureSymlink(join(provRoot, "GEMINI.md"), geminiMd);
      linkedProviders.push(entry.name);
    }
  }
  try {
    const syncedCodexDirs = activeCodexDirs(env).filter((cDir) => existsSync(join(cDir, "plugins", "tedy")));
    saveTargetHashes(stateDir(env), { gemini: gDir, t3Providers, ...(syncedCodexDirs.length ? { codex: syncedCodexDirs } : {}) });
  } catch {}
  return { pluginDir: pluginTarget, geminiMd, linkedProviders };
}

function parseCliArgs(argv) {
  const [command, targetDir, ...rest] = argv;
  if (!["build", "check"].includes(command) || !targetDir) return null;
  let sourceDir = DEFAULT_SOURCE;
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === "--source" && rest[index + 1]) {
      sourceDir = rest[index + 1];
      index += 1;
    } else {
      return null;
    }
  }
  return { command, targetDir, sourceDir };
}

export function run(argv = process.argv.slice(2)) {
  const parsed = parseCliArgs(argv);
  if (!parsed) {
    console.error("usage: antigravity-build.mjs build <target-dir> [--source <plugin-dir>] | check <target-dir> [--source <plugin-dir>]");
    process.exit(2);
  }
  if (parsed.command === "build") {
    const { targetDir, fileCount } = buildAntigravityPlugin(parsed.targetDir, { sourceDir: parsed.sourceDir });
    console.log(`built Antigravity plugin at ${targetDir} (${fileCount} files)`);
    return;
  }
  const diffs = checkAntigravityPlugin(parsed.targetDir, { sourceDir: parsed.sourceDir });
  if (diffs.length) {
    for (const diff of diffs) console.error(`antigravity-build: ${diff}`);
    process.exit(1);
  }
  console.log(`ok: ${resolve(parsed.targetDir)} matches source`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
