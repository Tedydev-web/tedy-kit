import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { ask, logGate, readHookInput } from "../lib/hook-io.mjs";
import { profileDir } from "../lib/profile.mjs";
import { CLAUDE_SETTINGS } from "../lib/publish-approval-settings.mjs";
import { INTERPRETER, SHELLS, scriptOperand } from "../lib/shell-program-arguments.mjs";
import { bashInputs, commandTokens } from "./git-gate.mjs";
import { expandHome, tokenize, walkParts } from "../lib/shell-segments.mjs";

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const GUARDED_FILES = ["config.json", "rules.md"];
const HEAD_MOVES = new Set(["checkout", "switch", "reset", "pull", "merge", "rebase"]);
const CTX_CODE_TOOL = /^mcp__.*__ctx_(execute|execute_file)$/;
const NAMES_SETTINGS = /\.claude\b[\s\S]{0,40}?settings(?:\.local)?\.json/;
const REDIRECT_PREFIX = /^\d*(?:&>>?|>>?\|?|<)/;
const HOME_VARIABLE = /^\$(?:\{HOME\}|HOME(?![A-Za-z0-9_]))/;

export const releaseDir = (env = process.env) => env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release");

export const REASON =
  "tedy gate: this changes the profile config or rules, or moves the release worktree the live plugin runs from. Allow it only if the user asked for this exact change in this turn.";

export const SETTINGS_REASON =
  "tedy gate: this changes Claude Code's user settings (settings.json or settings.local.json), which hold the permission mode and the ask rules every kit publish prompts through. Allow it only if the user asked for this exact change in this turn; a kit ask rule removed here stops that prompt.";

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

function namesSettingsInCode(dir, command, files) {
  const named = (text) => NAMES_SETTINGS.test(text) || [...files].some((file) => text.includes(file));
  const [program, ...args] = command;
  if (!program || !(INTERPRETER.test(program) || SHELLS.has(program))) return false;
  if (args.some(named)) return true;
  const { script } = scriptOperand(program, args);
  if (script === undefined || script === "-") return false;
  const path = resolve(dir, expandHome(script));
  try {
    if (!statSync(path).isFile()) return false;
  } catch {
    return false;
  }
  try {
    return named(readFileSync(path, "utf8"));
  } catch {
    return true;
  }
}

function changesSettings(dir, tokens, command, files) {
  const paths = tokens.flatMap((token) => spellings(token).map((form) => real(resolve(dir, expandHome(form)))));
  if (paths.some((path) => files.has(path))) return true;
  const folders = new Set([...files].map(dirname));
  const names = new Set([...files].map((file) => basename(file)));
  if (paths.some((path) => folders.has(path)) && tokens.some((token) => names.has(basename(token)))) return true;
  return namesSettingsInCode(dir, command, files);
}

export function evaluate(input, { profile = profileDir(), release = releaseDir(), settings = CLAUDE_SETTINGS } = {}) {
  const cwd = input.cwd ?? process.cwd();
  const guarded = new Set(GUARDED_FILES.map((name) => real(join(profile, name))));
  const settingsFiles = [settings, join(dirname(settings), "settings.local.json")];
  const files = new Set([...settingsFiles, ...settingsFiles.map(real)]);
  const releaseRoot = real(release);
  if (EDIT_TOOLS.has(input.tool_name)) {
    const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
    if (typeof path !== "string") return null;
    const target = real(resolve(cwd, expandHome(path)));
    if (guarded.has(target)) return REASON;
    return files.has(target) ? SETTINGS_REASON : null;
  }
  const code = input.tool_input?.code;
  if (CTX_CODE_TOOL.test(String(input.tool_name ?? "")) && input.tool_input?.language !== "shell" && typeof code === "string") {
    if (NAMES_SETTINGS.test(code) || [...files].some((file) => code.includes(file))) return SETTINGS_REASON;
  }
  let settingsChange = false;
  for (const item of bashInputs(input).inputs ?? []) {
    if (item.tool_name !== "Bash" || typeof item.tool_input?.command !== "string") continue;
    for (const { text, dir, changesDir } of walkParts(item.tool_input.command, item.cwd ?? cwd)) {
      if (changesDir) continue;
      const tokens = tokenize(text);
      if (movesRelease(dir, tokens, releaseRoot)) return REASON;
      if (tokens.some((token, at) => /(?:^|\/)profile\.mjs$/.test(token) && tokens[at + 1] === "publish-approval" && tokens[at + 2] !== undefined)) return REASON;
      if (tokens.some((token) => guarded.has(real(resolve(dir, expandHome(token)))))) return REASON;
      settingsChange ||= changesSettings(dir, tokens, commandTokens(text), files);
    }
  }
  return settingsChange ? SETTINGS_REASON : null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const reason = evaluate(input);
    if (reason) {
      logGate({ hook: "profile-guard-gate", decision: "ask", tool: input.tool_name, cwd: input.cwd });
      ask(reason);
    }
  } catch (error) {
    logGate({ hook: "profile-guard-gate", decision: "ask-on-error", error: error.message });
    ask(REASON);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
