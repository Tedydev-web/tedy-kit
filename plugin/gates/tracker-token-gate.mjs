import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { boundedGlobMatch } from "../lib/bounded-glob.mjs";
import { callFields } from "../lib/gate-log-call.mjs";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { expandHome, walkSegments } from "../lib/shell-segments.mjs";
import { trackersWithToken } from "../lib/tracker.mjs";

const GUARDED = trackersWithToken();
const FIRST = GUARDED[0];
const PATH_FIELDS = ["file_path", "path", "notebook_path", "file"];
const FOLDER_FIELDS = new Set(["path", "file"]);
const GLOB = /[*?[]/;
const RECURSIVE_READERS = new Set(["rg", "grep", "egrep", "fgrep", "ag", "ack", "tar", "zip"]);
const LISTERS = new Set(["find", "fd", "fdfind"]);
const EXEC_FLAG = /^(-exec|-execdir|-ok|-okdir|-x|--exec|-X|--exec-batch)$/;
const PIPED_TO_RUNNER = /\|\s*(xargs|parallel|while|for|sh|bash|zsh|env)\b/;
const WRITE_VERB = /\b(POST|PATCH|PUT|DELETE)\b|(^|\s)(-X|--request)\b|method\s*[:=]|requests\.(post|patch|put|delete)\b|\.(post|patch|put|delete)\s*\(/i;

export const REASON = FIRST?.token.reason ?? "tedy gate: the tracker token stays inside the kit's tracker scripts.";

export function strings(value) {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

export function trackerHost(read, adapter = FIRST) {
  if (!adapter) return null;
  try {
    return adapter.token.host(read ?? (() => readFileSync(adapter.token.file, "utf8")));
  } catch {
    return null;
  }
}

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function bashPaths(command, cwd) {
  const paths = new Set();
  const searched = new Set();
  const piped = PIPED_TO_RUNNER.test(command);
  for (const { dir, tokens } of walkSegments(command, cwd)) {
    const name = basename(tokens[0] ?? "");
    const reader = RECURSIVE_READERS.has(name) || (LISTERS.has(name) && (piped || tokens.some((token) => EXEC_FLAG.test(token))));
    for (const token of tokens) {
      paths.add(resolve(dir, expandHome(token)));
      if (reader && !token.startsWith("-")) searched.add(resolve(dir, expandHome(token)));
      if (token.includes("=")) paths.add(resolve(dir, expandHome(token.slice(token.indexOf("=") + 1))));
    }
  }
  return { paths, searched };
}

const contains = (dir, path) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

function sameFile(path, config) {
  try {
    const [a, b] = [statSync(path), statSync(config)];
    return a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
}

function namesConfig(path, config) {
  const pattern = path.replace(/\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/g, "*");
  if (!GLOB.test(pattern)) return real(path) === config || sameFile(path, config);
  try {
    return boundedGlobMatch(config, pattern);
  } catch {
    return false;
  }
}

export function evaluate(toolInput, host, { configFile = FIRST?.token.file, patterns = FIRST?.token.patterns ?? [], reason = REASON, cwd = process.cwd(), trace = {} } = {}) {
  const REASON = reason;
  const refuse = (check) => {
    trace.check = check;
    return REASON;
  };
  const texts = strings(toolInput);
  if (texts.some((text) => patterns.some((pattern) => pattern.test(text)))) return refuse("the call names the token file");
  if (host && texts.some((text) => text.includes(host) && WRITE_VERB.test(text))) return refuse("the call writes to the tracker host");
  if (!configFile) return null;
  if (!existsSync(configFile)) return null;
  const config = real(configFile);
  const configDir = dirname(config);
  const shellCommands = [
    ...(typeof toolInput?.command === "string" ? [toolInput.command] : []),
    ...(toolInput?.language === "shell" && typeof toolInput?.code === "string" ? [toolInput.code] : []),
    ...(Array.isArray(toolInput?.commands) ? toolInput.commands.map((item) => (typeof item === "string" ? item : item?.command)).filter((item) => typeof item === "string") : []),
  ];
  const shellCwd = typeof toolInput?.cwd === "string" && toolInput.path === undefined ? toolInput.cwd : process.env.CLAUDE_PROJECT_DIR ?? cwd;
  for (const command of shellCommands) {
    const { paths, searched } = bashPaths(command, command === toolInput?.command ? cwd : shellCwd);
    if ([...paths].some((path) => namesConfig(path, config))) return refuse("a word in the command resolves to the token file");
    if ([...searched].some((path) => contains(real(path), configDir))) return refuse("the command searches a folder that holds the token file");
  }
  for (const field of PATH_FIELDS) {
    if (typeof toolInput?.[field] !== "string") continue;
    const path = resolve(cwd, expandHome(toolInput[field]));
    if (namesConfig(path, config)) return refuse("the path resolves to the token file");
    const target = real(path);
    if (FOLDER_FIELDS.has(field) && contains(target, configDir)) return refuse("the search path holds the token file");
  }
  return null;
}

export function evaluateAll(toolInput, cwd, trace = {}) {
  for (const adapter of GUARDED) {
    const reason = evaluate(toolInput, trackerHost(undefined, adapter), { configFile: adapter.token.file, patterns: adapter.token.patterns, reason: adapter.token.reason, cwd, trace });
    if (reason) return reason;
  }
  return null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const trace = {};
    const reason = evaluateAll(input.tool_input, input.cwd ?? process.cwd(), trace);
    if (reason) {
      logGate({ hook: "tracker-token-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, ...callFields(input), reason: trace.check });
      deny(reason);
    }
  } catch (error) {
    logGate({ hook: "tracker-token-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy gate: could not check this call for the tracker token (${error.message}). ${REASON}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
