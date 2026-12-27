import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { appRunFor, verifyRecipe } from "../lib/app-run-record.mjs";
import { githubWriteDryRun, isDraft, parseFlags, prHead, stashVerdict, withoutRepoFlags } from "../lib/cli-flags.mjs";
import { commandHead } from "../lib/gate-log-call.mjs";
import { addContext, ALL_GATES_ON, ask, deny, gateSwitches, logGate, openRegularFileReadOnly, readHookInput } from "../lib/hook-io.mjs";
import { CLAUDE_SETTINGS, KIT_PUBLISH_APPLY_VERBS, KIT_PUBLISH_WRITE_VERBS } from "../lib/publish-approval-settings.mjs";
import { batchSummary, itemCommand, MOVES_REFUSAL, movesAllowed, parseArgs, readBatch, shownSummary, SHOWS_REFUSAL } from "../lib/publish-batch.mjs";
import { readInfra } from "../lib/deploy-inventory.mjs";
import { profileDir } from "../lib/profile-config.mjs";
import { resolveMap } from "../lib/project-map.mjs";
import { branchAtPush, commitRefusal, pushedSecrets, pushRefusal } from "../lib/pushed-claude-settings.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "../lib/safe-git-env.mjs";
import { expandHome, shellWords, splitSegments, substitutions, tokenize, walkCommands } from "../lib/shell-segments.mjs";
import { INTERPRETER, scriptOperand, withoutRedirects } from "../lib/shell-program-arguments.mjs";
import {
  BATCH_SCRIPT,
  CONFIG_READ,
  CONFIG_SUBCOMMANDS,
  CONFIG_VALUE_OPTIONS,
  CONFIG_WRITE,
  CTX_TOOL,
  DATA_PROGRAMS,
  ENV_ASSIGNMENT,
  KIT_SCRIPTS,
  MAX_COMMAND,
  TOO_LONG,
  tooLongToCheck,
  PUBLISH,
  RUNNERS,
  SHELL_STRING_WRAPPERS,
  STDIN_WRAPPERS,
  bashInputs,
  commandTokens,
  commandWords,
  dataOnlyCommand,
  dataOnlySegment as dataOnly,
  decodedFileExecCause,
  definesFunction,
  gitOptions,
  hiddenVerbCause,
  kitScriptCall,
  processKillBroadcastCause,
  strippedWords,
  unreadable,
  unreadableCause,
} from "../lib/shell-unreadable.mjs";
import { check as checkQuoted } from "./publish-quote-gate.mjs";
import { evaluateAll as trackerToken } from "./tracker-token-gate.mjs";
import { trackerOf, trackerWriters } from "../lib/tracker.mjs";
import { maskedTestRun, testExitReason } from "../lib/test-exit-status.mjs";

export { isDraft, CTX_TOOL, DATA_PROGRAMS, MAX_COMMAND, bashInputs, commandTokens, dataOnlyCommand, kitScriptCall, splitSegments, strippedWords, tokenize, unreadable, unreadableCause };

const READ_ONLY_GIT = new Set(["status", "diff", "log", "show", "grep", "fetch", "rev-parse", "branch", "ls-files", "remote", "describe", "blame", "reflog"]);
const READ_ONLY_GH_ACTIONS = new Set(["view", "list", "diff", "checks", "status", "watch", "download"]);
const READ_ONLY_GH_AREAS = new Set(["search", "status", "browse", "help", "version"]);
const READ_ONLY_GH_COMMANDS = /^(?:event (?:listen|subscription (?:list|view))|repo read-(?:dir|file))(?: |$)/;
const GH_HELP = new Set(["-h", "--help"]);
const LOCAL_GH = new Set(["pr checkout", "repo clone", "auth", "config", "alias", "extension", "completion"]);
const PROTECTED_BRANCHES = new Set(["main", "master", "dev", "develop", "production", "staging"]);
const GH_COMMANDS = new Set(["agent-task", "alias", "api", "attestation", "auth", "browse", "cache", "codespace", "completion", "config", "copilot", "discussion", "extension", "gist", "gpg-key", "help", "issue", "label", "licenses", "org", "pr", "preview", "project", "release", "repo", "ruleset", "run", "search", "secret", "skill", "ssh-key", "status", "variable", "version", "workflow"]);
const GIT_PUSH_TEXT = /\bgit\b[\s\S]*\b(?:push|send-pack)\b/;
const RUNS_COMMAND = { submodule: (words) => words.includes("foreach"), rebase: (words) => words.some((word) => /^(?:-x|--exec)/.test(word)), bisect: (words) => words[0] === "run" };
const SEARCH_TOOLS = new Set(["rg", "grep", "egrep", "fgrep", "fd", "fdfind", "ag", "ack"]);
const SEARCH_EXEC = /^(?:-x|-X|--exec|--exec-batch|--pre|--pre-glob)(?:=|$)/;
const API_MERGE = /pulls\/\d+\/merge\b|mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge/;
export const REWRITE = "Rewrite it so every command word is literal: split it into plain commands, or put the code in a script file in the system temp directory (never inside the repository) with the Write tool and run it as `python3 <file>` or `node <file>`, with no eval, no `bash -c`, no code piped into a shell or an interpreter and no command word in a variable. One quoted heredoc (`python3 - <<'EOF'`, `node - <<'EOF'`) is read like the same code after `-c` or `-e`. Never put a git push, a merge or a GitHub write inside a script: run it as a plain command of its own so the gate can check it. The user is not asked, because they cannot check this form either.";
export const UNREADABLE_REASON = `tedy gate: this command runs code the gate cannot read (a command word built at run time, eval, a shell or interpreter reading code from stdin, a heredoc, a pipe or a process substitution, a shell given -c, an interpreter one-liner that mentions gh or spawns a guarded CLI, or git -c alias/core). ${REWRITE}`;
const MERGE_REASON = "tedy gate: merging or marking a PR ready belongs to the user and requires explicit one-way [AP-<8hex>] confirmation for this exact PR.";
export { CLAUDE_SETTINGS };
const REWRITING_PUSH = /^(-f|--force|--force-with-lease(=.*)?|--force-if-includes|--mirror|--all|--prune|-d|--delete)$/;
const BUNDLED_REWRITING_PUSH = /^-(?=[A-Za-z0-9]{2,}$)[^o]*[fd]/;
const PUSH_KEY = /^(?:remote\..+\.(?:push|mirror|pushurl)|push\..+|remote\.pushdefault|branch\..+\.pushremote)$/i;
const SAFE_CONFIG = /^(?:user|color|advice|gpg)\./i;
const PUSH_OPTIONS = new Set(["-u", "--set-upstream", "-q", "--quiet", "-v", "--verbose", "--follow-tags", "--no-verify", "-n", "--dry-run", "--porcelain", "--progress"]);
const BUNDLED_PUSH_OPTIONS = /^-[uqvnf]{2,}$/;
const LITERAL_PUSH_WORD = /^\+?(?:[A-Za-z0-9._/-]+(?::[A-Za-z0-9._/-]*)?|:[A-Za-z0-9._/-]+)$/;
const LITERAL_DIR = /^[\w./+@%=,:-]+$/;
const GIT_ENV = /^GIT_[A-Za-z0-9_]*(?:=|$)/;
const ENV_WORDS = new Set(["export", "declare", "typeset", "readonly", "local"]);
const DASHED_GIT = /^git-(push|send-pack|subtree|config|remote)$/;
const REMOTE_MIRROR = /^--mi(?:r(?:r(?:or?)?)?)?(?:=|$)/;
const REMOTE_PUSH_URL = /^--p(?:u(?:sh?)?)?$/;
const SUBTREE_PREFIX = new Set(["--prefix", "-P"]);
export const CTX_PUBLISH_REASON = "tedy gate: this publishes through a kit script from a context-mode tool, where the one-way [AP-<8hex>] approval gate cannot verify it. Run the publish as a plain Bash command of its own so it passes through the [AP-<8hex>] gate.";

