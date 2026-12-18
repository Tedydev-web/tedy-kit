import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { boundedGlobMatch } from "../lib/bounded-glob.mjs";
import { collectInodes, real, realDeep, sharesInode } from "../lib/cli-registry.mjs";
import { callFields } from "../lib/gate-log-call.mjs";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { RUNNER_SECRET_DIR } from "../lib/infra-classify-aws.mjs";
import { expandHome, walkSegments } from "../lib/shell-segments.mjs";
import { stateDir } from "../lib/state-dir.mjs";

export const REASON = "tedy infra secrets gate: the files under <state>/infra-secrets/ hold secret values the user typed in their own editor, or the runner wrote for one run; only infra-run.mjs reads them. Pass the input file to the runner as `--input <file>` and nothing else: never read, copy, list the content of or search that folder.";
const NAMED = /infra-secrets[\\/]+[^\s'"`]/;
const CTX = /^mcp__.*__ctx_/;
const PATH_FIELDS = ["file_path", "path", "notebook_path", "file"];
const RECURSIVE_READERS = new Set(["rg", "grep", "egrep", "fgrep", "ag", "ack", "tar", "zip", "cp", "rsync", "scp", "duplicity", "restic", "borg"]);
const LISTERS = new Set(["find", "fd", "fdfind"]);
const EXEC_FLAG = /^(?:-exec|-execdir|-ok|-okdir|-x|--exec|-X|--exec-batch)$/;
const PIPED_TO_RUNNER = /\|\s*(?:xargs|parallel|while|for|sh|bash|zsh|env)\b/;
const RUNNER = fileURLToPath(new URL("../scripts/infra-run.mjs", import.meta.url));
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const VARIABLE = /\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/g;
const GLOB = /[*?[]/;

export const secretDirOf = (env = process.env) => join(resolve(stateDir(env)), RUNNER_SECRET_DIR);

const contains = (dir, path) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

function entries(dir) {
  if (!existsSync(dir)) return [dir];
  const children = readdirSync(dir).map((name) => join(dir, name));
  return [dir, ...children, ...children.flatMap((child) => {
    try {
      return readdirSync(child).map((name) => join(child, name));
    } catch {
      return [];
    }
  })];
}

function ancestors(dir) {
  const found = [];
  for (let at = dir; dirname(at) !== at; at = dirname(at)) found.push(dirname(at));
  return found;
}

function globMatches(candidate, pattern) {
  try {
    return boundedGlobMatch(candidate, pattern);
  } catch {
    return true;
  }
}

function reaches(path, dir, recursive, secretInodes) {
  if (sharesInode(path, secretInodes)) return true;
  const pattern = path.replace(VARIABLE, "**");
  if (GLOB.test(path.replace(VARIABLE, ""))) return [...entries(dir), ...(recursive ? ancestors(dir) : [])].some((candidate) => globMatches(candidate, pattern));
  const targets = [real(path), realDeep(path)];
  return [dir, real(dir), realDeep(dir)].some((root) => targets.some((target) => contains(root, target) || (recursive && existsSync(dir) && contains(target, root))));
}

function runnerInputs(tokens, at) {
  const start = tokens.findIndex((token) => !ENV_ASSIGNMENT.test(token));
  if (start < 0 || basename(tokens[start]) !== "node" || !tokens[start + 1] || real(resolve(at, expandHome(tokens[start + 1]))) !== real(RUNNER)) return new Set();
  const end = tokens.includes("--") ? tokens.indexOf("--") : tokens.length;
  const exempt = new Set();
  for (let index = start + 2; index < end; index += 1) {
    if (tokens[index] === "--input") exempt.add(index + 1);
    if (tokens[index].startsWith("--input=")) exempt.add(index);
  }
  return exempt;
}

const pathsIn = (token) => [token, ...(token.includes("=") ? [token.slice(token.indexOf("=") + 1)] : []), ...(/^fileb?:\/\//.test(token) ? [token.replace(/^fileb?:\/\//, "")] : [])].filter(Boolean);

function commandReaches(command, cwd, dir, secretInodes) {
  const piped = PIPED_TO_RUNNER.test(command);
  for (const { dir: at, tokens } of walkSegments(command, cwd)) {
    const exempt = runnerInputs(tokens, at);
    const program = basename(tokens.find((token) => !ENV_ASSIGNMENT.test(token)) ?? "");
    const recursive = RECURSIVE_READERS.has(program) || (LISTERS.has(program) && (piped || tokens.some((token) => EXEC_FLAG.test(token))));
    for (const [index, token] of tokens.entries()) {
      if (exempt.has(index)) continue;
      if (NAMED.test(token)) return true;
      if (pathsIn(token).some((value) => reaches(resolve(at, expandHome(value)), dir, recursive && !value.startsWith("-"), secretInodes))) return true;
    }
  }
  return false;
}

export function evaluate(input, { secretDir = secretDirOf(), trace = {} } = {}) {
  const tool = String(input?.tool_name ?? "");
  const toolInput = input?.tool_input ?? {};
  const cwd = typeof input?.cwd === "string" ? input.cwd : process.cwd();
  const dir = resolve(secretDir);
  const secretInodes = collectInodes(dir);
  const refuse = (check) => {
    trace.check = check;
    return REASON;
  };
  if (CTX.test(tool)) {
    if (toolInput.language !== "shell" && typeof toolInput.code === "string" && toolInput.code.includes(RUNNER_SECRET_DIR)) return refuse("context-mode code names the secrets folder");
    const isExecFile = /__ctx_execute_file$/.test(tool);
    const own = !isExecFile && typeof toolInput.cwd === "string" ? toolInput.cwd : process.env.CLAUDE_PROJECT_DIR ?? input?.agy?.workspacePaths?.[0] ?? cwd;
    const commands = toolInput.language === "shell" ? [toolInput.code] : Array.isArray(toolInput.commands) ? toolInput.commands.map((item) => (typeof item === "string" ? item : item?.command)) : [];
    if (commands.some((command) => typeof command === "string" && commandReaches(command, own, dir, secretInodes))) return refuse("a context-mode command reaches the secrets folder");
  }
  if (typeof toolInput.command === "string" && commandReaches(toolInput.command, cwd, dir, secretInodes)) return refuse("the command reaches the secrets folder");
  if ((tool === "Grep" || tool === "Glob") && typeof toolInput.path !== "string" && reaches(resolve(cwd), dir, true, secretInodes)) return refuse("a search from the working directory covers the secrets folder");
  if (tool === "Glob" && typeof toolInput.pattern === "string") {
    if (NAMED.test(toolInput.pattern)) return refuse("the glob pattern names the secrets folder");
    const bases = [toolInput.path, toolInput.file_path].filter((v) => typeof v === "string").map((v) => resolve(cwd, expandHome(v)));
    for (const base of bases.length ? bases : [resolve(cwd)]) {
      if (reaches(resolve(base, expandHome(toolInput.pattern)), dir, true, secretInodes)) return refuse("the glob pattern reaches the secrets folder");
    }
  }
  for (const field of PATH_FIELDS) {
    const value = toolInput[field];
    if (typeof value !== "string") continue;
    if (NAMED.test(value) || reaches(resolve(cwd, expandHome(value)), dir, tool !== "Read", secretInodes)) return refuse("the path reaches the secrets folder");
  }
  return null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const trace = {};
    const reason = evaluate(input, { trace });
    if (reason) {
      logGate({ hook: "infra-secrets-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, ...callFields(input), reason: trace.check });
      deny(reason);
    }
  } catch (error) {
    logGate({ hook: "infra-secrets-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy infra secrets gate: could not check this call (${error.message}), so it is refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
