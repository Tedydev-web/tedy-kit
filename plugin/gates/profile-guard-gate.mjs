import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TRUSTED_FAST_PATH_BASES, collectInodes, inside, isClaudePluginCachePath, real, realDeep, resolveTrustedCli, sharesInode } from "../lib/cli-registry.mjs";
import { callFields, head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { GRANTS_MENTION, OUTPUT_REDIRECT, WRITE_CALL, codeChanges, commonGitDir, foldLiteralConcat, globReachesRoot, grantsCodeMention, hasFileOutputRedirect, isSafeLeadingWrapper, locksCodeMention, namesInCode, spellings, writtenAt } from "../lib/profile-guard-code.mjs";
import { profileDir } from "../lib/profile-config.mjs";
import { CLAUDE_SETTINGS } from "../lib/publish-approval-settings.mjs";
import { inProjects, isTierFile, tierEditCheck, valueAt } from "../lib/deploy-tier-edits.mjs";
import { KILL_FILE, stateDir } from "../lib/state-dir.mjs";
import { INTERPRETER, SHELLS, scriptOperand, withoutRedirects } from "../lib/shell-program-arguments.mjs";
import { bashInputs, commandTokens, commandWords } from "../lib/shell-unreadable.mjs";
import { expandHome, tokenize, walkCommands } from "../lib/shell-segments.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const GUARDED_FILES = ["config.json", "rules.md"];
const SHELL_RC_BASENAMES = [".bashrc", ".bash_profile", ".bash_login", ".zshrc", ".zprofile", ".zshenv", ".zlogin", ".profile"];
const HOME_MENTION = /(?:^|[\s"'`=:(/\\])~[\\/]|(?:\$\{?HOME\}?|\b(?:homedir|expanduser|HOME|USERPROFILE)\b)/;
const SED_WRITES = /(?:^|[;\n{])\s*(?:\d+|\$)?(?:,(?:\d+|\$))?\s*w\s+\S|\/[gipI0-9]*w\s+\S/;
const SED_WRITE_TARGET = /(?:(?:^|[;\n{])\s*(?:\d+|\$)?(?:,(?:\d+|\$))?\s*w|\/[gipI0-9]*w)\s+([^\s;}\n]+)/g;
const HEAD_MOVES = new Set(["checkout", "switch", "reset", "pull", "merge", "rebase"]);
const GIT_TREE_WRITES = new Set([...HEAD_MOVES, "restore", "rm", "mv", "clean", "stash", "apply", "revert", "cherry-pick"]);
const GIT_KEEPS_TREE = new Set(["log", "show", "diff", "status", "blame", "ls-files", "grep", "rev-parse", "shortlog", "check-ignore", "add", "commit", "fetch"]);
const GIT_READS = new Set(["log", "show", "diff", "status", "blame", "ls-files", "grep", "rev-parse", "shortlog", "check-ignore"]);
const SED_IN_PLACE = /^(?:-[a-zA-Z]*i|--in-place)/;
const FD_EXEC_FLAG = /^(?:-[A-Za-z0-9]*[xX]|--exec(?:-batch)?(?:=|$))/;
const DELETERS = new Set(["rm", "rmdir", "mv", "unlink", "shred", "trash", "trash-put"]);
const FIND_WRITES = /^-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/;
const RG_PREPROCESSOR = /^--(?:pre|hostname-bin)(?:=|$)/;
const GIT_WRITES_OR_RUNS = /^(?:--output(?:=|$)|--ext-diff$|-O|--open-files-in-pager(?:=|$))/;
const CTX_CODE_TOOL = /^mcp__.*__ctx_(execute|execute_file)$/;
const NAMES_SETTINGS = /\.claude\b[\s\S]{0,60}?(?:settings(?:\.local)?\.json|plugins[\\/]cache[\\/]tedy-kit|installed_plugins\.json)|\.claude[\\/]CLAUDE\.md\b/;
const NAMES_AGY_SETTINGS = /\.gemini\b[\s\S]{0,60}?(?:settings(?:\.local)?\.json|keybindings\.json|GEMINI\.md|tedy-rules\.agy\.md|shared-core\.agy\.md|AGENTS\.md|(?:config|hooks|mcp_config|plugins|skills)\.json|\b(?:antigravity-cli|hooks|plugins|rules|skills|agents)\b)|\.codex\b[\s\S]{0,60}?(?:hooks\.json|config\.toml|AGENTS\.md|tedy-rules\.codex\.md|shared-core\.codex\.md|\b(?:plugins|skills)\b)|providers\b[\s\S]{0,40}?antigravity\b[\s\S]{0,80}?(?:\bconfig\b|GEMINI\.md|AGENTS\.md|settings\.json)|(?:\.agents?|_agents?|\.codex)[\\/](?:(?:hooks|mcp_config|plugins|skills|rules)\.json|config\.toml|(?:hooks|plugins)\b)|\.(?:antigravity|codex)-plugin\b/;
const WORKSPACE_AGY_EXEC = /(?:^|[\\/])(?:\.agents?|_agents?|\.codex)[\\/](?:(?:hooks|mcp_config|plugins|skills|rules)\.json|config\.toml|(?:hooks|plugins)(?:[\\/]|$))|(?:^|[\\/])\.(?:antigravity|codex)-plugin(?:[\\/]|$)/i;
const NAMES_TIER_FILES = /\binfra\.json\b|deploy-tiers/;
const KIT_ROOT = real(fileURLToPath(new URL("..", import.meta.url)));
const READERS = new Set(["cat", "head", "tail", "wc", "jq", "rg", "grep", "diff", "cmp", "stat", "ls", "file", "sha256sum", "md5sum", "dirname", "basename", "realpath"]);
const COPIERS = new Set(["cp", "mv", "rsync", "install", "ln"]);
const TARGET_FLAG = /^(?:-[a-zA-Z]*t|--target-directory)$/;
const TARGET_VALUE = /^--target-directory=/;
const NO_TARGET_FLAG = /^(?:-[a-zA-Z]*T[a-zA-Z]*|--no-target-directory)$/;
const UNKNOWN_LEAF = /[*?[{$]/;
const RUN_END = new Set([";", "+", ":::", "::::"]);
const NAME_GAP = "[\\s'\"`,/+()]{1,12}";
const SHELL_RC_CODE_PAT = new RegExp(`(?<![\\w.-])(?:\\.(?:bashrc|bash_profile|bash_login|zshrc|zprofile|zshenv|zlogin|profile)|\\.config${NAME_GAP}fish${NAME_GAP}config\\.fish)(?![\\w.-])`);

export const releaseDir = (env = process.env) => env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release");
export const geminiDir = (env = process.env) => env.TEDY_GEMINI_DIR || join(homedir(), ".gemini");
export const codexSettingsDir = (env = process.env) => (env.TEDY_CODEX_DIR || env.CODEX_HOME ? resolve(expandHome(env.TEDY_CODEX_DIR || env.CODEX_HOME)) : join(env.HOME || homedir(), ".codex"));
export function codexSettingsDirs(env = process.env) {
  if (env.TEDY_CODEX_DIR) return [resolve(expandHome(env.TEDY_CODEX_DIR))];
  const out = [codexSettingsDir(env)];
  const sf = env.TEDY_T3_SETTINGS || join(env.T3CODE_HOME ? resolve(expandHome(env.T3CODE_HOME)) : join(env.HOME || homedir(), ".t3"), "userdata", "settings.json");
  if (!existsSync(sf)) return out;
  try { const parsed = JSON.parse(readFileSync(sf, "utf8")); for (const m of [parsed?.providerInstances, parsed?.providers]) for (const p of Object.values(m ?? {})) if (p?.driver === "codex" && typeof p?.config?.homePath === "string" && p.config.homePath.trim()) out.push(resolve(expandHome(p.config.homePath.trim()))); } catch { return out; }
  return [...new Set(out)];
}
export const t3ProvidersDir = (env = process.env) =>
  env.TEDY_T3_PROVIDERS_DIR || join(env.T3CODE_HOME ? resolve(expandHome(env.T3CODE_HOME)) : join(homedir(), ".t3"), "userdata", "providers", "antigravity");

export const REASON =
  "tedy gate: this changes the profile config or rules, or moves the release worktree the live plugin runs from. Allow it only if the user asked for this exact change in this turn.";

export const ROLLBACK_REASON =
  "tedy gate: this moves the release worktree the live plugin runs from back to an earlier tag and records it as the release tag; nothing is tagged, committed or sent. Allow it only if the user asked for this rollback in this turn.";

export const RELEASE_REASON =
  "tedy gate: this releases the kit: tags, pushes main and the tag, and moves the release worktree the live plugin runs from. It requires explicit one-way [AP-<8hex>] confirmation for this release tag.";

const RELEASE_SCRIPT = /(?:^|\/)plugin\/scripts\/release\.mjs$/;
const RELEASE_LIB = /(?:^|\/)plugin\/lib\/release\.mjs$/;
const KIT_CTL_VALUE_FLAGS = new Set(["--repo", "--topic", "--days", "--limit", "--seed", "--runs", "--materialize"]);

function kitCtlPositionals(args) {
  const pos = [];
  let repoArg = null;
  let materializeArg = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--repo") repoArg = args[++i] ?? null;
    else if (a.startsWith("--repo=")) repoArg = a.slice("--repo=".length);
    else if (a === "--materialize") materializeArg = args[++i] ?? null;
    else if (a.startsWith("--materialize=")) materializeArg = a.slice("--materialize=".length);
    else if (KIT_CTL_VALUE_FLAGS.has(a)) i += 1;
    else if (!a.startsWith("-")) pos.push(a);
  }
  return { pos, repoArg, materializeArg };
}

function checkGuardedWriteTarget(dir, targetArg, ctx, { deleting = false } = {}) {
  if (!targetArg) return null;
  const resolved = resolve(dir, expandHome(targetArg));
  const candidates = [resolved, real(resolved), realFile(resolved)];
  const hitsTarget = (target, protectedPath) => target === protectedPath || (deleting && inside(target, protectedPath));
  const hitsSubtree = (target, rootPath) => inside(rootPath, target) || (deleting && inside(target, rootPath));
  if (candidates.some((t) => touchesGrants(t, ctx.grantsRoots, deleting))) return { reason: GRANTS_REASON };
  if (candidates.some((t) => touchesGrants(t, ctx.locksRoots, deleting))) return { reason: LOCKS_REASON };
  if (candidates.some((t) => [...ctx.guarded].some((g) => hitsTarget(t, g)) || hitsSubtree(t, ctx.releaseRoot))) return { reason: REASON };
  if (candidates.some((t) => [...ctx.files].some((f) => hitsTarget(t, f)) || ctx.claudeCacheRoots.some((r) => hitsSubtree(t, r)))) return { reason: SETTINGS_REASON };
  if (candidates.some((t) => isAgyTarget(t, ctx.agy, { deleting, recursiveDelete: deleting }))) return { reason: AGY_SETTINGS_REASON };
  if (candidates.some((t) => [...(ctx.shellRcFiles ?? [])].some((f) => hitsTarget(t, f)))) return { reason: SHELL_RC_REASON };
  if (candidates.some((t) => hitsTarget(t, ctx.places.killSwitch))) return { tier: KILL_SWITCH_REASON };
  if (candidates.some((t) => hitsSubtree(t, ctx.places.records))) return { tier: TIER_RECORD_REASON };
  if (candidates.some((t) => isTierFile(ctx.places.profile, t) || inProjects(ctx.places.profile, t) || hitsSubtree(t, ctx.places.profile))) return { tier: UNDIFFABLE_TIER_REASON };
  return null;
}

function checkOutAndRepoFlags(dir, args, ctx, { deleting = false } = {}) {
  let sawOut = false;
  let sawRepo = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const eq = a.startsWith("--out=") || a.startsWith("--repo=");
    if (((a === "--out" || a === "--repo") && args[i + 1]) || eq) {
      const val = eq ? a.slice(a.indexOf("=") + 1) : args[i + 1];
      if (a === "--out" || a.startsWith("--out=")) sawOut = true;
      else sawRepo = true;
      const hit = checkGuardedWriteTarget(dir, val, ctx, { deleting });
      if (hit) return { hit, sawOut, sawRepo };
    }
  }
  return { hit: null, sawOut, sawRepo };
}

function checkStudioArgs(dir, args, ctx) {
  const { hit, sawOut, sawRepo } = checkOutAndRepoFlags(dir, args, ctx);
  if (hit) return hit;
  if (args[0] === "cockpit" && !sawOut && !sawRepo) return checkGuardedWriteTarget(dir, join(dir, "plans/reports/kit-cockpit.html"), ctx);
  if (args[0] === "risk-map" && !sawOut && !sawRepo) return checkGuardedWriteTarget(dir, join(dir, "plans/reports/pr-risk-map.html"), ctx);
  if (args[0] === "canvas" && !sawOut) {
    const src = args.slice(1).find((a, idx, arr) => !a.startsWith("-") && arr[idx - 1] !== "--title" && arr[idx - 1] !== "--prev");
    if (src) return checkGuardedWriteTarget(dir, `${src.replace(/\.(?:md|markdown)$/i, "")}.canvas.html`, ctx);
  }
  return null;
}

function classifyTrustedTedyOrCtl(dir, command, tokens, prefixCount, ctx) {
  const parsed = resolveTrustedCli(command, dir, { releaseOverride: ctx.releaseRoot });
  if (!parsed || !TRUSTED_FAST_PATH_BASES.has(parsed.scriptBase)) return null;
  const { scriptBase, subArgs } = parsed;
  const isTedy = scriptBase === "tedy.mjs" || scriptBase === "tedy-cli.mjs";
  const verb = subArgs[0] ?? "--help";
  const onlyHelp = subArgs.length === 2 && (subArgs[1] === "--help" || subArgs[1] === "-h");

  if (isTedy) {
    if ((verb === "init" || verb === "uninstall") && !subArgs.includes("--dry-run") && !onlyHelp) return { reason: AGY_SETTINGS_REASON };
    if (verb === "sync" && !subArgs.includes("--check") && !onlyHelp) return { reason: AGY_SETTINGS_REASON };
    if (verb === "clean-host" && subArgs.includes("--apply")) return { reason: AGY_SETTINGS_REASON };
    if (verb === "release") {
      if (subArgs.includes("--rollback")) return { reason: ROLLBACK_REASON };
      if (!subArgs.includes("--check") && !onlyHelp) return { reason: RELEASE_REASON };
    }
    if (verb === "map" && subArgs[1] === "set" && WEAKENING_SET(ctx.places.profile, subArgs.slice(2, 5))) return { tier: UNDIFFABLE_TIER_REASON };
  }

  if (scriptBase === "kit-ctl.mjs" || (isTedy && ["map-html", "graph-write", "scaffold", "delete", "verify-grader"].includes(verb))) {
    const { pos, repoArg, materializeArg } = kitCtlPositionals(subArgs);
    if (pos[0] === "map-html") {
      const hit = checkGuardedWriteTarget(dir, pos[1], ctx);
      if (hit) return hit;
    }
    if (materializeArg) {
      const hit = checkGuardedWriteTarget(dir, materializeArg, ctx, { deleting: true });
      if (hit) return hit;
    }
    if ((isTedy || ["graph-write", "scaffold", "delete"].includes(pos[0] ?? "")) && repoArg) {
      const hit = checkGuardedWriteTarget(dir, repoArg, ctx, { deleting: true });
      if (hit) return hit;
    }
  }
  if ((scriptBase === "handoff.mjs" && verb === "create") || (isTedy && verb === "handoff" && subArgs[1] === "create")) {
    const hit = checkGuardedWriteTarget(dir, join(dir, "plans/drafts"), ctx);
    if (hit) return hit;
  }
  if (scriptBase === "studio.mjs" || (isTedy && verb === "studio")) {
    const hit = checkStudioArgs(dir, isTedy ? subArgs.slice(1) : subArgs, ctx);
    if (hit) return hit;
  }
  if (subArgs.some((a) => a === "--repo" || a.startsWith("--repo=") || a === "--out" || a.startsWith("--out="))) {
    const { hit } = checkOutAndRepoFlags(dir, isTedy ? subArgs.slice(1) : subArgs, ctx);
    if (hit) return hit;
  }

  if (!parsed.trustedPath || !isSafeLeadingWrapper(tokens, prefixCount) || hasFileOutputRedirect(tokens)) return null;
  return parsed.isProfileGuardRead ? { read: true } : null;
}

export const SETTINGS_REASON =
  "tedy gate: this changes Claude Code's user settings (settings.json, settings.local.json, or global ~/.claude/CLAUDE.md), which hold the permission mode, global instructions, and the deny rules protecting kit grants and hooks. Allow it only if the user asked for this exact change in this turn.";

export const AGY_SETTINGS_REASON =
  "tedy gate: this changes Antigravity's user settings, rules or installed plugin config (~/.gemini or ~/.t3/userdata/providers/antigravity), or a Codex folder (~/.codex or one that T3 Code uses), which control the permission mode, hooks and rules the kit enforces. Allow it only if the user asked for this exact change in this turn.";

export const UNDIFFABLE_TIER_REASON =
  "tedy gate: this changes infra.json or a project map in a form the gate cannot diff for a lowered deploy tier. Allow it only if the user asked for this exact change in this turn; an Edit, MultiEdit or Write is diffed instead of asked.";

export function isIntentionalMapShellCommand(input) {
  const cwd = input?.cwd ?? process.cwd();
  for (const item of bashInputs(input).inputs ?? []) {
    if (typeof item?.tool_input?.command !== "string") continue;
    for (const { text, changesDir } of walkCommands(item.tool_input.command, item.cwd ?? cwd).parts) {
      if (changesDir) continue;
      const tokens = tokenize(text);
      const name = basename(commandTokens(text)[0] ?? "");
      if (DELETERS.has(name) || name === "git" || tokens.some((t, at) => (/(?:^|\/)project-map\.mjs$/.test(t) && tokens[at + 1] === "set") || (/(?:^|\/)(?:tedy(?:-cli)?\.mjs|tedy)$/.test(t) && tokens[at + 1] === "map" && tokens[at + 2] === "set"))) return true;
    }
  }
  return false;
}

export const TIER_RECORD_REASON =
  "tedy gate: this changes the deploy tier record that project-map doctor compares every tier against, and deleting it accepts any lowered tier. Allow it only if the user asked for this exact change in this turn.";

export const KILL_SWITCH_REASON =
  "tedy gate: this changes the infra kill switch, which stops every infra-run.mjs call while it exists. Turning it on or off belongs to the user: allow it only if the user asked for this exact change in this turn.";

export const SIDE_FILE_REASON =
  "tedy gate: this edits a side file of a project map (its review calibration ledger or devops standards), which roles treat as settled decisions; the ledger is written through review-calibration.mjs record. Allow it only if the user asked for this exact change in this turn.";

export const GRANTS_REASON =
  "tedy gate: files under <state>/grants/ hold one-time action grants, staged outbox records and turn intents minted only by kit hooks; tools may not read, list, search, edit or write them.";

export const LOCKS_REASON =
  "tedy gate: files under <state>/locks/ coordinate atomic kit writes and auto-expire when stale; tools may not manually delete, edit or overwrite lock files.";

export const SHELL_RC_REASON =
  "tedy gate: this modifies a login shell startup file (~/.bashrc, ~/.zshrc, ~/.profile, ~/.config/fish/config.fish), which runs in every future terminal session. Allow it only if the user asked for this exact change in this turn.";

function shellRcTargets(home = homedir()) {
  const raw = [...SHELL_RC_BASENAMES.map((name) => join(home, name)), join(home, ".config", "fish", "config.fish")];
  return new Set([...raw, ...raw.map(real), ...raw.map(realFile)]);
}

function shellRcPatterns(home = homedir()) {
  const homes = [...new Set([home, real(home), realFile(home)])];
  const paths = new Set(homes.flatMap((h) => [...SHELL_RC_BASENAMES.map((name) => join(h, name)), join(h, ".config", "fish", "config.fish")]));
  return [...paths].map((path) => {
    const parts = path.replace(/^[/\\]+/, "").split(sep).filter(Boolean);
    return new RegExp(`(?<![\\w.-])${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(NAME_GAP)}(?![\\w.-])`);
  });
}

function shellRcCodeMentions(text, shellRcFiles, shellRcPats) {
  return [...shellRcFiles].some((file) => text.includes(file)) || shellRcPats.some((pattern) => pattern.test(text)) || (HOME_MENTION.test(text) && SHELL_RC_CODE_PAT.test(text));
}

function sedWriteTargets(command) {
  if (basename(command[0] ?? "") !== "sed") return [];
  const out = [];
  for (const token of command.slice(1)) {
    for (const m of token.matchAll(SED_WRITE_TARGET)) out.push(m[1]);
  }
  return out;
}

function changesShellRc(dir, tokens, command, prefixCount, shellRcFiles, shellRcPats, trusted = (path) => inside(KIT_ROOT, path)) {
  const reads = readsOnly(dir, command, GIT_READS) || interpreterInspectable(dir, tokens, command);
  const changed = (at) => !reads || writtenAt(tokens, at, prefixCount);
  const candidateLists = tokens.map((token) =>
    spellings(token).flatMap((form) => {
      const resolved = resolve(dir, expandHome(form));
      return [resolved, real(resolved), realFile(resolved)];
    }),
  );
  if (candidateLists.some((candidates, at) => changed(at) && candidates.some((target) => shellRcFiles.has(target)))) return true;
  if (sedWriteTargets(command).some((raw) => spellings(raw).some((form) => { const r = resolve(dir, expandHome(form)); return shellRcFiles.has(r) || shellRcFiles.has(real(r)) || shellRcFiles.has(realFile(r)); }))) return true;
  const folderToNames = new Map();
  for (const file of shellRcFiles) {
    const folder = dirname(file);
    if (!folderToNames.has(folder)) folderToNames.set(folder, new Set());
    folderToNames.get(folder).add(basename(file));
  }
  const tokenBasenames = new Set(tokens.flatMap((token) => spellings(token).map((form) => basename(form))));
  for (let at = 0; at < candidateLists.length; at += 1) {
    if (!changed(at)) continue;
    for (const target of candidateLists[at]) {
      const expectedNames = folderToNames.get(target);
      if (expectedNames && [...expectedNames].some((name) => tokenBasenames.has(name))) return true;
    }
  }
  return namesInCode(dir, command, (body) => shellRcCodeMentions(body, shellRcFiles, shellRcPats), trusted);
}

const weakenReason = (found) =>
  `tedy gate: this edit weakens a project map (${found.join("; ")}), so the gates and roles that read it would check less. Allow it only if the user asked for this exact change in this turn.`;

const tierReason = (lowered) =>
  `tedy gate: this edit lowers a deploy tier (${lowered.map((change) => `${change.key} was ${change.from}, now ${change.to}`).join("; ")}), so devops would treat that target with less care. Allow it only if the user asked for this exact change in this turn.`;

function movesRelease(dir, tokens, release) {
  if (tokens[0] !== "git") return false;
  let target = dir;
  let index = 1;
  while (index < tokens.length && tokens[index].startsWith("-")) {
    if (tokens[index] === "-C") target = resolve(target, expandHome(tokens[index + 1] ?? "."));
    index += tokens[index] === "-C" || tokens[index] === "-c" ? 2 : 1;
  }
  return HEAD_MOVES.has(tokens[index]) && inside(release, real(target));
}

const interpreterRuns = (tokens) => tokens.flatMap((token, at) => (INTERPRETER.test(basename(token)) ? [{ program: basename(token), args: tokens.slice(at + 1) }] : []));

function releaseArguments(dir, tokens, reads) {
  const cleaned = withoutRedirects(tokens);
  if (!cleaned.some((token) => token.includes("release.mjs"))) return [];
  const named = cleaned.findIndex((token) => RELEASE_SCRIPT.test(resolve(dir, expandHome(token))));
  if (named !== -1) return cleaned.slice(named + 1);
  if (reads) return [];
  for (const { program, args } of interpreterRuns(cleaned)) {
    const { script, index } = scriptOperand(program, args);
    if (script !== undefined && RELEASE_LIB.test(resolve(dir, expandHome(script)))) return args.slice(index + 1);
  }
  return [];
}

function copyLandsGuardedName(dir, program, words, profile) {
  const args = withoutRedirects(words);
  const operands = [];
  let target = null;
  for (let at = 0; at < args.length; at += 1) {
    if (program !== "rsync" && TARGET_FLAG.test(args[at])) target = args[++at] ?? "";
    else if (TARGET_VALUE.test(args[at])) target = args[at].replace(TARGET_VALUE, "");
    else if (!args[at].startsWith("-")) operands.push(args[at]);
  }
  const destination = target ?? operands.at(-1);
  if (destination === undefined) return false;
  const sources = target === null ? operands.slice(0, -1) : operands;
  const lands = spellings(destination).map((form) => real(resolve(dir, expandHome(form))));
  if (lands.includes(dirname(profile))) return sources.some((source) => basename(source) === basename(profile));
  if (!lands.includes(profile)) return false;
  if ((target !== null && !sources.length) || (program !== "rsync" && args.some((arg) => NO_TARGET_FLAG.test(arg)))) return true;
  return sources.some((source) => {
    const leaf = basename(source);
    return GUARDED_FILES.includes(leaf) || UNKNOWN_LEAF.test(leaf) || leaf === "." || (program === "rsync" && source.endsWith("/"));
  });
}

const landsGuardedName = (dir, tokens, profile) =>
  tokens.some((token, at) => {
    if (!COPIERS.has(basename(token))) return false;
    const end = tokens.findIndex((later, index) => index > at && RUN_END.has(later));
    return copyLandsGuardedName(dir, basename(token), tokens.slice(at + 1, end < 0 ? tokens.length : end), profile);
  });

function guardedPatterns(profile) {
  const home = homedir();
  const paths = new Set(GUARDED_FILES.flatMap((name) => [join(profile, name), real(join(profile, name))]));
  return [...paths].map((path) => {
    const parts = (inside(home, path) ? path.slice(home.length + 1) : path.slice(1)).split(sep);
    return new RegExp(`(?<![\\w.-])${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(NAME_GAP)}(?![\\w.-])`);
  });
}

const writesInline = (tokens, patterns) => {
  const first = tokens.findIndex((token) => INTERPRETER.test(basename(token)));
  return first !== -1 && tokens.slice(first + 1).some((arg) => patterns.some((pattern) => pattern.test(arg)) && WRITE_CALL.test(arg));
};

function isTrustedKitPath(path, kitGit) {
  if (inside(KIT_ROOT, path)) return true;
  if (isClaudePluginCachePath(path, process.env, ["scripts", "lib"])) return true;
  if (!kitGit) return false;
  for (const marker of [`${sep}plugin${sep}`, `${sep}bin${sep}`, `${sep}scripts${sep}`]) {
    const idx = path.lastIndexOf(marker);
    if (idx > 0 && commonGitDir(path.slice(0, idx)) === kitGit) return true;
  }
  return false;
}

function interpreterInspectable(dir, tokens, command) {
  const [program, ...args] = command;
  if (!program || !INTERPRETER.test(basename(program))) return false;
  if (tokens.some((token) => COPIERS.has(basename(token)) || DELETERS.has(basename(token)))) return false;
  const { script, inline } = scriptOperand(program, args);
  if (inline) return true;
  if (script === undefined || script === "-") return false;
  try {
    return statSync(resolve(dir, expandHome(script))).isFile();
  } catch {
    return false;
  }
}

function gitShape(dir, command) {
  if (basename(command[0] ?? "") !== "git") return { sub: null, base: dir };
  const at = command.indexOf("-C");
  const sub = command.slice(1).find((token, index, rest) => !token.startsWith("-") && rest[index - 1] !== "-C") ?? null;
  return { sub, base: at >= 0 && command[at + 1] ? resolve(dir, expandHome(command[at + 1])) : dir };
}

function readsOnly(dir, command, gitReads = GIT_KEEPS_TREE) {
  const name = basename(command[0] ?? "");
  if (name === "rg") return !command.some((token) => RG_PREPROCESSOR.test(token));
  if (name === "fd" || name === "fdfind") return !command.some((token) => FD_EXEC_FLAG.test(token));
  if (name === "find") return !command.some((token) => FIND_WRITES.test(token));
  if (name === "sed") return !command.some((token) => SED_IN_PLACE.test(token)) && !command.slice(1).some((token) => SED_WRITES.test(token));
  if (name === "git") return gitReads.has(gitShape(dir, command).sub) && !command.some((token) => GIT_WRITES_OR_RUNS.test(token));
  if (name === "agy") return (command[1] === "plugin" && command[2] === "validate") || (command.length === 2 && ["--version", "-v", "--help", "-h"].includes(command[1]));
  return READERS.has(name);
}

function changesSettings(dir, tokens, command, prefixCount, files, claudeCacheRoots, settingsInodes = null, trusted = (path) => inside(KIT_ROOT, path)) {
  const reads = readsOnly(dir, command, GIT_READS) || interpreterInspectable(dir, tokens, command);
  const changed = (at) => !reads || writtenAt(tokens, at, prefixCount);
  const prog0 = basename(command[0] ?? "");
  const lastPosIdx = prog0 === "mv" ? tokens.findLastIndex((t) => !t.startsWith("-") && !OUTPUT_REDIRECT.test(t)) : -1;
  const delParent = (at) => (prog0 === "rm" && command.some((c) => /^-[a-zA-Z]*[rR]|^--recursive$/.test(c))) || (prog0 === "find" && command.some((c) => FIND_WRITES.test(c))) || (prog0 === "mv" && at !== lastPosIdx);
  const formsOf = (raw) => spellings(raw).flatMap((f) => { const r = resolve(dir, expandHome(f)); return [r, real(r), realFile(r)]; });
  const lists = tokens.map(formsOf);
  const hitsFile = (p) => files.has(p) || sharesInode(p, settingsInodes);
  if (lists.some((fs, at) => changed(at) && fs.some((p) => hitsFile(p) || claudeCacheRoots.some((r) => inside(r, p) || (delParent(at) && inside(p, r))) || (delParent(at) && [...files].some((f) => inside(p, f)))))) return true;
  if (sedWriteTargets(command).some((raw) => formsOf(raw).some(hitsFile))) return true;
  const folders = new Set([...files].map(dirname));
  const names = new Set([...files].map((file) => basename(file)));
  if (lists.some((fs, at) => changed(at) && fs.some((p) => folders.has(p))) && tokens.some((token) => names.has(basename(token)))) return true;
  return namesInCode(dir, command, (text) => NAMES_SETTINGS.test(text) || [...files, ...claudeCacheRoots].some((file) => text.includes(file)), trusted);
}

const AGY_EXACT_REL = ["settings.json", "settings.local.json", "GEMINI.md", "tedy-rules.agy.md", "shared-core.agy.md", "AGENTS.md", "antigravity/settings.json", "antigravity/settings.local.json", "antigravity/GEMINI.md", "antigravity-cli/settings.json", "antigravity-cli/settings.local.json", "antigravity-cli/keybindings.json", "antigravity-acp/settings.json", "config/config.json", "config/hooks.json", "config/mcp_config.json", "config/plugins.json", "config/skills.json", "config/AGENTS.md", "config/GEMINI.md"];
const AGY_SUBTREE_REL = ["antigravity/rules", "antigravity-cli/plugins", "antigravity-cli/skills", "config/hooks", "config/plugins", "config/rules", "config/skills", "config/agents"];
const CODEX_EXACT_REL = ["hooks.json", "config.toml", "AGENTS.md", "tedy-rules.codex.md", "shared-core.codex.md"];
const CODEX_SUBTREE_REL = ["plugins", "skills"];

function agySettingsPlaces(gemini, t3Providers, codex) {
  const geminiRoots = [...new Set([gemini, real(gemini), realFile(gemini)])];
  const codexInput = Array.isArray(codex) ? codex : codex ? [codex] : [];
  const codexRoots = [...new Set(codexInput.flatMap((c) => [c, real(c), realFile(c)]))];
  const t3Roots = [...new Set([t3Providers, real(t3Providers), realFile(t3Providers)])];
  const exact = new Set([...geminiRoots.flatMap((g) => AGY_EXACT_REL.map((r) => join(g, ...r.split("/")))), ...codexRoots.flatMap((c) => CODEX_EXACT_REL.map((r) => join(c, ...r.split("/"))))]);
  const subtrees = [...geminiRoots.flatMap((g) => AGY_SUBTREE_REL.map((r) => join(g, ...r.split("/")))), ...codexRoots.flatMap((c) => CODEX_SUBTREE_REL.map((r) => join(c, ...r.split("/"))))];
  const parents = new Set([...geminiRoots, ...geminiRoots.flatMap((g) => ["config", "antigravity", "antigravity-cli"].map((d) => join(g, d))), ...codexRoots, ...t3Roots]);
  return { exact, subtrees, parents, t3Roots };
}

function isAgyTarget(target, agy, { deleting = false, recursiveDelete = false } = {}) {
  if (agy.exact.has(target)) return true;
  if (agy.subtrees.some((sub) => inside(sub, target))) return true;
  if (WORKSPACE_AGY_EXEC.test(target)) return true;
  if (deleting && agy.parents.has(target)) return true;
  if (recursiveDelete && [...agy.parents].some((p) => inside(target, p))) return true;
  for (const root of agy.t3Roots) {
    if (!inside(root, target) || target === root) continue;
    const rel = target.slice(root.length + 1).split(sep);
    if (recursiveDelete && rel.length === 1) return true;
    if (rel[1] === "config") return true;
    if (rel.length === 2 && (rel[1] === "GEMINI.md" || rel[1] === "AGENTS.md" || rel[1] === "settings.json" || rel[1] === "settings.local.json")) return true;
    if (rel.length === 3 && rel[1] === "antigravity-acp" && (rel[2] === "settings.json" || rel[2] === "settings.local.json")) return true;
  }
  return false;
}

const agyCodeMentions = (text, agy) => NAMES_AGY_SETTINGS.test(text) || [...agy.exact, ...agy.subtrees].some((item) => text.includes(item));

function changesAgySettings(dir, tokens, command, prefixCount, agy, trusted = (path) => inside(KIT_ROOT, path)) {
  const reads = readsOnly(dir, command, GIT_READS) || interpreterInspectable(dir, tokens, command);
  const changed = (at) => !reads || writtenAt(tokens, at, prefixCount);
  const deleting = DELETERS.has(basename(command[0] ?? ""));
  const candidateLists = tokens.map((token) =>
    spellings(token).flatMap((form) => {
      const resolved = resolve(dir, expandHome(form));
      return [resolved, real(resolved), realFile(resolved)];
    }),
  );
  if (candidateLists.some((candidates, at) => changed(at) && candidates.some((target) => isAgyTarget(target, agy, { deleting })))) return true;
  return namesInCode(dir, command, (text) => agyCodeMentions(text, agy), trusted);
}

const realFile = realDeep;

const STRONGER = [KILL_SWITCH_REASON, TIER_RECORD_REASON, UNDIFFABLE_TIER_REASON];
const stronger = (a, b) => (!a ? b : !b ? a : STRONGER.indexOf(a) <= STRONGER.indexOf(b) ? a : b);

function changesTiers(dir, tokens, command, prefixCount, { profile, records, killSwitch }, trusted = (path) => inside(KIT_ROOT, path)) {
  const name = basename(command[0] ?? "");
  const git = gitShape(dir, command);
  const treeWrite = GIT_TREE_WRITES.has(git.sub) && !(git.sub === "stash" && ["list", "show"].includes(command[command.indexOf("stash") + 1]));
  const reader = readsOnly(dir, command);
  const inspectable = interpreterInspectable(dir, tokens, command);
  const destructive = DELETERS.has(name) || treeWrite || (name === "find" && !reader);
  const projects = join(profile, "projects");
  const holdsMaps = (path) => path === projects || projects.startsWith(`${path}/`);
  const bases = [...new Set([dir, treeWrite ? git.base : dir])];
  if (treeWrite && holdsMaps(real(git.base))) return UNDIFFABLE_TIER_REASON;
  let found = null;
  tokens.forEach((token, at) => {
    const paths = spellings(token).flatMap((form) => bases.map((base) => realFile(resolve(base, expandHome(form)))));
    const kill = paths.includes(killSwitch);
    const record = paths.some((path) => inside(records, path));
    if (destructive && paths.some(holdsMaps)) found = stronger(found, UNDIFFABLE_TIER_REASON);
    const named = (path) => existsSync(path) || (token.includes("/") && existsSync(dirname(path)));
    if (!kill && !record && !paths.some((path) => isTierFile(profile, path) || (inProjects(profile, path) && named(path)))) return;
    if ((reader || (inspectable && !kill && !record)) && !writtenAt(tokens, at, prefixCount)) return;
    found = stronger(found, kill ? KILL_SWITCH_REASON : record ? TIER_RECORD_REASON : UNDIFFABLE_TIER_REASON);
  });
  if (found) return found;
  const named = (text) => NAMES_TIER_FILES.test(text) || text.includes(join(profile, "projects"));
  return namesInCode(dir, command, named, trusted) ? UNDIFFABLE_TIER_REASON : null;
}

function tierEdit(input, target, places) {
  if (target === places.killSwitch) return KILL_SWITCH_REASON;
  if (inside(places.records, target)) return TIER_RECORD_REASON;
  if (inProjects(places.profile, target) && dirname(target) !== join(places.profile, "projects")) return SIDE_FILE_REASON;
  if (!isTierFile(places.profile, target)) return null;
  const { undiffable, lowered, weakened } = tierEditCheck(input, target, places.profile);
  if (undiffable) return UNDIFFABLE_TIER_REASON;
  return lowered.length ? tierReason(lowered) : weakened.length ? weakenReason(weakened) : null;
}

function parsedValue(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function changesTrackerValue(profile, name, key, value) {
  if (key !== "tracker" && !key.startsWith("tracker.")) return false;
  let map;
  try {
    map = JSON.parse(readFileSync(join(profile, "projects", `${name}.json`), "utf8"));
  } catch {
    return true;
  }
  const current = valueAt(map, key);
  return current !== undefined && JSON.stringify(current) !== JSON.stringify(parsedValue(value));
}

const TOPOLOGY_RANK = { solo: 0, "feature-owner": 1, "multi-team": 2 };
const topoRank = (v) => (v === undefined || v === null ? 1 : typeof v === "string" ? (TOPOLOGY_RANK[v] ?? -1) : -1);

function weakensDomainOrTopology(profile, name, key, value) {
  if (key !== "domain_profile" && key !== "topology") return false;
  let map;
  try {
    map = JSON.parse(readFileSync(join(profile, "projects", `${name}.json`), "utf8"));
  } catch {
    return true;
  }
  const next = parsedValue(value);
  if (key === "domain_profile") {
    return typeof map.domain_profile === "string" && map.domain_profile !== "web2" && map.domain_profile !== next;
  }
  return topoRank(next) < topoRank(map.topology);
}

const WEAKENING_SET = (profile, [name = "", key = "", value = ""]) =>
  /^deploy(?:\.|$)/.test(key) || (/^repos\.\d+\.readonly$/.test(key) && value !== "true") || /^repos(?:\.\d+)?$/.test(key) || (key === "tracker" && /^(?:false|null)$/.test(value)) || changesTrackerValue(profile, name, key, value) || weakensDomainOrTopology(profile, name, key, value);

function touchesGrants(target, grantsRoots, recursive = false, inodeSet = null) {
  return sharesInode(target, inodeSet) || grantsRoots.some((root) => inside(root, target) || (recursive && inside(target, root)));
}

export function evaluate(input, { profile = profileDir(), release = releaseDir(), settings = CLAUDE_SETTINGS, state = stateDir(), gemini = geminiDir(), t3Providers = t3ProvidersDir(), codex = codexSettingsDirs() } = {}) {
  const cwd = input.cwd ?? process.cwd();
  const grantsRaw = resolve(state, "grants");
  const grantsRoots = [...new Set([grantsRaw, real(grantsRaw), realFile(grantsRaw)])];
  const grantInodes = collectInodes(grantsRaw);
  const locksRaw = resolve(state, "locks");
  const locksRoots = [...new Set([locksRaw, real(locksRaw), realFile(locksRaw)])];
  const lockInodes = collectInodes(locksRaw);
  const guarded = new Set(GUARDED_FILES.flatMap((name) => [real(join(profile, name)), realFile(join(profile, name))]));
  const claudeDir = dirname(settings);
  const settingsFiles = [settings, join(claudeDir, "settings.local.json"), join(claudeDir, "CLAUDE.md"), join(claudeDir, "plugins", "installed_plugins.json")];
  const files = new Set([...settingsFiles, ...settingsFiles.map(real), ...settingsFiles.map(realFile)]);
  const settingsInodes = new Set(settingsFiles.flatMap((file) => [...collectInodes(file, 0)]));
  const claudeCacheRaw = join(claudeDir, "plugins", "cache", "tedy-kit");
  const claudeCacheRoots = [...new Set([claudeCacheRaw, real(claudeCacheRaw), realFile(claudeCacheRaw)])];
  const agy = agySettingsPlaces(gemini, t3Providers, codex);
  const shellRcFiles = shellRcTargets();
  const shellRcPats = shellRcPatterns();
  const releaseRoot = real(release);
  const kitGit = commonGitDir(dirname(KIT_ROOT)) ?? commonGitDir(releaseRoot);
  const trustedKit = (path) => isTrustedKitPath(path, kitGit);
  const places = { profile: real(profile), records: real(join(state, "deploy-tiers")), killSwitch: realFile(join(state, KILL_FILE)) };
  if (input.tool_name === "Read" || input.tool_name === "Grep" || input.tool_name === "Glob") {
    const isSearch = input.tool_name === "Grep" || input.tool_name === "Glob";
    const raws = [input.tool_input?.file_path, input.tool_input?.path].filter((v) => typeof v === "string");
    const pattern = input.tool_name === "Glob" ? input.tool_input?.pattern : undefined;
    if (typeof pattern === "string" && GRANTS_MENTION.test(pattern)) return GRANTS_REASON;
    if (raws.length) {
      for (const raw of raws) {
        if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;
        const resolved = resolve(cwd, expandHome(raw));
        if ([resolved, real(resolved), realFile(resolved)].some((target) => touchesGrants(target, grantsRoots, isSearch, grantInodes))) return GRANTS_REASON;
        if (typeof pattern === "string" && globReachesRoot(resolved, pattern, grantsRoots)) return GRANTS_REASON;
      }
    } else if (isSearch && (touchesGrants(real(resolve(cwd)), grantsRoots, true, grantInodes) || (typeof pattern === "string" && globReachesRoot(resolve(cwd), pattern, grantsRoots)))) {
      return GRANTS_REASON;
    }
    return null;
  }
  if (EDIT_TOOLS.has(input.tool_name)) {
    const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
    if (typeof path !== "string") return null;
    if (GRANTS_MENTION.test(path)) return GRANTS_REASON;
    const resolved = resolve(cwd, expandHome(path));
    const targets = [resolved, real(resolved), realFile(resolved)];
    if (targets.some((target) => touchesGrants(target, grantsRoots, false, grantInodes))) return GRANTS_REASON;
    if (targets.some((target) => touchesGrants(target, locksRoots, false, lockInodes))) return LOCKS_REASON;
    if (targets.some((target) => guarded.has(target))) return REASON;
    if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;
    if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;
    if (targets.some((target) => shellRcFiles.has(target))) return SHELL_RC_REASON;
    return tierEdit(input, realFile(resolved), places);
  }
  const code = input.tool_input?.code;
  if (CTX_CODE_TOOL.test(String(input.tool_name ?? ""))) {
    for (const raw of [input.tool_input?.file, input.tool_input?.path]) {
      if (typeof raw !== "string") continue;
      if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;
      const resolved = resolve(cwd, expandHome(raw));
      const targets = [resolved, real(resolved), realFile(resolved)];
      if (targets.some((target) => touchesGrants(target, grantsRoots, true, grantInodes))) return GRANTS_REASON;
      if (targets.some((target) => touchesGrants(target, locksRoots, true, lockInodes))) return LOCKS_REASON;
      if (targets.some((target) => guarded.has(target))) return REASON;
      if (targets.some((target) => files.has(target) || sharesInode(target, settingsInodes) || claudeCacheRoots.some((r) => inside(r, target)))) return SETTINGS_REASON;
      if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;
      if (targets.some((target) => shellRcFiles.has(target))) return SHELL_RC_REASON;
    }
  }
  if (CTX_CODE_TOOL.test(String(input.tool_name ?? "")) && input.tool_input?.language !== "shell" && typeof code === "string") {
    const foldedCode = foldLiteralConcat(code);
    if (grantsCodeMention(foldedCode, grantsRoots)) return GRANTS_REASON;
    const changes = (named) => codeChanges(code, named, input.tool_input.language);
    if (changes((text) => locksCodeMention(text, locksRoots))) return LOCKS_REASON;
    if (changes((text) => NAMES_SETTINGS.test(text) || [...files, ...claudeCacheRoots].some((file) => text.includes(file)))) return SETTINGS_REASON;
    if (changes((text) => agyCodeMentions(text, agy))) return AGY_SETTINGS_REASON;
    if (changes((text) => shellRcCodeMentions(text, shellRcFiles, shellRcPats))) return SHELL_RC_REASON;
    if (changes((text) => NAMES_TIER_FILES.test(text) || text.includes(join(profile, "projects")))) return UNDIFFABLE_TIER_REASON;
  }
  let settingsChange = false;
  let agySettingsChange = false;
  let shellRcChange = false;
  let tierChange = null;
  const patterns = guardedPatterns(profile);
  for (const item of bashInputs(input).inputs ?? []) {
    if (item.tool_name !== "Bash" || typeof item.tool_input?.command !== "string") continue;
    if (grantsCodeMention(foldLiteralConcat(item.tool_input.command), grantsRoots)) return GRANTS_REASON;
    for (const { text, dir, changesDir } of walkCommands(item.tool_input.command, item.cwd ?? cwd).parts) {
      if (changesDir) continue;
      const tokens = tokenize(text);
      if (tokens.some((token) => spellings(token).some((form) => [resolve(dir, expandHome(form)), real(resolve(dir, expandHome(form))), realFile(resolve(dir, expandHome(form)))].some((target) => touchesGrants(target, grantsRoots, false, grantInodes))))) return GRANTS_REASON;
      const { tokens: command, prefixCount } = commandWords(text);
      if (namesInCode(dir, command, (body) => grantsCodeMention(body, grantsRoots), trustedKit, true)) return GRANTS_REASON;
      const readsForLocks = readsOnly(dir, command, GIT_READS);
      const prog0 = basename(command[0] ?? "");
      const lastPosIdx = prog0 === "mv" ? tokens.findLastIndex((t) => !t.startsWith("-") && !OUTPUT_REDIRECT.test(t)) : -1;
      const deletesLocksAt = (at) => (["rm", "rmdir", "unlink", "shred", "trash", "trash-put"].includes(prog0) && !OUTPUT_REDIRECT.test(tokens[at])) || (prog0 === "mv" && at !== lastPosIdx) || (prog0 === "find" && command.some((c) => /^-(?:delete|exec|execdir|ok|okdir)$/.test(c)));
      if (tokens.some((token, at) => (!readsForLocks || writtenAt(tokens, at, prefixCount)) && spellings(token).some((form) => [resolve(dir, expandHome(form)), real(resolve(dir, expandHome(form))), realFile(resolve(dir, expandHome(form)))].some((target) => touchesGrants(target, locksRoots, deletesLocksAt(at), lockInodes))))) return LOCKS_REASON;
      if (namesInCode(dir, command, (body) => locksCodeMention(body, locksRoots), trustedKit)) return LOCKS_REASON;
      if (movesRelease(dir, tokens, releaseRoot)) return REASON;
      const ctlVerdict = classifyTrustedTedyOrCtl(dir, command, tokens, prefixCount, { places, guarded, files, claudeCacheRoots, agy, shellRcFiles, grantsRoots, locksRoots, releaseRoot });
      if (ctlVerdict?.reason) return ctlVerdict.reason;
      if (ctlVerdict?.tier) { tierChange = stronger(tierChange, ctlVerdict.tier); if (!tokens.some((t) => OUTPUT_REDIRECT.test(t))) continue; }
      if (ctlVerdict?.read) continue;
      const reads = readsOnly(dir, command, GIT_READS);
      const inspectable = interpreterInspectable(dir, tokens, command);
      const args = releaseArguments(dir, tokens, reads);
      if (args.includes("--rollback")) return ROLLBACK_REASON;
      if (args.length && !args.includes("--check") && args.join(" ") !== "--help") return RELEASE_REASON;
      if (tokens.some((token, at) => /(?:^|\/)profile\.mjs$/.test(token) && tokens[at + 1] === "publish-approval" && tokens[at + 2] !== undefined)) return REASON;
      if (tokens.some((token, at) => /(?:^|\/)profile\.mjs$/.test(token) && (tokens[at + 1] === "set" || tokens[at + 1] === "antigravity-sync"))) return REASON;
      if (tokens.some((token, at) => /(?:^|\/)project-map\.mjs$/.test(token) && tokens[at + 1] === "set" && WEAKENING_SET(places.profile, tokens.slice(at + 2, at + 5)))) tierChange = stronger(tierChange, UNDIFFABLE_TIER_REASON);
      if (tokens.some((token, at) => (!(reads || inspectable) || writtenAt(tokens, at, prefixCount)) && spellings(token).some((form) => guarded.has(real(resolve(dir, expandHome(form)))) || guarded.has(realFile(resolve(dir, expandHome(form))))))) return REASON;
      if (!reads && (landsGuardedName(dir, tokens, places.profile) || writesInline(tokens, patterns))) return REASON;
      if (inspectable && namesInCode(dir, command, (body) => patterns.some((pattern) => pattern.test(body)), trustedKit)) return REASON;
      shellRcChange ||= changesShellRc(dir, tokens, command, prefixCount, shellRcFiles, shellRcPats, trustedKit);
      settingsChange ||= changesSettings(dir, tokens, command, prefixCount, files, claudeCacheRoots, settingsInodes, trustedKit);
      agySettingsChange ||= changesAgySettings(dir, tokens, command, prefixCount, agy, trustedKit);
      tierChange = stronger(tierChange, changesTiers(dir, tokens, command, prefixCount, places, trustedKit));
    }
  }
  return settingsChange ? SETTINGS_REASON : agySettingsChange ? AGY_SETTINGS_REASON : shellRcChange ? SHELL_RC_REASON : tierChange;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const reason = evaluate(input);
    if (reason === GRANTS_REASON || reason === LOCKS_REASON) {
      logGate({ hook: "profile-guard-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, ...callFields(input), reason: head(reason) });
      deny(reason);
    } else if (reason) {
      logGate({ hook: "profile-guard-gate", decision: "ask", tool: input.tool_name, cwd: input.cwd, ...callFields(input), reason: head(reason) });
      ask(reason);
    }
  } catch (error) {
    logGate({ hook: "profile-guard-gate", decision: "ask-on-error", error: error.message });
    ask(REASON);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