function graphQuery(args) {
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    const value = ["-f", "-F", "--field", "--raw-field"].includes(token) ? args[index + 1] : token.match(/^(?:-[fF]|--(?:raw-)?field=)(.*)$/)?.[1];
    if (value?.startsWith("query=")) return value.slice("query=".length);
  }
  return null;
}

const GH_API_VALUE_FLAGS = new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "-p", "--preview", "--hostname", "--cache"]);

function classifyGitHubApi(args) {
  let method = null;
  let hasFields = false;
  let endpoint = null;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index].replace(/^-i+(?=[A-Za-z])/, "-");
    if (token === "-X" || token === "--method") {
      method = (args[index + 1] ?? "").toUpperCase();
      index += 1;
    } else if (token.startsWith("--method=")) {
      method = token.slice("--method=".length).toUpperCase();
    } else if (/^-X./.test(token)) {
      method = token.replace(/^-X=?/, "").toUpperCase();
    } else if (["-f", "-F", "--field", "--raw-field", "--input"].includes(token)) {
      hasFields = true;
      index += 1;
    } else if (GH_API_VALUE_FLAGS.has(token)) {
      index += 1;
    } else if (/^(--(raw-)?field=|--input=|-[fF].)/.test(token)) {
      hasFields = true;
    } else if (!token.startsWith("-") && endpoint === null) {
      endpoint = token;
    }
  }
  if (endpoint === "graphql") {
    if (args.some((token) => /mergePullRequest|markPullRequestReadyForReview|enablePullRequestAutoMerge/.test(token))) return "pr-merge";
    if (args.some((token) => /\bmutation\b/.test(token))) return "github-write";
    if (args.some((token) => /^--input(=|$)|=@/.test(token))) return "pr-merge";
    const query = graphQuery(args);
    return query !== null && /^\s*(query\b|\{)/.test(query) && !/\$\(|`/.test(query) ? null : "pr-merge";
  }
  const effective = method ?? (hasFields ? "POST" : "GET");
  if (effective === "PUT" && /\/pulls\/\d+\/merge\/?$/.test(endpoint ?? "")) return "pr-merge";
  if (effective === "POST" && /\/pulls\/?$/.test(endpoint ?? "")) return "pr-open";
  return effective === "GET" ? null : "github-write";
}

const strippedTokens = (segment, keep) => strippedWords(segment, keep).tokens;

function globalOptionRisk(options) {
  for (const { option, value } of options) {
    if (option === "-C" && LITERAL_DIR.test(value ?? "")) continue;
    if (option === "-c" && SAFE_CONFIG.test(value ?? "")) continue;
    return `\`git ${option}${value === undefined ? "" : ` ${value}`}\` can change where this push goes`;
  }
  return null;
}

function configWrites(words) {
  const positionals = [];
  let read = false;
  let write = false;
  for (let at = 0; at < words.length; at += 1) {
    if (CONFIG_VALUE_OPTIONS.has(words[at])) at += 1;
    else if (CONFIG_READ.test(words[at])) read = true;
    else if (CONFIG_WRITE.test(words[at])) write = true;
    else if (!words[at].startsWith("-")) positionals.push(words[at]);
  }
  const subcommand = CONFIG_SUBCOMMANDS.has(positionals[0]) ? positionals.shift() : null;
  const [key = "", value] = positionals;
  if (!PUSH_KEY.test(key)) return false;
  if (subcommand) return subcommand === "set" || subcommand === "unset";
  return write || (!read && value !== undefined);
}

function remoteRedirects(words) {
  const action = words.find((word) => !word.startsWith("-"));
  if (["add", "set-url", "set-branches", "rename"].includes(action) && words.some((word) => REMOTE_MIRROR.test(word))) return true;
  return action === "set-url" && words.some((word) => REMOTE_PUSH_URL.test(word));
}

const subtreePushArgs = (words) => words.filter((word, at) => !SUBTREE_PREFIX.has(word) && !SUBTREE_PREFIX.has(words[at - 1]) && !/^(?:--prefix=|-P.)/.test(word));

export function loadAskRules(path) {
  try {
    const rules = JSON.parse(readFileSync(path, "utf8")).permissions?.ask ?? [];
    return rules.flatMap((rule) => (typeof rule === "string" ? (rule.match(/^Bash\(([\s\S]*)\)$/)?.slice(1) ?? []) : []));
  } catch {
    return null;
  }
}

export function globMatches(glob, text) {
  const parts = glob.split("*");
  if (parts.length === 1) return glob === text;
  const first = parts[0];
  const last = parts.at(-1);
  if (text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  const end = text.length - last.length;
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = text.indexOf(part, at);
    if (found === -1 || found + part.length > end) return false;
    at = found + part.length;
  }
  return true;
}

function searchOnly(segment) {
  const [program, ...args] = commandTokens(segment);
  if (program === "git") return classify(segment, "/").kind === "read";
  return SEARCH_TOOLS.has(program) && !args.some((arg) => SEARCH_EXEC.test(arg));
}

function xargsUnreadable(segment) {
  const tokens = tokenize(segment);
  const at = tokens.findIndex((token) => basename(token) === "xargs");
  if (at === -1) return false;
  const rest = tokens.slice(at + 1);
  return rest.some((token) => /^--[^=]+$/.test(token)) && rest.some((token) => KIT_SCRIPTS.includes(basename(token)));
}

function isDryRunPublish(words) {
  if (!words || words[0] !== "github-write.mjs") return false;
  const { positional, flags, unknownFlags } = parseFlags(words.slice(1), { boolean: ["dry-run"], value: ["repo", "body-file", "body"] });
  return unknownFlags.length === 0 && githubWriteDryRun(positional[0], flags);
}

function isPlainReversiblePublish(segment, approvals) {
  if (approvals === "strict") return false;
  const call = kitScriptCall(segment);
  if (!call || call.viaXargs) return false;
  const first = tokenize(segment).find((token) => !ENV_ASSIGNMENT.test(token));
  if (first !== "node") return false;
  if (call.words[0] === "github-write.mjs" && call.words[1] === "pr-body") {
    const { positional, flags, unknownFlags } = parseFlags(call.words.slice(2), { boolean: ["dry-run"], value: ["repo", "body-file", "body"] });
    return unknownFlags.length === 0 && positional.length === 1 && (typeof flags["body-file"] === "string" || typeof flags.body === "string");
  }
  return false;
}

function hasWriteVerb(words) {
  const [script, ...rest] = words;
  const { positional } = parseFlags(rest);
  const verb = positional[0];
  if (!verb) return false;
  if (KIT_PUBLISH_WRITE_VERBS[script]?.includes(verb)) return true;
  return Boolean(KIT_PUBLISH_APPLY_VERBS[script]?.includes(verb) && rest.includes("--apply"));
}

function runsPublish(segment) {
  const call = kitScriptCall(segment);
  if (call && !call.viaXargs && isDryRunPublish(call.words)) return false;
  return (call !== null && (call.viaXargs || PUBLISH.test(call.words.join(" ")) || hasWriteVerb(call.words))) || xargsUnreadable(segment);
}

export function publishingSegments(command) {
  const segments = splitSegments(command, false);
  const data = segments.every(dataOnly);
  return segments.filter((segment) => {
    const call = kitScriptCall(segment);
    if (call && !call.viaXargs && isDryRunPublish(call.words)) return false;
    return runsPublish(segment) || (!data && PUBLISH.test(shellWords(segment)) && !searchOnly(segment));
  });
}

export function hiddenPublish(command) {
  for (const segment of publishingSegments(command)) {
    const tokens = tokenize(segment);
    const first = tokens.find((token) => !ENV_ASSIGNMENT.test(token));
    if (first !== "node") return segment;
  }
  return null;
}

const CLEAN_VALUE_FLAGS = new Set(["-e", "--exclude"]);
const WORKTREE_PRUNE_VALUE_FLAGS = new Set(["--expire"]);
const CHECKOUT_VALUE_FLAGS = new Set(["-b", "-B", "--orphan", "--conflict", "-U", "--unified", "--inter-hunk-context", "--pathspec-from-file"]);
const RESTORE_VALUE_FLAGS = new Set(["-s", "--source", "--conflict", "--pathspec-from-file"]);
const T3_VALUE_FLAGS = new Set(["--base-dir", "--completions", "--log-level", "--output-schema"]);

function parseGitSubcommandArgs(after, valueFlags = new Set()) {
  const flags = [];
  const positionals = [];
  let sepIdx = -1;
  for (let i = 0; i < after.length; i += 1) {
    const word = after[i];
    if (word === "--") {
      sepIdx = i;
      break;
    }
    if (valueFlags.has(word)) {
      flags.push(word);
      i += 1;
      continue;
    }
    if (word.startsWith("-")) flags.push(word);
    else positionals.push(word);
  }
  const afterSep = sepIdx === -1 ? [] : after.slice(sepIdx + 1);
  return { flags, positionals, sepIdx, afterSep };
}

function isDryRunActive(flags) {
  let active = false;
  for (const word of flags) {
    if (word === "--no-dry-run") active = false;
    else if (word === "--dry-run" || word === "-n" || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(word)) active = true;
  }
  return active;
}

function cleanForceDisabled(options = []) {
  let disabled = false;
  for (const { option, value } of options) {
    if (option !== "-c" || typeof value !== "string") continue;
    const match = /^clean\.requireforce=(.*)$/i.exec(value.trim());
    if (!match) continue;
    const val = match[1].trim().toLowerCase();
    disabled = val === "false" || val === "0" || val === "no" || val === "off" || val === "";
  }
  return disabled;
}

function destructiveLocalKind(subcommand, after, options = []) {
  if (subcommand === "reset") {
    const { flags } = parseGitSubcommandArgs(after);
    if (flags.some((w) => w === "-h" || w === "--help")) return null;
    return flags.some((w) => w === "--hard" || w === "--merge") ? "reset" : null;
  }
  if (subcommand === "checkout") {
    const { flags, positionals, sepIdx, afterSep } = parseGitSubcommandArgs(after, CHECKOUT_VALUE_FLAGS);
    if (flags.some((w) => w === "-h" || w === "--help")) return null;
    const createsBranch = flags.some((w) => w === "-b" || w === "-B" || w === "--orphan");
    const forced = flags.some((w) => w === "-f" || w === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(w));
    const dotTarget = positionals.some((p) => p === "." || p === "./");
    const hasPathspecs = sepIdx !== -1 && afterSep.length > 0;
    const treeishPaths = !createsBranch && positionals.length >= 2;
    return hasPathspecs || forced || dotTarget || treeishPaths ? "checkout" : null;
  }
  if (subcommand === "restore") {
    const { flags } = parseGitSubcommandArgs(after, RESTORE_VALUE_FLAGS);
    if (flags.some((w) => w === "-h" || w === "--help")) return null;
    const hasStaged = flags.some((w) => w === "--staged" || w === "-S" || /^-[a-zA-Z]*S[a-zA-Z]*$/.test(w));
    const hasWorktree = flags.some((w) => w === "--worktree" || w === "-W" || /^-[a-zA-Z]*W[a-zA-Z]*$/.test(w));
    return !hasStaged || hasWorktree ? "restore" : null;
  }
  if (subcommand === "clean") {
    const { flags } = parseGitSubcommandArgs(after, CLEAN_VALUE_FLAGS);
    if (flags.some((w) => w === "-h" || w === "--help")) return null;
    if (isDryRunActive(flags)) return null;
    const forced = flags.some((w) => w === "--force" || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(w)) || cleanForceDisabled(options);
    if (!forced) return null;
    const includesIgnored = flags.some((w) => /^-[a-zA-Z]*[xX][a-zA-Z]*$/.test(w));
    return includesIgnored ? "clean-ignored" : "clean";
  }
  return null;
}

function checkDirtyDestructive(subcommand, after, dir, options = []) {
  const kind = destructiveLocalKind(subcommand, after, options);
  if (!kind) return null;
  if (tryGit(dir, ["rev-parse", "--is-inside-work-tree"]) !== "true") return null;
  const statusArgs =
    kind === "clean-ignored"
      ? ["status", "--porcelain", "--ignored", "-uall"]
      : kind === "clean"
        ? ["status", "--porcelain", "-uall"]
        : ["status", "--porcelain", "--untracked-files=no"];
  const status = tryGit(dir, statusArgs);
  if (status === null) {
    return { ask: `tedy gate: \`git ${subcommand}\` can discard local files in ${dir} and git status could not be checked. Allow it only if the user asked to discard local changes.` };
  }
  const hasVictim =
    kind === "clean"
      ? status.split("\n").some((line) => line.startsWith("?? "))
      : kind === "clean-ignored"
        ? status.split("\n").some((line) => line.startsWith("?? ") || line.startsWith("!! "))
        : status.length > 0;
  if (!hasVictim) return null;
  return {
    ask: `tedy gate: \`git ${subcommand}\` discards uncommitted or untracked local work in ${dir} and cannot be undone. Commit or stash first, or allow this only if the user asked to discard those local changes.`,
  };
}

function keptIn(main, tree, file) {
  const [here, there] = [join(tree, file), join(main, file)];
  try {
    const info = lstatSync(here);
    if (info.isSymbolicLink()) return true;
    if (!info.isFile() || realDir(there).startsWith(`${realDir(tree)}/`)) return false;
    return info.size === statSync(there).size && readFileSync(here).equals(readFileSync(there));
  } catch {
    return false;
  }
}

function plansOnlyIn(tree, main) {
  const lists = [["ls-files", "--others", "-z"], ["diff", "HEAD", "--name-only", "--no-relative", "--diff-filter=d", "-z"]].map((list) => tryGit(tree, [...list, "--", ":/plans"]) ?? "");
  return lists.flatMap((list) => list.split("\0")).filter((file) => file && !keptIn(main, tree, file));
}

function plansLostWithWorktree(after, dir) {
  const { flags, positionals, afterSep } = parseGitSubcommandArgs(after);
  const [name] = [...positionals, ...afterSep];
  if (!name || flags.some((flag) => flag === "-h" || flag === "--help")) return null;
  const wanted = resolve(dir, expandHome(name));
  let from = existsSync(dir) ? dir : wanted;
  while (!existsSync(from)) from = dirname(from);
  const [main, ...trees] = (tryGit(from, ["worktree", "list", "--porcelain"]) ?? "").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
  const writtenOut = !/[$`]/.test(name) && (from === wanted || from === dir);
  const tree = writtenOut ? (trees.find((path) => realDir(path) === realDir(wanted)) ?? trees.find((path) => path.endsWith(`/${name}`))) : trees.find((path) => plansOnlyIn(path, main).length);
  const files = tree ? plansOnlyIn(tree, main) : [];
  if (!files.length) return null;
  const shown = files.slice(0, 3).map((file) => `\`${file}\``).join(", ");
  const what = `${files.length} file(s) under \`plans/\` that the main checkout does not have, or has with other content (${shown}${files.length > 3 ? ", …" : ""})`;
  if (!writtenOut) return { rewrite: `tedy gate: the gate cannot read which worktree this \`git worktree remove\` deletes. It could be ${tree}, with ${what}. Write its path out in full, so the gate can tell which one goes.` };
  const place = existsSync(join(main, ".git")) ? `the same place under ${join(main, "plans")}, and where that name is taken keep the file under another name` : "a checkout that stays";
  return { rewrite: `tedy gate: \`git worktree remove\` would delete ${what}, because git deletes ignored files without a word. Move them to ${place}, or delete the ones nobody needs, then remove the worktree as a command of its own.` };
}

function sharedLocalState(subcommand, after, dir, options = []) {
  if (subcommand === "worktree" && after[0] === "remove") return plansLostWithWorktree(after.slice(1), dir);
  if (subcommand === "worktree" && after[0] === "prune") {
    const { flags } = parseGitSubcommandArgs(after.slice(1), WORKTREE_PRUNE_VALUE_FLAGS);
    if (flags.some((w) => w === "-h" || w === "--help") || isDryRunActive(flags)) return null;
    return { ask: "tedy gate: `git worktree prune` drops git's record of every worktree whose folder is missing, for every session of this repository, and cannot be undone. Remove one worktree with `git worktree remove <path>`; allow this only if the user asked for a prune." };
  }
  const dirtyGuard = checkDirtyDestructive(subcommand, after, dir, options);
  if (dirtyGuard) return dirtyGuard;
  if (subcommand !== "stash") return null;
  return stashVerdict(after);
}

export function classify(segment, cwd) {
  const { tokens, quoted } = commandWords(segment);
  const [program, ...rest] = tokens;
  const args = withoutRedirects(rest, quoted.slice(1));
  if (program === "cd") return { kind: "cd", dir: resolve(cwd, (args[0] ?? "~").replace(/^~(?=\/|$)/, homedir())) };
  const raw = tokenize(segment);
  const prefix = raw.slice(0, raw.length - tokens.length);
  if ((program === undefined && prefix.some((word) => GIT_ENV.test(word))) || (ENV_WORDS.has(program) && args.some((word) => GIT_ENV.test(word)))) return { kind: "git-env", dir: cwd };
  const stripped = strippedTokens(segment);
  const head = stripped[0] ?? "";
  const shellString = prefix.some((word) => SHELL_STRING_WRAPPERS.has(basename(word))) && /\s/.test(head) && GIT_PUSH_TEXT.test(stripped.join(" "));
  if (shellString || (RUNNERS.has(basename(head)) && GIT_PUSH_TEXT.test(args.join(" ")))) return { kind: "push", dir: cwd, args: [], risk: `\`${segment.slice(0, 80)}\` runs a git push the gate cannot judge` };
  const dashed = program?.match(DASHED_GIT)?.[1];
  if (program === "git" || dashed) {
    const words = dashed ? [dashed, ...args] : args;
    const { dir, options, index } = gitOptions(words, cwd);
    const subcommand = words[index];
    const after = words.slice(index + 1);
    const envWord = prefix.find((word) => GIT_ENV.test(word) || basename(word) === "env");
    const stdinWord = prefix.find((word) => STDIN_WRAPPERS.has(basename(word)));
    const risk = envWord ? `\`${envWord}\` before git can change where this push goes` : stdinWord ? `\`${basename(stdinWord)}\` adds words from its input to this push` : globalOptionRisk(options);
    if (RUNS_COMMAND[subcommand]?.(after) && GIT_PUSH_TEXT.test(after.join(" "))) return { kind: "push", dir, args: [], risk: `\`git ${subcommand}\` runs a git push the gate cannot judge` };
    const push = (pushArgs) => ({ kind: "push", dir, args: pushArgs, ...(risk ? { risk } : {}) });
    if (subcommand === "push") return push(after);
    if (subcommand === "subtree" && after.includes("push")) return push(subtreePushArgs(after.slice(after.indexOf("push") + 1)));
    if (subcommand === "send-pack") return { kind: "push", dir, args: after, risk: "`git send-pack` pushes refs the gate cannot resolve" };
    if ((subcommand === "config" && configWrites(after)) || (subcommand === "remote" && remoteRedirects(after))) return { kind: "push-config", dir };
    if (subcommand === "add") return { kind: "add", dir, args: after };
    if (subcommand === "commit") {
      const all = after.some((token) => token === "--all" || /^-[^-]*a/.test(token));
      return { kind: "commit", dir, all };
    }
    const shared = sharedLocalState(subcommand, after, dir, options);
    if (shared) return { kind: "shared-local", dir, ...shared };
    return { kind: READ_ONLY_GIT.has(subcommand) ? "read" : "other", dir };
  }
  if (program === "gh") {
    const ghArgs = withoutRepoFlags(args);
    const words = ghArgs.filter((token) => !token.startsWith("-"));
    if (!words.length) return { kind: "read", dir: cwd };
    const [area] = words;
    const rest = ghArgs.slice(ghArgs.indexOf(area) + 1);
    const action = rest[0];
    const plainArea = !ghArgs[0].startsWith("-");
    const plainAction = plainArea && action !== undefined && !action.startsWith("-");
    const pr = plainArea ? area === "pr" : words.includes("pr");
    const verbs = plainAction ? [action] : words;
    if (plainArea && (GH_HELP.has(action) || (plainAction && GH_HELP.has(rest[1])))) return { kind: "read", dir: cwd };
    if (pr && verbs.some((word) => word === "create" || word === "new")) return { kind: "pr-create", dir: cwd, args: rest };
    if (plainArea && area === "extension" && action === "exec") return { kind: "github-write", dir: cwd, pr: false, verbs: [action], unknown: true };
    if (plainArea && area === "api") {
      const api = classifyGitHubApi(rest);
      if (api === "pr-merge") return { kind: "github-write", dir: cwd, pr: true, verbs: ["merge"] };
      if (api === "pr-open") return { kind: "github-write", dir: cwd, pr: true, verbs: ["api-pr-create"] };
      return { kind: api ?? "read", dir: cwd };
    }
    if (plainArea && (READ_ONLY_GH_COMMANDS.test(ghArgs.join(" ")) || READ_ONLY_GH_AREAS.has(area) || (plainAction && READ_ONLY_GH_ACTIONS.has(action)))) return { kind: "read", dir: cwd };
    if (plainArea && (LOCAL_GH.has(area) || (plainAction && LOCAL_GH.has(`${area} ${action}`)))) return { kind: "other", dir: cwd };
    return { kind: "github-write", dir: cwd, pr, verbs, unknown: plainArea && !GH_COMMANDS.has(area) };
  }
  if (program === "t3") {
    const { flags, positionals } = parseGitSubcommandArgs(args, T3_VALUE_FLAGS);
    if (positionals[0] === "thread" && positionals[1] === "send" && !flags.some((flag) => flag === "-h" || flag === "--help")) return { kind: "thread-send", dir: cwd };
  }
  return { kind: "other", dir: cwd };
}

function tryGit(dir, args) {
  try {
    return execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
      env: scrubGitEnv(process.env),
    }).trim();
  } catch {
    return null;
  }
}

