import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { callFields, head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { profileDir } from "../lib/profile-config.mjs";
import { CLAUDE_SETTINGS } from "../lib/publish-approval-settings.mjs";
import { inProjects, isTierFile, tierEditCheck, valueAt } from "../lib/deploy-tier-edits.mjs";
import { KILL_FILE, stateDir } from "../lib/state-dir.mjs";
import { INTERPRETER, SHELLS, scriptOperand, withoutRedirects } from "../lib/shell-program-arguments.mjs";
import { bashInputs, commandTokens } from "./git-gate.mjs";
import { expandHome, tokenize, walkCommands } from "../lib/shell-segments.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const GUARDED_FILES = ["config.json", "rules.md"];
const HEAD_MOVES = new Set(["checkout", "switch", "reset", "pull", "merge", "rebase"]);
const GIT_TREE_WRITES = new Set([...HEAD_MOVES, "restore", "rm", "mv", "clean", "stash", "apply", "revert", "cherry-pick"]);
const GIT_KEEPS_TREE = new Set(["log", "show", "diff", "status", "blame", "ls-files", "grep", "rev-parse", "shortlog", "add", "commit", "fetch"]);
const GIT_READS = new Set(["log", "show", "diff", "status", "blame", "ls-files", "grep", "rev-parse", "shortlog"]);
const SED_IN_PLACE =/^(?:-[a-zA-Z]*i|--in-place)/;
const DELETERS = new Set(["rm", "rmdir", "mv", "unlink", "shred", "trash", "trash-put"]);
const FIND_WRITES = /^-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/;
const RG_PREPROCESSOR = /^--(?:pre|hostname-bin)(?:=|$)/;
const GIT_WRITES_OR_RUNS = /^(?:--output(?:=|$)|--ext-diff$|-O|--open-files-in-pager(?:=|$))/;
const CTX_CODE_TOOL = /^mcp__.*__ctx_(execute|execute_file)$/;
const NAMES_SETTINGS = /\.claude\b[\s\S]{0,40}?settings(?:\.local)?\.json/;
const NAMES_AGY_SETTINGS = /\.gemini\b[\s\S]{0,60}?(?:settings(?:\.local)?\.json|keybindings\.json|GEMINI\.md|tedy-rules\.agy\.md|AGENTS\.md|(?:config|hooks|mcp_config|plugins|skills)\.json|\b(?:antigravity-cli|hooks|plugins|rules|skills|agents)\b)|providers\b[\s\S]{0,40}?antigravity\b[\s\S]{0,80}?(?:\bconfig\b|GEMINI\.md|AGENTS\.md|settings\.json)|(?:\.agents?|_agents?)[\\/](?:(?:hooks|mcp_config|plugins|skills|rules)\.json|(?:hooks|plugins)\b)|\.antigravity-plugin\b/;
const WORKSPACE_AGY_EXEC = /(?:^|[\\/])(?:\.agents?|_agents?)[\\/](?:(?:hooks|mcp_config|plugins|skills|rules)\.json|(?:hooks|plugins)(?:[\\/]|$))|(?:^|[\\/])\.antigravity-plugin(?:[\\/]|$)/i;
const REDIRECT_PREFIX = /^\d*(?:&>>?|>>?\|?|<)/;
const HOME_VARIABLE = /^\$(?:\{HOME\}|HOME(?![A-Za-z0-9_]))/;
const NAMES_TIER_FILES = /\binfra\.json\b|deploy-tiers/;
const OUTPUT_REDIRECT = /^\d*(?:&>>?|>>?\|?)/;
const KIT_ROOT = real(fileURLToPath(new URL("..", import.meta.url)));
const READERS = new Set(["cat", "head", "tail", "wc", "jq", "rg", "grep", "diff", "cmp", "stat", "ls", "file", "sha256sum", "md5sum", "dirname", "basename", "realpath"]);
const COPIERS = new Set(["cp", "mv", "rsync", "install", "ln"]);
const TARGET_FLAG = /^(?:-[a-zA-Z]*t|--target-directory)$/;
const TARGET_VALUE = /^--target-directory=/;
const NO_TARGET_FLAG = /^(?:-[a-zA-Z]*T[a-zA-Z]*|--no-target-directory)$/;
const UNKNOWN_LEAF = /[*?[{$]/;
const RUN_END = new Set([";", "+", ":::", "::::"]);
const WRITE_CALL = /\b(?:writeFile|writeTextFile|appendFile|copyFile|rename|unlink|truncate|rm|cp)(?:Sync)?\s*\(|\b(?:createWriteStream|write_text|write_bytes|file_put_contents)\s*\(|(?:\b|_)dump\s*\((?![^;\n]{0,200}sys\.stdout)|\b(?:shutil\.(?:copy\w*|move|rmtree)|os\.(?:replace|remove))\s*\(|\bopen(?:Sync)?\s*\([^;\n]{0,300}?,\s*(?:mode\s*=\s*)?['"][rbt]*[wax+][rwaxbt+]*['"]\s*[,)]|(?<!stdout|stderr|stdout\.buffer|stderr\.buffer)\.write\s*\(/;
const MUTATES_OR_SPAWNS = new RegExp(
  `${WRITE_CALL.source}|\\b(?:chmod|chown|utimes|lutimes|link|symlink|mkdir|mkdtemp)(?:Sync)?\\s*\\(|\\b(?:promises|fsPromises)\\s*\\.\\s*(?:writeFile|appendFile|copyFile|rename|unlink|truncate|rm|cp|chmod|chown|link|symlink|open)\\b|\\b(?:Bun\\.write|Deno\\.(?:writeFile|writeTextFile|remove|rename|copyFile|chmod|symlink|link)(?:Sync)?)\\s*\\(|\\.(?:unlink|rmdir|rename|replace|chmod|touch|symlink_to|hardlink_to)\\s*\\(|\\b(?:os\\.(?:chmod|chown|unlink|rename|link|symlink|system|popen|exec\\w*|spawn\\w*)|subprocess\\.|child_process|execSync|execFileSync|spawnSync|execFile|spawn)\\b`,
);
const READ_CALLS = new Set(["readFileSync", "existsSync", "statSync", "lstatSync", "readdirSync", "require", "open"]);
const ALLOWED_KW = new Set(["encoding", "errors", "mode"]);
const NAME_GAP = "[\\s'\"`,/+()]{1,12}";

export const releaseDir = (env = process.env) => env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release");
export const geminiDir = (env = process.env) => env.TEDY_GEMINI_DIR || join(homedir(), ".gemini");
export const t3ProvidersDir = (env = process.env) => env.TEDY_T3_PROVIDERS_DIR || join(homedir(), ".t3", "userdata", "providers", "antigravity");

export const REASON =
  "tedy gate: this changes the profile config or rules, or moves the release worktree the live plugin runs from. Allow it only if the user asked for this exact change in this turn.";

export const ROLLBACK_REASON =
  "tedy gate: this moves the release worktree the live plugin runs from back to an earlier tag and records it as the release tag; nothing is tagged, committed or sent. Allow it only if the user asked for this rollback in this turn.";

export const RELEASE_REASON =
  "tedy gate: this releases the kit: tags, pushes main and the tag, and moves the release worktree the live plugin runs from. This prompt is the user's one approval for the release; allow it only if the user asked to release this tag.";

const RELEASE_SCRIPT = /(?:^|\/)plugin\/scripts\/release\.mjs$/;
const RELEASE_LIB = /(?:^|\/)plugin\/lib\/release\.mjs$/;
const KIT_CTL_READ_VERBS = new Set(["check", "inspect", "adr", "impact", "trace-slice"]);
const KIT_CTL_VALUE_FLAGS = new Set(["--repo", "--topic", "--days", "--limit"]);
const TEDY_SCRIPT_BASES = new Set([
  "kit-ctl.mjs",
  "tedy.mjs",
  "tedy-cli.mjs",
  "kb-search.mjs",
  "handoff.mjs",
  "studio.mjs",
  "prior-art-sweep.mjs",
  "compat-check.mjs",
  "kit-digest.mjs",
  "domain-check.mjs",
  "ui-layout-check.mjs",
]);

function kitCtlPositionals(args) {
  const pos = [];
  let repoArg = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--repo") {
      repoArg = args[++i] ?? null;
      continue;
    }
    if (a.startsWith("--repo=")) {
      repoArg = a.slice("--repo=".length);
      continue;
    }
    if (KIT_CTL_VALUE_FLAGS.has(a)) {
      i += 1;
      continue;
    }
    if (a.startsWith("-")) continue;
    pos.push(a);
  }
  return { pos, repoArg };
}

function parseTedyOrCtlCommand(dir, command) {
  if (!command.length) return null;
  const rawProg = command[0] ?? "";
  const prog = basename(rawProg);
  if (INTERPRETER.test(prog)) {
    const { script, index, inline } = scriptOperand(prog, command.slice(1));
    if (inline || !script) return null;
    const scriptBase = basename(script);
    if (!TEDY_SCRIPT_BASES.has(scriptBase)) return null;
    return { scriptBase, subArgs: command.slice(index + 2), scriptPath: real(resolve(dir, expandHome(script))) };
  }
  if (prog === "tedy" || TEDY_SCRIPT_BASES.has(prog)) {
    return {
      scriptBase: prog === "tedy" ? "tedy.mjs" : prog,
      subArgs: command.slice(1),
      scriptPath: rawProg.includes("/") ? real(resolve(dir, expandHome(rawProg))) : null,
    };
  }
  if (prog === "npx") {
    const npxIdx = command.slice(1).findIndex((a) => !a.startsWith("-"));
    const target = npxIdx !== -1 ? command[npxIdx + 1] : "";
    if (target === "tedy" || basename(target) === "tedy.mjs") {
      return { scriptBase: "tedy.mjs", subArgs: command.slice(npxIdx + 2), scriptPath: null };
    }
  }
  return null;
}

function checkGuardedWriteTarget(dir, targetArg, ctx, { deleting = false } = {}) {
  if (!targetArg) return null;
  const resolved = resolve(dir, expandHome(targetArg));
  const candidates = [resolved, real(resolved), realFile(resolved)];
  if (candidates.some((t) => touchesGrants(t, ctx.grantsRoots))) return { reason: GRANTS_REASON };
  if (candidates.some((t) => ctx.guarded.has(t) || inside(ctx.releaseRoot, t))) return { reason: REASON };
  if (candidates.some((t) => ctx.files.has(t))) return { reason: SETTINGS_REASON };
  if (candidates.some((t) => isAgyTarget(t, ctx.agy, { deleting }))) return { reason: AGY_SETTINGS_REASON };
  if (candidates.some((t) => t === ctx.places.killSwitch)) return { tier: KILL_SWITCH_REASON };
  if (candidates.some((t) => inside(ctx.places.records, t))) return { tier: TIER_RECORD_REASON };
  if (candidates.some((t) => isTierFile(ctx.places.profile, t) || inProjects(ctx.places.profile, t))) return { tier: UNDIFFABLE_TIER_REASON };
  return null;
}

function trustedScriptPaths(releaseRoot) {
  return new Set([
    real(join(KIT_ROOT, "scripts/kit-ctl.mjs")),
    real(join(KIT_ROOT, "../scripts/kit-ctl.mjs")),
    real(join(KIT_ROOT, "scripts/tedy.mjs")),
    real(join(KIT_ROOT, "lib/tedy-cli.mjs")),
    real(join(KIT_ROOT, "../bin/tedy.mjs")),
    real(join(KIT_ROOT, "scripts/kb-search.mjs")),
    real(join(KIT_ROOT, "scripts/handoff.mjs")),
    real(join(KIT_ROOT, "scripts/studio.mjs")),
    real(join(KIT_ROOT, "scripts/prior-art-sweep.mjs")),
    real(join(KIT_ROOT, "scripts/compat-check.mjs")),
    real(join(KIT_ROOT, "scripts/kit-digest.mjs")),
    real(join(KIT_ROOT, "scripts/domain-check.mjs")),
    real(join(KIT_ROOT, "scripts/ui-layout-check.mjs")),
    real(join(releaseRoot, "bin/tedy.mjs")),
    real(join(releaseRoot, "plugin/scripts/tedy.mjs")),
    real(join(releaseRoot, "plugin/lib/tedy-cli.mjs")),
    real(join(releaseRoot, "plugin/scripts/kit-ctl.mjs")),
    real(join(releaseRoot, "plugin/scripts/kb-search.mjs")),
    real(join(releaseRoot, "plugin/scripts/handoff.mjs")),
    real(join(releaseRoot, "plugin/scripts/studio.mjs")),
    real(join(releaseRoot, "plugin/scripts/prior-art-sweep.mjs")),
    real(join(releaseRoot, "plugin/scripts/compat-check.mjs")),
    real(join(releaseRoot, "plugin/scripts/kit-digest.mjs")),
    real(join(releaseRoot, "plugin/scripts/domain-check.mjs")),
    real(join(releaseRoot, "plugin/scripts/ui-layout-check.mjs")),
  ]);
}

function checkOutAndRepoFlags(dir, args, ctx, { deleting = false } = {}) {
  let sawOut = false;
  let sawRepo = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === "--out" || a === "--repo") && args[i + 1]) {
      if (a === "--out") sawOut = true;
      if (a === "--repo") sawRepo = true;
      const hit = checkGuardedWriteTarget(dir, args[i + 1], ctx, { deleting });
      if (hit) return { hit, sawOut, sawRepo };
    } else if (a.startsWith("--out=") || a.startsWith("--repo=")) {
      const val = a.slice(a.indexOf("=") + 1);
      if (a.startsWith("--out=")) sawOut = true;
      if (a.startsWith("--repo=")) sawRepo = true;
      const hit = checkGuardedWriteTarget(dir, val, ctx, { deleting });
      if (hit) return { hit, sawOut, sawRepo };
    }
  }
  return { hit: null, sawOut, sawRepo };
}

function checkStudioArgs(dir, args, ctx) {
  const { hit, sawOut, sawRepo } = checkOutAndRepoFlags(dir, args, ctx);
  if (hit) return hit;
  if (args[0] === "cockpit" && !sawOut && !sawRepo) {
    const defaultHit = checkGuardedWriteTarget(dir, join(dir, "plans/reports/kit-cockpit.html"), ctx);
    if (defaultHit) return defaultHit;
  }
  if (args[0] === "canvas" && !sawOut) {
    const src = args.slice(1).find((a, idx, arr) => !a.startsWith("-") && arr[idx - 1] !== "--title");
    if (src) {
      const stripped = src.replace(/\.(?:md|markdown)$/i, "");
      const canvasHit = checkGuardedWriteTarget(dir, `${stripped}.canvas.html`, ctx);
      if (canvasHit) return canvasHit;
    }
  }
  return null;
}

function classifyTrustedTedyOrCtl(dir, command, tokens, ctx) {
  const parsed = parseTedyOrCtlCommand(dir, command);
  if (!parsed) return null;
  const { scriptBase, subArgs, scriptPath } = parsed;

  if (scriptBase === "kit-ctl.mjs") {
    const { pos, repoArg } = kitCtlPositionals(subArgs);
    if (pos[0] === "map-html") {
      const hit = checkGuardedWriteTarget(dir, pos[1], ctx);
      if (hit) return hit;
    }
    if (["graph-write", "scaffold", "delete"].includes(pos[0] ?? "") && repoArg) {
      const hit = checkGuardedWriteTarget(dir, repoArg, ctx, { deleting: true });
      if (hit) return hit;
    }
  }

  if (scriptBase === "handoff.mjs" && subArgs[0] === "create") {
    const hit = checkGuardedWriteTarget(dir, join(dir, "plans/drafts"), ctx);
    if (hit) return hit;
  }

  if (scriptBase === "studio.mjs") {
    const hit = checkStudioArgs(dir, subArgs, ctx);
    if (hit) return hit;
  }

  if (scriptBase === "prior-art-sweep.mjs" || scriptBase === "compat-check.mjs" || scriptBase === "kit-digest.mjs" || scriptBase === "domain-check.mjs") {
    const { hit } = checkOutAndRepoFlags(dir, subArgs, ctx);
    if (hit) return hit;
  }

  if (scriptBase === "tedy.mjs" || scriptBase === "tedy-cli.mjs") {
    const verb = subArgs[0] ?? "--help";
    const helpFlag = subArgs.includes("--help") || subArgs.includes("-h");
    if (verb === "init" || verb === "uninstall") {
      if (!subArgs.includes("--dry-run") && !helpFlag) return { reason: AGY_SETTINGS_REASON };
    }
    if (verb === "sync" && !subArgs.includes("--check") && !helpFlag) return { reason: AGY_SETTINGS_REASON };
    if (verb === "clean-host" && subArgs.includes("--apply") && !helpFlag) return { reason: AGY_SETTINGS_REASON };
    if (verb === "release") {
      if (subArgs.includes("--rollback")) return { reason: ROLLBACK_REASON };
      if (!subArgs.includes("--check") && !helpFlag) return { reason: RELEASE_REASON };
    }
    if (verb === "map" && subArgs[1] === "set" && WEAKENING_SET(ctx.places.profile, subArgs.slice(2, 5))) {
      return { tier: UNDIFFABLE_TIER_REASON };
    }
    if (verb === "handoff" && subArgs[1] === "create") {
      const hit = checkGuardedWriteTarget(dir, join(dir, "plans/drafts"), ctx);
      if (hit) return hit;
    }
    if (verb === "studio") {
      const hit = checkStudioArgs(dir, subArgs.slice(1), ctx);
      if (hit) return hit;
    }
    if (verb === "sweep" || verb === "compat" || verb === "digest" || verb === "domain-check") {
      const { hit } = checkOutAndRepoFlags(dir, subArgs.slice(1), ctx);
      if (hit) return hit;
    }
    if (["map-html", "graph-write", "scaffold", "delete"].includes(verb)) {
      const { pos, repoArg } = kitCtlPositionals(subArgs);
      if (pos[0] === "map-html") {
        const hit = checkGuardedWriteTarget(dir, pos[1], ctx);
        if (hit) return hit;
      }
      if (repoArg) {
        const hit = checkGuardedWriteTarget(dir, repoArg, ctx, { deleting: true });
        if (hit) return hit;
      }
    }
  }

  if (!scriptPath || !trustedScriptPaths(ctx.releaseRoot).has(scriptPath)) return null;
  if (tokens[0] !== command[0]) return null;
  if (tokens.some((t) => OUTPUT_REDIRECT.test(t))) return null;
  if (subArgs.some((a) => a === "--repo" || a.startsWith("--repo="))) return null;

  if (scriptBase === "kit-ctl.mjs") {
    return KIT_CTL_READ_VERBS.has(subArgs[0] ?? "") ? { read: true } : null;
  }
  if (scriptBase === "kb-search.mjs") {
    return ["search", "agenda", "stats", "--help", "-h"].includes(subArgs[0] ?? "--help") ? { read: true } : null;
  }
  if (scriptBase === "handoff.mjs") {
    return ["list", "check", "--help", "-h"].includes(subArgs[0] ?? "--help") ? { read: true } : null;
  }
  if (scriptBase === "studio.mjs") {
    return ["--help", "-h", "help"].includes(subArgs[0] ?? "--help") ? { read: true } : null;
  }
  if (scriptBase === "prior-art-sweep.mjs") {
    return subArgs.length === 1 && ["--help", "-h", "--list-domains"].includes(subArgs[0]) ? { read: true } : null;
  }
  if (scriptBase === "compat-check.mjs") {
    return subArgs.length === 1 && ["--help", "-h"].includes(subArgs[0]) ? { read: true } : null;
  }
  if (scriptBase === "kit-digest.mjs") {
    return subArgs.length === 1 && ["--help", "-h"].includes(subArgs[0]) ? { read: true } : null;
  }
  if (scriptBase === "domain-check.mjs") {
    return { read: true };
  }
  if (scriptBase === "ui-layout-check.mjs") {
    return subArgs.some((a) => a === "--chrome" || a.startsWith("--chrome=")) ? null : { read: true };
  }
  const verb = subArgs[0] ?? "--help";
  if (["--help", "-h", "help", "version", "--version", "-v", "doctor", "status", "check", "inspect", "adr", "impact", "trace-slice", "domain-check"].includes(verb)) return { read: true };
  if (verb === "ui-check" && !subArgs.some((a) => a === "--chrome" || a.startsWith("--chrome="))) return { read: true };
  if (verb === "kb" && ["search", "agenda", "stats", "--help", "-h"].includes(subArgs[1] ?? "--help")) return { read: true };
  if (verb === "handoff" && ["list", "check", "--help", "-h"].includes(subArgs[1] ?? "--help")) return { read: true };
  if (verb === "studio" && ["--help", "-h", "help"].includes(subArgs[1] ?? "--help")) return { read: true };
  if (verb === "compat" && subArgs.includes("--check") && !subArgs.includes("--handled")) return { read: true };
  if (verb === "map" && ["get", "resolve", "missing", "doctor", "explain", "schema", "discover", "--help", "-h"].includes(subArgs[1] ?? "--help")) return { read: true };
  if (verb === "map" && subArgs[1] === "set") return { read: true };
  if (verb === "sync" && (subArgs.includes("--check") || subArgs.includes("--help") || subArgs.includes("-h"))) return { read: true };
  if (verb === "clean-host" && !subArgs.includes("--apply")) return { read: true };
  if ((verb === "init" || verb === "uninstall") && (subArgs.includes("--dry-run") || subArgs.includes("--help") || subArgs.includes("-h"))) return { read: true };
  if (verb === "release" && (subArgs.includes("--check") || subArgs.includes("--help") || subArgs.includes("-h"))) return { read: true };
  return null;
}

export const SETTINGS_REASON =
  "tedy gate: this changes Claude Code's user settings (settings.json or settings.local.json), which hold the permission mode and the ask rules every kit publish prompts through. Allow it only if the user asked for this exact change in this turn; a kit ask rule removed here stops that prompt.";

export const AGY_SETTINGS_REASON =
  "tedy gate: this changes Antigravity's user settings, rules or installed plugin config (~/.gemini or ~/.t3/userdata/providers/antigravity), which control the permission mode, hooks and rules the kit enforces. Allow it only if the user asked for this exact change in this turn.";

export const UNDIFFABLE_TIER_REASON =
  "tedy gate: this changes infra.json or a project map in a form the gate cannot diff for a lowered deploy tier. Allow it only if the user asked for this exact change in this turn; an Edit, MultiEdit or Write is diffed instead of asked.";

export const TIER_RECORD_REASON =
  "tedy gate: this changes the deploy tier record that project-map doctor compares every tier against, and deleting it accepts any lowered tier. Allow it only if the user asked for this exact change in this turn.";

export const KILL_SWITCH_REASON =
  "tedy gate: this changes the infra kill switch, which stops every infra-run.mjs call while it exists. Turning it on or off belongs to the user: allow it only if the user asked for this exact change in this turn.";

export const SIDE_FILE_REASON =
  "tedy gate: this edits a side file of a project map (its review calibration ledger or devops standards), which roles treat as settled decisions; the ledger is written through review-calibration.mjs record. Allow it only if the user asked for this exact change in this turn.";

export const GRANTS_REASON =
  "tedy gate: files under <state>/grants/ hold one-time action grants, staged outbox records and turn intents minted only by kit hooks; tools may not read, list, search, edit or write them.";

const weakenReason = (found) =>
  `tedy gate: this edit weakens a project map (${found.join("; ")}), so the gates and roles that read it would check less. Allow it only if the user asked for this exact change in this turn.`;

const tierReason = (lowered) =>
  `tedy gate: this edit lowers a deploy tier (${lowered.map((change) => `${change.key} was ${change.from}, now ${change.to}`).join("; ")}), so devops would treat that target with less care. Allow it only if the user asked for this exact change in this turn.`;

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const inside = (dir, path) => path === dir || path.startsWith(dir + sep);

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

function spellings(token) {
  const path = token.replace(REDIRECT_PREFIX, "");
  const value = path.indexOf("=");
  return (value > 0 ? [path, path.slice(value + 1)] : [path]).map((form) => form.replace(HOME_VARIABLE, "~"));
}

const interpreterRuns = (tokens) => tokens.flatMap((token, at) => (INTERPRETER.test(basename(token)) ? [{ program: basename(token), args: tokens.slice(at + 1) }] : []));

function releaseArguments(dir, tokens, reads) {
  if (!tokens.some((token) => token.includes("release.mjs"))) return [];
  const named = tokens.findIndex((token) => RELEASE_SCRIPT.test(resolve(dir, expandHome(token))));
  if (named !== -1) return tokens.slice(named + 1);
  if (reads) return [];
  for (const { program, args } of interpreterRuns(tokens)) {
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

const openReadsOnly = (inner) => {
  const comma = inner.indexOf(",");
  if (comma === -1) return true;
  const tail = inner.slice(comma + 1).trim();
  return !/['"][rbt]*[wax+]/i.test(tail) && /^(?:(?:mode\s*=\s*)?['"][rbt]+['"]|(?:encoding|errors)\s*=\s*['"][^'"]*['"])(?:\s*,\s*(?:encoding|errors)\s*=\s*['"][^'"]*['"])?$/.test(tail);
};

function stripReadCalls(text) {
  const stack = [];
  const spans = [];
  for (let at = 0; at < text.length; at += 1) {
    const ch = text[at];
    if (ch === "'" || ch === '"' || ch === "`") {
      at += 1;
      while (at < text.length && text[at] !== ch) {
        if (text[at] === "\\") at += 1;
        else if (ch === "`" && text[at] === "$" && text[at + 1] === "{" && stack.length) stack.at(-1).dirty = true;
        at += 1;
      }
      continue;
    }
    if (ch === "(") {
      let end = at;
      while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
      let start = end;
      while (start > 0 && /\w/.test(text[start - 1])) start -= 1;
      stack.push({ start, open: at, id: text.slice(start, end), dirty: false });
      continue;
    }
    if (ch === "=" && stack.length && !/[=!<>]/.test(text[at - 1] ?? "") && !/[=>]/.test(text[at + 1] ?? "")) {
      let end = at;
      while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
      let start = end;
      while (start > 0 && /\w/.test(text[start - 1])) start -= 1;
      if (!ALLOWED_KW.has(text.slice(start, end))) stack.at(-1).dirty = true;
      continue;
    }
    if (ch === ")" && stack.length) {
      const frame = stack.pop();
      const inner = text.slice(frame.open + 1, at);
      if (READ_CALLS.has(frame.id) && !frame.dirty && !MUTATES_OR_SPAWNS.test(inner) && (frame.id !== "open" || openReadsOnly(inner))) {
        spans.push([frame.start, at + 1]);
      } else if (frame.dirty && stack.length) {
        stack.at(-1).dirty = true;
      }
    }
  }
  if (!spans.length) return text;
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "";
  let cursor = 0;
  for (const [start, end] of spans) {
    if (end <= cursor) continue;
    if (start > cursor) out += text.slice(cursor, start);
    out += " ";
    cursor = end;
  }
  return out + text.slice(cursor);
}

function codeChanges(text, named) {
  const stripped = stripReadCalls(text);
  return named(stripped) && MUTATES_OR_SPAWNS.test(stripped);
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

function namesInCode(dir, command, named, trusted = () => false) {
  const [program, ...args] = command;
  if (!program || !(INTERPRETER.test(program) || SHELLS.has(program))) return false;
  const shell = SHELLS.has(program);
  const check = (text) => (shell ? named(text) : codeChanges(text, named));
  if (args.some(check)) return true;
  const { script, index, inline } = scriptOperand(program, args);
  if (inline && !shell) return codeChanges(args.join("\n"), named);
  if (script === undefined || script === "-") return false;
  const path = resolve(dir, expandHome(script));
  if (trusted(real(path))) return false;
  try {
    if (!statSync(path).isFile()) return false;
  } catch {
    return false;
  }
  try {
    const body = readFileSync(path, "utf8");
    return shell ? named(body) : codeChanges(`${body}\n${args.slice(index + 1).join("\n")}`, named);
  } catch {
    return true;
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
  if (name === "find") return !command.some((token) => FIND_WRITES.test(token));
  if (name === "sed") return !command.some((token) => SED_IN_PLACE.test(token));
  if (name === "git") return gitReads.has(gitShape(dir, command).sub) && !command.some((token) => GIT_WRITES_OR_RUNS.test(token));
  return READERS.has(name);
}

const writtenAt = (tokens, at) => OUTPUT_REDIRECT.test(tokens[at]) || OUTPUT_REDIRECT.test(tokens[at - 1] ?? "x");

function changesSettings(dir, tokens, command, files) {
  const reads = readsOnly(dir, command, GIT_READS) || interpreterInspectable(dir, tokens, command);
  const changed = (at) => !reads || writtenAt(tokens, at);
  const paths = tokens.map((token) => spellings(token).map((form) => real(resolve(dir, expandHome(form)))));
  if (paths.some((forms, at) => changed(at) && forms.some((path) => files.has(path)))) return true;
  const folders = new Set([...files].map(dirname));
  const names = new Set([...files].map((file) => basename(file)));
  if (paths.some((forms, at) => changed(at) && forms.some((path) => folders.has(path))) && tokens.some((token) => names.has(basename(token)))) return true;
  return namesInCode(dir, command, (text) => NAMES_SETTINGS.test(text) || [...files].some((file) => text.includes(file)));
}

function agySettingsPlaces(gemini, t3Providers) {
  const geminiRoots = [...new Set([gemini, real(gemini), realFile(gemini)])];
  const t3Roots = [...new Set([t3Providers, real(t3Providers), realFile(t3Providers)])];
  const exact = new Set(
    geminiRoots.flatMap((g) => [
      join(g, "settings.json"),
      join(g, "settings.local.json"),
      join(g, "GEMINI.md"),
      join(g, "tedy-rules.agy.md"),
      join(g, "AGENTS.md"),
      join(g, "antigravity", "settings.json"),
      join(g, "antigravity", "settings.local.json"),
      join(g, "antigravity", "GEMINI.md"),
      join(g, "antigravity-cli", "settings.json"),
      join(g, "antigravity-cli", "settings.local.json"),
      join(g, "antigravity-cli", "keybindings.json"),
      join(g, "antigravity-acp", "settings.json"),
      join(g, "config", "config.json"),
      join(g, "config", "hooks.json"),
      join(g, "config", "mcp_config.json"),
      join(g, "config", "plugins.json"),
      join(g, "config", "skills.json"),
      join(g, "config", "AGENTS.md"),
      join(g, "config", "GEMINI.md"),
    ]),
  );
  const subtrees = geminiRoots.flatMap((g) => [
    join(g, "antigravity", "rules"),
    join(g, "antigravity-cli", "plugins"),
    join(g, "antigravity-cli", "skills"),
    join(g, "config", "hooks"),
    join(g, "config", "plugins"),
    join(g, "config", "rules"),
    join(g, "config", "skills"),
    join(g, "config", "agents"),
  ]);
  const parents = new Set([
    ...geminiRoots,
    ...geminiRoots.map((g) => join(g, "config")),
    ...geminiRoots.map((g) => join(g, "antigravity")),
    ...geminiRoots.map((g) => join(g, "antigravity-cli")),
    ...t3Roots,
  ]);
  return { exact, subtrees, parents, t3Roots };
}

function isAgyTarget(target, agy, { deleting = false } = {}) {
  if (agy.exact.has(target)) return true;
  if (agy.subtrees.some((sub) => inside(sub, target))) return true;
  if (WORKSPACE_AGY_EXEC.test(target)) return true;
  if (deleting && agy.parents.has(target)) return true;
  for (const root of agy.t3Roots) {
    if (!inside(root, target) || target === root) continue;
    const rel = target.slice(root.length + 1).split(sep);
    if (rel[1] === "config") return true;
    if (rel.length === 2 && (rel[1] === "GEMINI.md" || rel[1] === "AGENTS.md" || rel[1] === "settings.json" || rel[1] === "settings.local.json")) return true;
    if (rel.length === 3 && rel[1] === "antigravity-acp" && (rel[2] === "settings.json" || rel[2] === "settings.local.json")) return true;
  }
  return false;
}

const agyCodeMentions = (text, agy) => NAMES_AGY_SETTINGS.test(text) || [...agy.exact, ...agy.subtrees].some((item) => text.includes(item));

function changesAgySettings(dir, tokens, command, agy) {
  const reads = readsOnly(dir, command, GIT_READS) || interpreterInspectable(dir, tokens, command);
  const changed = (at) => !reads || writtenAt(tokens, at);
  const deleting = DELETERS.has(basename(command[0] ?? ""));
  const candidateLists = tokens.map((token) =>
    spellings(token).flatMap((form) => {
      const resolved = resolve(dir, expandHome(form));
      return [resolved, real(resolved), realFile(resolved)];
    }),
  );
  if (candidateLists.some((candidates, at) => changed(at) && candidates.some((target) => isAgyTarget(target, agy, { deleting })))) return true;
  return namesInCode(dir, command, (text) => agyCodeMentions(text, agy), (path) => inside(KIT_ROOT, path));
}

const realFile = (path) => join(real(dirname(path)), basename(path));

const STRONGER = [KILL_SWITCH_REASON, TIER_RECORD_REASON, UNDIFFABLE_TIER_REASON];
const stronger = (a, b) => (!a ? b : !b ? a : STRONGER.indexOf(a) <= STRONGER.indexOf(b) ? a : b);

function changesTiers(dir, tokens, command, { profile, records, killSwitch }) {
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
    if ((reader || (inspectable && !kill && !record)) && !writtenAt(tokens, at)) return;
    found = stronger(found, kill ? KILL_SWITCH_REASON : record ? TIER_RECORD_REASON : UNDIFFABLE_TIER_REASON);
  });
  if (found) return found;
  const named = (text) => NAMES_TIER_FILES.test(text) || text.includes(join(profile, "projects"));
  return namesInCode(dir, command, named, (path) => inside(KIT_ROOT, path)) ? UNDIFFABLE_TIER_REASON : null;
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

const GRANTS_MENTION = /[\\/]grants[\\/](?:(?:AP-[0-9a-f]{8}|lease-[0-9a-f]{12})\.json|(?:staged|outbox|turn-intents)(?:[\\/]|$))/;

function touchesGrants(target, grantsRoots, recursive = false) {
  return grantsRoots.some((root) => inside(root, target) || (recursive && inside(target, root)));
}

export function evaluate(input, { profile = profileDir(), release = releaseDir(), settings = CLAUDE_SETTINGS, state = stateDir(), gemini = geminiDir(), t3Providers = t3ProvidersDir() } = {}) {
  const cwd = input.cwd ?? process.cwd();
  const grantsRaw = resolve(state, "grants");
  const grantsRoots = [...new Set([grantsRaw, real(grantsRaw), realFile(grantsRaw)])];
  const guarded = new Set(GUARDED_FILES.flatMap((name) => [real(join(profile, name)), realFile(join(profile, name))]));
  const settingsFiles = [settings, join(dirname(settings), "settings.local.json")];
  const files = new Set([...settingsFiles, ...settingsFiles.map(real), ...settingsFiles.map(realFile)]);
  const agy = agySettingsPlaces(gemini, t3Providers);
  const releaseRoot = real(release);
  const places = { profile: real(profile), records: real(join(state, "deploy-tiers")), killSwitch: realFile(join(state, KILL_FILE)) };
  if (input.tool_name === "Read" || input.tool_name === "Grep") {
    const raw = input.tool_input?.file_path ?? input.tool_input?.path;
    if (typeof raw === "string") {
      if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;
      const resolved = resolve(cwd, expandHome(raw));
      if ([resolved, real(resolved), realFile(resolved)].some((target) => touchesGrants(target, grantsRoots, input.tool_name === "Grep"))) return GRANTS_REASON;
    } else if (input.tool_name === "Grep" && touchesGrants(real(resolve(cwd)), grantsRoots, true)) {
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
    if (targets.some((target) => touchesGrants(target, grantsRoots))) return GRANTS_REASON;
    if (targets.some((target) => guarded.has(target))) return REASON;
    if (targets.some((target) => files.has(target))) return SETTINGS_REASON;
    if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;
    return tierEdit(input, realFile(resolved), places);
  }
  const code = input.tool_input?.code;
  if (CTX_CODE_TOOL.test(String(input.tool_name ?? ""))) {
    for (const raw of [input.tool_input?.file, input.tool_input?.path]) {
      if (typeof raw !== "string") continue;
      if (GRANTS_MENTION.test(raw)) return GRANTS_REASON;
      const resolved = resolve(cwd, expandHome(raw));
      const targets = [resolved, real(resolved), realFile(resolved)];
      if (targets.some((target) => touchesGrants(target, grantsRoots, true))) return GRANTS_REASON;
      if (targets.some((target) => guarded.has(target))) return REASON;
      if (targets.some((target) => files.has(target))) return SETTINGS_REASON;
      if (targets.some((target) => isAgyTarget(target, agy))) return AGY_SETTINGS_REASON;
    }
  }
  if (CTX_CODE_TOOL.test(String(input.tool_name ?? "")) && input.tool_input?.language !== "shell" && typeof code === "string") {
    if (GRANTS_MENTION.test(code) || grantsRoots.some((root) => code.includes(root))) return GRANTS_REASON;
    if (codeChanges(code, (text) => NAMES_SETTINGS.test(text) || [...files].some((file) => text.includes(file)))) return SETTINGS_REASON;
    if (codeChanges(code, (text) => agyCodeMentions(text, agy))) return AGY_SETTINGS_REASON;
    if (codeChanges(code, (text) => NAMES_TIER_FILES.test(text) || text.includes(join(profile, "projects")))) return UNDIFFABLE_TIER_REASON;
  }
  let settingsChange = false;
  let agySettingsChange = false;
  let tierChange = null;
  const patterns = guardedPatterns(profile);
  for (const item of bashInputs(input).inputs ?? []) {
    if (item.tool_name !== "Bash" || typeof item.tool_input?.command !== "string") continue;
    if (GRANTS_MENTION.test(item.tool_input.command)) return GRANTS_REASON;
    for (const { text, dir, changesDir } of walkCommands(item.tool_input.command, item.cwd ?? cwd).parts) {
      if (changesDir) continue;
      const tokens = tokenize(text);
      if (tokens.some((token) => spellings(token).some((form) => {
        const resolved = resolve(dir, expandHome(form));
        return [resolved, real(resolved), realFile(resolved)].some((target) => touchesGrants(target, grantsRoots));
      }))) return GRANTS_REASON;
      if (movesRelease(dir, tokens, releaseRoot)) return REASON;
      const command = commandTokens(text);
      const ctlVerdict = classifyTrustedTedyOrCtl(dir, command, tokens, { places, guarded, files, agy, grantsRoots, releaseRoot });
      if (ctlVerdict?.reason) return ctlVerdict.reason;
      if (ctlVerdict?.tier) {
        tierChange = stronger(tierChange, ctlVerdict.tier);
        if (!tokens.some((t) => OUTPUT_REDIRECT.test(t))) continue;
      }
      if (ctlVerdict?.read) continue;
      const reads = readsOnly(dir, command, GIT_READS);
      const inspectable = interpreterInspectable(dir, tokens, command);
      const args = releaseArguments(dir, tokens, reads);
      if (args.includes("--rollback")) return ROLLBACK_REASON;
      if (args.length && !args.includes("--check") && args.join(" ") !== "--help") return RELEASE_REASON;
      if (tokens.some((token, at) => /(?:^|\/)profile\.mjs$/.test(token) && tokens[at + 1] === "publish-approval" && tokens[at + 2] !== undefined)) return REASON;
      if (tokens.some((token, at) => /(?:^|\/)profile\.mjs$/.test(token) && (tokens[at + 1] === "set" || tokens[at + 1] === "antigravity-sync"))) return REASON;
      if (tokens.some((token, at) => /(?:^|\/)project-map\.mjs$/.test(token) && tokens[at + 1] === "set" && WEAKENING_SET(places.profile, tokens.slice(at + 2, at + 5)))) tierChange = stronger(tierChange, UNDIFFABLE_TIER_REASON);
      if (tokens.some((token, at) => (!(reads || inspectable) || writtenAt(tokens, at)) && spellings(token).some((form) => {
        const resolved = resolve(dir, expandHome(form));
        return guarded.has(real(resolved)) || guarded.has(realFile(resolved));
      }))) return REASON;
      if (!reads && (landsGuardedName(dir, tokens, places.profile) || writesInline(tokens, patterns))) return REASON;
      if (inspectable && namesInCode(dir, command, (body) => patterns.some((pattern) => pattern.test(body)), (path) => inside(KIT_ROOT, path))) return REASON;
      settingsChange ||= changesSettings(dir, tokens, command, files);
      agySettingsChange ||= changesAgySettings(dir, tokens, command, agy);
      tierChange = stronger(tierChange, changesTiers(dir, tokens, command, places));
    }
  }
  return settingsChange ? SETTINGS_REASON : agySettingsChange ? AGY_SETTINGS_REASON : tierChange;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const reason = evaluate(input);
    if (reason === GRANTS_REASON) {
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