const realDir = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const CO_AUTHOR_TRAILER = /^[^\S\r\n\u2028\u2029]*co-authored-by\s*:/im;
const AI_ATTRIBUTION_LINE = /^[^\S\r\n\u2028\u2029]*(?:🤖\s*)?(?:generated\s+(?:with|by)|authored\s+by|signed-off-by)\s*(?!\s)[^\n]*\b(?:claude|anthropic|copilot|cursor|gemini|antigravity|openai|chatgpt|windsurf|aider|codex)\b|🤖\s*generated\s+with\b/im;
const MAX_COMMIT_MSG_BYTES = 65536;
const COMMIT_BOUNDED_CHUNK = 32768;
const COMMIT_FLAG_BOUNDARY = /^-(?:m|F|-message|-file|-trailer)(?:=|$)/;

function extractHeredocBodies(raw, { matchLine = null } = {}) {
  const lines = String(raw ?? "").split(/\r?\n/);
  const bodies = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\([^\s;&|()<>]+)|([A-Za-z0-9_][\w-]*))/);
    if (!match) continue;
    const opener = lines[i];
    const stripTabs = match[1] === "-";
    const tag = match[2] ?? match[3] ?? match[4] ?? match[5];
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = stripTabs ? lines[j].replace(/^\t+/, "") : lines[j];
      if (candidate === tag) {
        i = j;
        break;
      }
      body.push(lines[j]);
    }
    if (!matchLine || matchLine(opener)) bodies.push(body.join("\n"));
  }
  return bodies;
}

function readBoundedRegularFile(fullPath) {
  let handle;
  try {
    handle = openRegularFileReadOnly(fullPath);
    const size = handle.stat.size;
    if (size <= MAX_COMMIT_MSG_BYTES) return readFileSync(handle.fd, "utf8");
    const head = Buffer.alloc(COMMIT_BOUNDED_CHUNK);
    const tail = Buffer.alloc(COMMIT_BOUNDED_CHUNK);
    const headLen = readSync(handle.fd, head, 0, COMMIT_BOUNDED_CHUNK, 0);
    const tailLen = readSync(handle.fd, tail, 0, COMMIT_BOUNDED_CHUNK, Math.max(0, size - COMMIT_BOUNDED_CHUNK));
    return `${head.subarray(0, headLen).toString("utf8")}\n${tail.subarray(0, tailLen).toString("utf8")}`;
  } finally {
    if (handle) closeSync(handle.fd);
  }
}

function isCommitNoOp(segment, dir) {
  const tokens = commandTokens(segment);
  const [program, ...args] = tokens;
  const dashed = program?.match(DASHED_GIT)?.[1];
  const words = dashed ? [dashed, ...args] : args;
  const { index } = gitOptions(words, dir);
  const { flags } = parseGitSubcommandArgs(words.slice(index + 1));
  if (flags.some((w) => w === "-h" || w === "--help")) return true;
  return isDryRunActive(flags);
}

export function commitAttributionRefusal(segment, dir, rawCommand = segment, { cwd = dir, pipedFrom = "", read = new Set() } = {}) {
  const tokens = commandTokens(segment);
  const [program, ...args] = tokens;
  const dashed = program?.match(DASHED_GIT)?.[1];
  const words = dashed ? [dashed, ...args] : args;
  const { index } = gitOptions(words, dir);
  const after = words.slice(index + 1);
  const texts = [];
  const writes = [];
  let readsStdin = false;
  const readCommitFile = (filePath) => {
    if (!filePath) return;
    if (filePath === "-") {
      readsStdin = true;
      return;
    }
    const expanded = expandHome(filePath);
    const candidates = [resolve(cwd, expanded)];
    const alt = resolve(dir, expanded);
    if (alt !== candidates[0]) candidates.push(alt);
    for (const full of candidates) {
      try {
        texts.push(readBoundedRegularFile(full));
        const written = new RegExp(`(?:>\\|?|\\btee(?:\\s+-a)?)\\s*["']?${RegExp.escape(filePath)}["']?(?=[\\s;|&<)]|$)`);
        writes.push((line) => written.test(line));
        return;
      } catch (error) {
        if (error?.code !== "ENOENT") {
          logGate({ hook: "git-gate", decision: "commit-file-skip", file: filePath, error: error?.code ?? error?.message ?? "unreadable" });
          return;
        }
      }
    }
    writes.push((line) => line.includes(filePath) || line.includes(basename(filePath)));
    logGate({ hook: "git-gate", decision: "commit-file-skip", file: filePath, error: "ENOENT" });
  };
  for (let i = 0; i < after.length; i += 1) {
    const token = after[i];
    if (token === "--") break;
    if (token === "-m" || token === "--message" || token === "--trailer") {
      const next = after[i + 1];
      if (next !== undefined && !COMMIT_FLAG_BOUNDARY.test(next)) {
        texts.push(next);
        i += 1;
      }
    } else if (token.startsWith("--message=")) {
      texts.push(token.slice("--message=".length));
    } else if (token.startsWith("--trailer=")) {
      texts.push(token.slice("--trailer=".length));
    } else if (token === "-F" || token === "--file") {
      const next = after[i + 1];
      if (next !== undefined && !COMMIT_FLAG_BOUNDARY.test(next)) {
        readCommitFile(next);
        i += 1;
      }
    } else if (token.startsWith("--file=")) {
      readCommitFile(token.slice("--file=".length));
    } else if (token.startsWith("-") && !token.startsWith("--") && token.length > 1) {
      for (let c = 1; c < token.length; c += 1) {
        const ch = token[c];
        if (ch === "m") {
          const rest = token.slice(c + 1);
          if (rest) texts.push(rest);
          else if (after[i + 1] !== undefined && !COMMIT_FLAG_BOUNDARY.test(after[i + 1])) texts.push(after[(i += 1)]);
          break;
        }
        if (ch === "F") {
          const rest = token.slice(c + 1);
          if (rest) readCommitFile(rest);
          else if (after[i + 1] !== undefined && !COMMIT_FLAG_BOUNDARY.test(after[i + 1])) readCommitFile(after[(i += 1)]);
          break;
        }
      }
    }
  }
  const rawTokens = tokenize(segment);
  for (let i = 0; i < rawTokens.length; i += 1) {
    if (rawTokens[i] === "<<<" && rawTokens[i + 1] !== undefined) texts.push(rawTokens[i + 1]);
    else if (rawTokens[i].startsWith("<<<") && rawTokens[i].length > 3) texts.push(rawTokens[i].slice(3));
    else if (readsStdin && rawTokens[i] === "<" && rawTokens[i + 1] !== undefined) readCommitFile(rawTokens[i + 1]);
    else if (readsStdin && rawTokens[i].startsWith("<") && !rawTokens[i].startsWith("<<") && rawTokens[i].length > 1) readCommitFile(rawTokens[i].slice(1));
  }
  if (readsStdin && pipedFrom) texts.push(pipedFrom);
  if (readsStdin || segment.includes("<<")) {
    texts.push(...extractHeredocBodies(rawCommand, { matchLine: (line) => /\bcommit\b/.test(line) }));
  }
  if (writes.length) texts.push(...extractHeredocBodies(rawCommand, { matchLine: (line) => writes.some((matches) => matches(line)) }));
  for (const text of texts) {
    if (read.has(text)) continue;
    read.add(text);
    const normalized = String(text ?? "").replace(/\\n/g, "\n");
    if (CO_AUTHOR_TRAILER.test(normalized) || AI_ATTRIBUTION_LINE.test(normalized)) {
      return "tedy gate: commit message carries a Co-Authored-By trailer or AI attribution line; drop it and commit with a plain message (personal style: no AI attribution and no co-author trailer).";
    }
  }
  return null;
}

function gitCall(segment, dir) {
  const { tokens, quoted } = commandWords(segment);
  const [program, ...words] = withoutRedirects(tokens, quoted);
  if (program !== "git") return { dir, words: [] };
  const options = gitOptions(words, dir);
  return { dir: options.dir, words: words.slice(options.index) };
}

const repoRootOf = (dir) => realDir(tryGit(dir, ["rev-parse", "--show-toplevel"]) ?? dir);

export function dirtyTreePush(args, dir) {
  if (isDryRunActive(args) || !existsSync(dir)) return null;
  const status = tryGit(dir, ["status", "--porcelain", "--untracked-files=no"]);
  if (!status) return null;
  const files = status.split("\n").filter(Boolean).map((line) => line.replace(/^\s*[MADRCU?!]{1,2}\s+/, "").trim()).filter(Boolean);
  if (!files.length) return null;
  const shown = files.slice(0, 5).join(", ");
  const extra = files.length > 5 ? `, +${files.length - 5} more` : "";
  return `tedy gate: tracked file(s) have uncommitted changes in ${dir} (${shown}${extra}); commit or stash them before pushing.`;
}

export function passStorePush(dir) {
  const { infra, error } = readInfra(profileDir());
  if (error) return `tedy gate: infra.json could not be read, so the gate cannot tell whether this push publishes the pass store (${error}). Allow it only if the user asked for this push.`;
  const root = typeof infra?.pass?.root === "string" ? realDir(expandHome(infra.pass.root)) : null;
  const top = root && tryGit(dir, ["rev-parse", "--show-toplevel"]);
  return top && realDir(top) === root ? `tedy gate: this pushes the pass store at ${root}, which publishes its encrypted secrets to the store's remote. Allow it only if the user approved this secret change.` : null;
}

const THREAD_SEND_REASON =
  "tedy gate: `t3 thread send` puts text into another T3 thread, which takes it as the user's own words, or as the user's answer when it waits on a question. Allow it only if the user asked to message that thread.";
const UNREAD_BRANCH = "the gate cannot read the branch this push lands on, because git could not read the repository";
const UNREAD_SWITCH = "this command may switch to a branch that is not written out before it pushes, so the gate cannot tell where the push lands";

export function pushRisk(args, dir, exempt = [], after = undefined) {
  const rewriting = args.find((arg) => REWRITING_PUSH.test(arg) || BUNDLED_REWRITING_PUSH.test(arg));
  if (rewriting) return `\`${rewriting}\` can rewrite or delete remote branches`;
  const unknown = args.find((arg) => arg.startsWith("-") && !PUSH_OPTIONS.has(arg) && !BUNDLED_PUSH_OPTIONS.test(arg));
  if (unknown) return `\`${unknown}\` is not a push option the gate knows`;
  const variable = args.find((arg) => !arg.startsWith("-") && !LITERAL_PUSH_WORD.test(arg));
  if (variable) return `\`${variable}\` is not literal, so the gate cannot tell where this push goes`;
  const exemptRoots = new Set(exempt.map((path) => realDir(expandHome(path))));
  const repoRoots = () => {
    const top = tryGit(dir, ["rev-parse", "--show-toplevel"]);
    const common = tryGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    return [top && realDir(top), common && realDir(resolve(common, ".."))].filter(Boolean);
  };
  const isExempt = () => repoRoots().some((root) => exemptRoots.has(root));
  const guarded = (target) => PROTECTED_BRANCHES.has(target) && !isExempt();
  const upstreamOf = (branch) => tryGit(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", `${branch}@{u}`])?.replace(/^[^/]+\//, "");
  const headRisk = (landing) => {
    const target = landing("") || tryGit(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (!target) return UNREAD_BRANCH;
    if (guarded(target)) return `it pushes to \`${target}\``;
    if (after === null) return isExempt() ? null : UNREAD_SWITCH;
    const moved = after && (landing(after) || after);
    return guarded(moved) ? `it pushes to \`${moved}\`` : null;
  };
  const refspecs = args.filter((arg) => !arg.startsWith("-")).slice(1);
  if (!refspecs.length) return headRisk(upstreamOf);
  for (const refspec of refspecs) {
    if (refspec.startsWith("+")) return `\`${refspec}\` forces the update`;
    const [source, destination = source] = refspec.split(":");
    if (!source) return `\`${refspec}\` deletes a remote branch`;
    if (!destination) return `\`${refspec}\` names no destination the gate can check`;
    const target = destination.replace(/^(?:refs\/)?heads\//, "");
    const risk = destination === "HEAD" ? headRisk(() => null) : guarded(target) ? `it pushes to \`${target}\`` : null;
    if (risk) return risk;
  }
  return null;
}

const BODY_FLAG = /^(?:(--body|--body-file)(?:=([\s\S]*))?|(-b|-F)=?([\s\S]*))$/;

const bodyFlag = (token) => {
  const match = token.match(BODY_FLAG);
  if (!match) return null;
  const name = match[1] ?? match[3];
  const value = match[1] ? match[2] : match[4] || undefined;
  return { file: name === "--body-file" || name === "-F", value };
};

function editsOnlyBody(tokens) {
  const flags = tokens.slice(tokens.indexOf("edit") + 1);
  let body = false;
  for (let index = 0; index < flags.length; index += 1) {
    if (!flags[index].startsWith("-")) continue;
    const repo = flags[index].match(/^(--repo|-R)(?:=(.*))?$/);
    if (repo) {
      const value = repo[2] ?? flags[(index += 1)];
      if (!value) return false;
      continue;
    }
    const flag = bodyFlag(flags[index]);
    if (!flag) return false;
    body = true;
    if (flag.value === undefined) index += 1;
  }
  return body;
}

function retargetOnly(tokens) {
  const flags = tokens.slice(tokens.indexOf("edit") + 1);
  const found = { pr: null, base: null, repo: null };
  for (let index = 0; index < flags.length; index += 1) {
    const token = flags[index];
    if (!token.startsWith("-")) {
      if (found.pr !== null) return null;
      found.pr = token;
      continue;
    }
    const body = bodyFlag(token);
    if (body) {
      if (body.value === undefined) index += 1;
      continue;
    }
    const named = token.match(/^(--base|-B|--repo|-R)(?:=(.*))?$/);
    if (!named) return null;
    const value = named[2] ?? flags[(index += 1)];
    if (!value) return null;
    found[named[1] === "--base" || named[1] === "-B" ? "base" : "repo"] = value;
  }
  return found.base ? found : null;
}

const retargetReason = ({ pr, base, repo }) => {
  const number = pr?.match(/(?:^|\/pull\/)(\d+)\/?$/)?.[1] ?? pr;
  const target = number === null ? "the current branch's PR" : `PR ${repo ?? ""}#${number}`;
  return `tedy gate: retargeting ${target} to ${base} belongs to the user and requires explicit one-way [AP-<8hex>] confirmation for this PR's base change.`;
};

export function prBody(args, dir) {
  let body = null;
  for (let index = 0; index < args.length; index += 1) {
    const flag = bodyFlag(args[index]);
    if (!flag) continue;
    const value = flag.value ?? args[index + 1];
    if (flag.value === undefined) index += 1;
    if (value === undefined) body = null;
    else if (!flag.file) body = value;
    else if (value === "-") body = null;
    else {
      try {
        body = readFileSync(resolve(dir, value), "utf8");
      } catch {
        body = null;
      }
    }
  }
  return body;
}

function mentionsGhMerge(segment) {
  const tokens = commandTokens(segment);
  const at = tokens.findIndex((token) => basename(token) === "gh");
  if (at < 1) return false;
  const rest = tokens.slice(at + 1);
  return rest.includes("pr") && rest.some((word) => word === "merge" || word === "ready");
}

function ownedGhWrite(segment, dir, projectsDir, trackers) {
  const tokens = commandTokens(segment);
  const at = tokens.findIndex((token) => basename(token) === "gh");
  const args = at < 0 ? [] : withoutRepoFlags(tokens.slice(at + 1));
  const owners = trackerWriters(trackers).filter((adapter) => adapter.ownsGhWrite?.(args));
  if (!owners.length) return null;
  let found;
  try {
    found = projectsDir ? resolveMap(dir, projectsDir) : resolveMap(dir);
  } catch {
    return { ask: `tedy gate: a project map could not be read, so the gate cannot tell whether ${owners.map((adapter) => adapter.label).join(" or ")} tracks this project's work; this \`gh\` command writes issues. Allow it only if the user asked for this write, then fix the map.` };
  }
  let tracker;
  try {
    tracker = found ? trackerOf(found.map, trackers) : null;
  } catch {
    return null;
  }
  return owners.includes(tracker) ? { deny: tracker.rawWriteReason } : null;
}

export function evaluate(command, cwd, { gates = ALL_GATES_ON, projectsDir, settingsFile, hostAsk = false, trackers, appRuns } = {}) {
  if (tooLongToCheck(command)) return { allow: false, reason: `tedy gate: this command is ${TOO_LONG}: too long to check. Write a long text to its file with the Write tool. ${REWRITE}` };
  let asked = null;
  let rewrite = null;
  let note = null;
  let gitEnv = null;
  const committedRoots = new Set();
  const readMessages = new Set();
  const failedRuns = [];
  let gitCalls = null;
  const askFor = (reason) => {
    asked ??= { allow: false, ask: true, reason };
  };
  const rewriteFor = (reason) => {
    rewrite ??= { allow: false, reason };
  };
  const hidden = hiddenPublish(command);
  if (hidden) askFor(`tedy gate: this publishes through a kit script in a wrapped form the approval gate cannot verify (\`${hidden.slice(0, 120)}\`). Allow it only if the user approved this exact publish; otherwise run it as a plain \`node <script> …\` command.`);
  for (const segment of publishingSegments(command)) {
    if (BATCH_SCRIPT.test(segment)) continue;
    if (isPlainReversiblePublish(segment, gates.approvals)) continue;
    askFor(`tedy gate: approve to publish (\`${segment.slice(0, 120)}\`).`);
  }
  const { parts, tooDeep, unclosed } = walkCommands(command, cwd);
  if (tooDeep) rewriteFor(`tedy gate: this command nests command substitutions or function calls too deeply to check, or cuts, slices or replaces part of a function argument such as $1. ${REWRITE}`);
  if (unclosed) rewriteFor(`tedy gate: a quote, a substitution or an expansion in this command never closes, or the gate cannot tell how the shell reads part of it (a \`#\` or a \`<<\` inside parentheses or square brackets, a heredoc tag that is not one plain or quoted word, a backtick inside a backtick pair), so the gate cannot tell where the commands after it start. ${REWRITE}`);
  const workPackageCheck = (args, dir, verb) => {
    let found;
    try {
      found = projectsDir ? resolveMap(dir, projectsDir) : resolveMap(dir);
    } catch {
      askFor(`tedy gate: a project map could not be read, so the work-package check for this PR ${verb} did not run. Allow it only if this PR needs no work package, then fix the map.`);
      return null;
    }
    if (!found) {
      note ??= `tedy gate: no project map covers ${dir}, so the work-item check for this PR ${verb} did not run. If this project tracks work items, run /tedy:setup here so its PRs are checked.`;
      return null;
    }
    let tracker;
    try {
      tracker = trackerOf(found.map, trackers);
    } catch (error) {
      askFor(`tedy gate: ${error.message}, so the work-package check for this PR ${verb} did not run. Allow it only if this PR needs no work package, then fix the map.`);
      return null;
    }
    if (!tracker.ref) return null;
    const body = prBody(args, dir) ?? "";
    if (!tracker.ref.hasRef(body) && !tracker.ref.hasNone(body)) {
      return { allow: false, reason: `tedy gate: this project tracks work in ${tracker.label}, so every PR body carries its work package as \`${tracker.ref.example}\`, and this ${verb} would leave it out. No work package yet: stop, ask the user whether to run /tedy:pm for one, and open or edit the PR once it exists. When the user chooses no work package, the body's first line is \`${tracker.ref.noneExample}\`. A body file must already exist when the command runs.` };
    }
    return null;
  };
  const decodedExecWhy = decodedFileExecCause(parts);
  const assigned = parts.filter((part, index) => !part.comment && (/(?:^|\s)[A-Za-z_]\w*\+?=|^(?:for|set|read|select)\s/.test(part.text) || parts[index - 1]?.text.endsWith("="))).map((part) => part.text).join("\n");
  const firstDefinition = parts.findIndex((part) => !part.comment && definesFunction(part.text));
  if (firstDefinition !== -1 && parts.slice(firstDefinition).some((part) => !part.comment && (part.changesDir || /^(?:cd|pushd|popd)$/.test(strippedWords(part.text).tokens[0] ?? "")))) {
    rewriteFor(`tedy gate: this command runs code the gate cannot read (a directory change after a function definition, so the gate cannot tell where later commands run). ${REWRITE}`);
  }
  if (decodedExecWhy) rewriteFor(`tedy gate: this command runs code the gate cannot read (${decodedExecWhy}). ${REWRITE}`);
  for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
    const { text: segment, piped, dir, comment } = parts[partIndex];
    const action = classify(segment, dir);
    if (action.kind === "cd") continue;
    const unreadableWhy = comment ? null : (unreadableCause(segment, piped || firstDefinition !== -1) ?? hiddenVerbCause(segment, assigned));
    if (unreadableWhy) rewriteFor(`tedy gate: this command runs code the gate cannot read (${unreadableWhy}). ${REWRITE}`);
    const killWhy = comment ? null : processKillBroadcastCause(segment);
    if (killWhy) askFor(`tedy gate: \`${segment.slice(0, 120)}\` (${killWhy}). Use \`kill <pid>\` on a single PID or \`tedy runtime stop\`, or allow this only if the user explicitly asked for a broadcast kill.`);
    const scriptCall = kitScriptCall(segment);
    if (scriptCall?.words[0] === "publish-batch.mjs") {
      if (!scriptCall.viaXargs && (scriptCall.words.length === 1 || (scriptCall.words.length === 2 && ["-h", "--help"].includes(scriptCall.words[1])))) continue;
      const batch = batchVerdict(scriptCall.words.slice(1), dir, { gates, projectsDir, settingsFile, hostAsk });
      if (batch.allow) continue;
      if (!batch.ask) return batch;
      asked = { allow: false, ask: true, reason: asked ? `${batch.reason}\n${asked.reason}` : batch.reason };
      continue;
    }
    if (scriptCall?.words[0] === "github-write.mjs" && scriptCall.words[1] === "pr-body" && !isDryRunPublish(scriptCall.words)) {
      const refusal = workPackageCheck(scriptCall.words.slice(2), dir, "body edit");
      if (refusal) return refusal;
    }
    if (action.kind === "git-env") {
      gitEnv ??= segment;
      continue;
    }
    if (action.kind === "commit") {
      if (comment) continue;
      const prev = partIndex > 0 && piped ? parts[partIndex - 1].text : "";
      const attribution = commitAttributionRefusal(segment, action.dir, command, { cwd: dir, pipedFrom: prev, read: readMessages });
      if (attribution) return { allow: false, reason: attribution };
      if (!isCommitNoOp(segment, action.dir)) committedRoots.add(repoRootOf(action.dir));
      continue;
    }
    if (action.kind === "push") {
      gitCalls ??= parts.map((part) => (part.comment ? { dir: part.dir, words: [] } : gitCall(part.text, part.dir)));
      const earlier = gitCalls.slice(0, partIndex);
      const committed = committedRoots.size > 0 && committedRoots.has(repoRootOf(action.dir));
      let root;
      const isHere = (call) => repoRootOf(call.dir) === (root ??= repoRootOf(action.dir));
      const refusal = pushRefusal(action.args, action.dir, earlier) ?? (committed && !isDryRunActive(action.args) ? commitRefusal(action.dir, earlier, isHere) : null);
      if (refusal) return { allow: false, reason: refusal };
      if (!committed) {
        const dirty = dirtyTreePush(action.args, action.dir);
        if (dirty) return { allow: false, reason: dirty };
      }
      const risk = action.risk ?? (gitEnv ? `\`${gitEnv.slice(0, 120)}\` sets a GIT_ variable that can change where this push goes` : pushRisk(action.args, action.dir, gates.pushExempt, branchAtPush(action.dir, earlier, isHere)));
      if (risk === UNREAD_SWITCH) rewriteFor(`tedy gate: ${risk}. Run the switch first, then the push as a command of its own; to restore a file, write \`git checkout -- <file>\`.`);
      else if (risk) askFor(`tedy gate: ${risk}, which belongs to the user. Allow it only if the user asked for this push.`);
      const store = passStorePush(action.dir);
      if (store) askFor(store);
      const secrets = pushedSecrets(action.args, action.dir, earlier);
      if (secrets) asked = { allow: false, ask: true, reason: asked ? `${secrets}\n${asked.reason}` : secrets };
      continue;
    }
    if (action.kind === "pr-create") {
      if (gates.draftPrOnly && !isDraft(action.args)) return { allow: false, reason: "tedy gate: open the PR as a draft with `--draft`; the user marks it ready." };
      const refusal = workPackageCheck(action.args, action.dir, "create");
      if (refusal) return refusal;
      const recipe = verifyRecipe(action.dir);
      const head = prHead(action.args);
      const appRun = recipe && appRunFor(action.dir, appRuns, head);
      if (recipe && !appRun) return { allow: false, reason: `tedy gate: this repository has a verify recipe (${recipe}) and ${head === null ? "this branch has no app-run record on a commit under HEAD" : `branch \`${head}\` has no app-run record on a commit under its pushed tip (push it in a call of its own first, and record from a worktree that has \`${head}\` checked out)`}. Do not ask the user. Run the app as the dev skill's shared/app-run.md says and build the evidence with \`--repo <worktree>\`; a locked store or a missing environment file is settled first and is no reason to skip. When the run cannot reach the flow, the change has no runtime surface or the user said to skip the run, record that with \`evidence.mjs none --repo <worktree> --reason <text>\` and say first in the reply that the app was not run and why. Open the PR in the next call, because this gate reads the record before a call runs.` };
      if (appRun?.outcome === "fail") {
        failedRuns.push(`tedy gate: the last app run of \`${appRun.branch}\` had a failed check (${appRun.report}). Fix it and run again first. Ask only when the fix loop of shared/app-run.md has ended: name the branch and this report in the question, recommend the fix, and put the code only in the label of the option that opens the PR.`);
      }
      continue;
    }
    if (action.kind === "github-write" && action.pr && action.verbs.includes("edit")) {
      const tokens = tokenize(segment);
      if (tokens.some((token) => BODY_FLAG.test(token))) {
        const refusal = workPackageCheck(tokens, action.dir, "body edit");
        if (refusal) return refusal;
      }
    }
    if (action.kind === "push-config") {
      askFor(`tedy gate: \`${segment.slice(0, 120)}\` changes where later pushes go, which belongs to the user. Allow it only if the user asked for this change.`);
      continue;
    }
    if (action.kind === "thread-send") {
      askFor(THREAD_SEND_REASON);
      continue;
    }
    if (action.kind === "shared-local") {
      if (action.rewrite) rewriteFor(action.rewrite);
      else askFor(action.ask);
      continue;
    }
    if (action.kind !== "github-write") {
      if (mentionsGhMerge(segment) || (commandTokens(segment)[0] !== "gh" && API_MERGE.test(shellWords(segment)) && /https?:\/\/|graphql/i.test(segment))) askFor(MERGE_REASON);
      continue;
    }
    const owned = ownedGhWrite(segment, dir, projectsDir, trackers);
    if (owned?.deny) return { allow: false, reason: owned.deny };
    if (owned?.ask) askFor(owned.ask);
    if (action.pr && action.verbs.some((verb) => verb === "merge" || verb === "ready" || /^\$|`/.test(verb))) {
      askFor(MERGE_REASON);
      continue;
    }
    if (!gates.ghWrites) {
      if (action.verbs?.includes("api-pr-create")) askFor("tedy gate: opening a PR through `gh api` skips the draft and work-package checks. Use `gh pr create`, or allow this only if the user asked for it.");
      else if (action.unknown) askFor("tedy gate: this `gh` command is not one the gate knows, so it may be an alias that merges or publishes. Allow it only if the user asked for it.");
      continue;
    }
    if (action.pr && action.verbs.length === 1 && action.verbs[0] === "close") {
      const tokens = tokenize(segment);
      if (tokens.some((token) => token === "-c" || /^-c./.test(token) || token.startsWith("--comment"))) askFor("tedy gate: closing this PR also posts a comment under the user's name. Allow it only if the user approved that text.");
      else if (tokens.some((token) => token === "-d" || token === "--delete-branch")) askFor("tedy gate: closing this PR also deletes its branch. Allow it only if the user asked for that.");
      continue;
    }
    if (action.pr && action.verbs.length === 1 && action.verbs[0] === "edit" && editsOnlyBody(tokenize(segment))) continue;
    const retarget = action.pr && action.verbs.length === 1 && action.verbs[0] === "edit" ? retargetOnly(tokenize(segment)) : null;
    if (retarget) {
      askFor(retargetReason(retarget));
      continue;
    }
    if (/\bgh\s+(pr|issue)\s+(merge|close|reopen|ready|edit|lock|unlock)\b/.test(shellWords(segment))) {
      return { allow: false, reason: "tedy gate: each of these belongs to the user: editing a PR's title, labels, reviewers or any field other than its body and base; reopening, locking or unlocking a PR; closing, reopening, editing, locking or unlocking an issue. Tell the user what is ready and let them do it." };
    }
    return { allow: false, reason: "tedy gate: publish to GitHub through github-write.mjs after the user approves the draft. Reading with gh (view, diff, list, GET, GraphQL queries) stays open." };
  }
  if (failedRuns.length) asked = { allow: false, ask: true, reason: [...failedRuns, ...(asked ? [asked.reason] : [])].join("\n") };
  return rewrite ?? asked ?? (note ? { allow: true, note } : { allow: true });
}

function batchVerdict(words, dir, options) {
  const { positional, flags } = parseArgs(words);
  const moves = shownSummary(words, "--moves");
  const shows = moves ?? shownSummary(words);
  const [file] = positional;
  if (shows === null && flags.summary === true) return { allow: true };
  let items;
  try {
    if (!file) throw new Error("no batch file was named");
    items = readBatch(resolve(dir, file));
  } catch (error) {
    return { allow: false, reason: `tedy gate: refused by publish-batch: ${error.message}; nothing was written.` };
  }
  for (const [index, item] of items.entries()) {
    const verdict = evaluate(itemCommand(item), dir, options);
    if (!verdict.allow && !verdict.ask) return { allow: false, reason: `tedy gate: refused by publish-batch: item ${index + 1}: ${verdict.reason}` };
  }
  const summary = batchSummary(items, dir);
  if (moves !== null && !movesAllowed(items, options.gates?.approvals)) return { allow: false, reason: `tedy gate: refused by publish-batch: ${MOVES_REFUSAL}; nothing was written.` };
  if (shows !== summary) return { allow: false, reason: `tedy gate: refused by publish-batch: ${SHOWS_REFUSAL}; nothing was written.` };
  if (moves !== null) return { allow: true };
  return { allow: false, ask: true, reason: summary };
}

function judge(input, tool) {
  const command = input.tool_input?.command ?? "";
  const gates = gateSwitches();
  try {
    let result = CTX_TOOL.test(tool) && publishingSegments(command).length ? { allow: false, reason: CTX_PUBLISH_REASON } : evaluate(command, input.cwd ?? process.cwd(), { gates, settingsFile: CLAUDE_SETTINGS, hostAsk: Boolean(input.agy) });
    if (result.allow || result.ask) {
      const token = trackerToken(input.tool_input, input.cwd ?? process.cwd());
      if (token) result = { allow: false, reason: token };
    }
    if (result.allow || result.ask) result = testExitVerdict(command) ?? result;
    if ((result.allow || result.ask) && gates.publishQuote) {
      const quoted = checkQuoted(input);
      if (quoted && (!quoted.ask || result.allow)) result = { allow: false, ...quoted };
    }
    if (!result.allow) logGate({ hook: "git-gate", decision: result.ask ? "ask" : "deny", tool, command: commandHead(command, input.cwd), cwd: input.cwd, reason: result.reason });
    return result;
  } catch (error) {
    return checkFailed(command, tool, error);
  }
}

const errorText = (error) => (error instanceof Error ? error.message : String(error));

export function testExitVerdict(command, find = maskedTestRun) {
  try {
    const found = find(command, commandTokens);
    return found ? { allow: false, reason: testExitReason(found) } : null;
  } catch (error) {
    logGate({ hook: "git-gate", decision: "allow-on-error", check: "test-exit-status", error: errorText(error) });
    return null;
  }
}

export function checkFailed(command, tool, error) {
  const message = errorText(error);
  let text;
  let publish;
  try {
    text = String(command);
    publish = publishingSegments(text).length > 0;
  } catch (unreadableError) {
    logGate({ hook: "git-gate", decision: "deny", tool, error: `${message}; ${errorText(unreadableError)}` });
    return { allow: false, reason: `tedy gate: could not read this command (${errorText(unreadableError)}), so it is refused unchecked. ${REWRITE}` };
  }
  logGate({ hook: "git-gate", decision: "ask", tool, command: commandHead(text), error: message });
  return { allow: false, ask: true, reason: publish ? `tedy gate: could not check this publish command (${message}). Approve only if you have seen the exact draft.` : `tedy gate: could not check this command (${message}). Allow it only if the user asked for it.` };
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const { inputs, malformed, refused } = bashInputs(input);
  if (refused) {
    logGate({ hook: "git-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, reason: refused });
    deny(refused);
    return;
  }
  if (malformed) {
    const reason = `tedy gate: could not read this context-mode call (${malformed}), so it is refused unchecked. Send shell code as \`code\` with \`language: "shell"\`, or batch commands as a list of \`{ label, command }\`.`;
    logGate({ hook: "git-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, reason });
    deny(reason);
    return;
  }
  const results = inputs.map((item) => judge(item, String(input.tool_name ?? "")));
  const result = results.find((item) => !item.allow && !item.ask) ?? results.find((item) => item.ask);
  if (result?.ask) ask(result.reason);
  else if (result) deny(result.reason);
  else {
    const notes = results.map((item) => item.note).filter(Boolean);
    if (notes.length) {
      logGate({ hook: "git-gate", decision: "allow-unchecked", tool: input.tool_name, cwd: input.cwd, reason: notes.join("\n") });
      addContext(notes.join("\n"));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
