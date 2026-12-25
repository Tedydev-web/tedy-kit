import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CLI_CAPABILITIES, REVIEWER_READ_SCRIPTS, isTrustedScriptPath, real } from "../lib/cli-registry.mjs";
import { commandHead, head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { OPTION_NAME_START, READ_FLAGS, shellBuiltWord, unlistedFindTest, unlistedFlag } from "../lib/read-only-flags.mjs";
import { expandHome, scanParts, substitutions, tokenize } from "../lib/shell-segments.mjs";
import { hasPromptStringExpansion, hasSubscriptCommandExec } from "../lib/shell-unreadable.mjs";

const REVIEWER = "tedy:reviewer";
const SCRIPTS_DIR = real(fileURLToPath(new URL("../scripts", import.meta.url)));
const PLAIN_READS = new Set(["rg", "grep", "egrep", "fgrep", "fd", "find", "ls", "cat", "head", "tail", "wc", "sort", "uniq", "cut", "tr", "nl", "file", "stat", "diff", "comm", "jq", "basename", "dirname", "realpath", "pwd", "echo", "printf", "true", "test", "which", "date", "tree", "sed", "base64"]);
const GIT_READS = new Set(["blame", "log", "show", "diff", "grep", "ls-files", "ls-tree", "rev-parse", "merge-base", "cat-file", "status", "rev-list", "describe", "shortlog", "show-ref", "name-rev", "for-each-ref", "diff-tree", "check-ignore"]);
const GH_READS = { pr: ["view", "diff", "list", "checks", "status"], issue: ["view", "list"], repo: ["view"], search: ["code", "prs", "issues", "commits", "repos"], run: ["view", "list"] };
const GREP_CONFIG_FLAG = /^--(?:config|filter|pager|save-config|view)(?:=|$)/;
const FD_EXEC_FLAG = /^(?:-[A-Za-z0-9]*[xX]|--exec(?:-batch)?(?:=|$))/;
const SED_RANGE = /^(\d+|\$)(,(\d+|\$))?p$/;
const isSedPrintRanges = (script) => Boolean(script) && script.split(";").every((part) => SED_RANGE.test(part));
const GLOB_SAFE = new Set(["ls", "cat", "head", "tail", "wc", "cut", "tr", "nl", "stat", "diff", "comm", "jq", "basename", "dirname", "realpath", "pwd", "echo", "true", "which", "grep", "egrep", "fgrep", "cd", "pushd", "popd"]);
const SOURCE_GLOB = /^\*\.(?:[cm]?[jt]sx?|json|html|css|md|txt|ya?ml)$/;
const EVALUATES_NAMES = new Set(["test", "printf"]);
const COPIES_STREAM = /^(?:\d*|&)>>?&[12]$/;
const SHELL_LOOPS = new Set(["for", "while", "until", "select"]);
const NETWORK = new Set(["curl"]);
const INSTEAD = "Use git log/show/diff/blame/grep, rg, grep, cat, head, sed -n 'N,Mp', find without -exec, gh pr view/diff or gh api GET, or the kit's read scripts, and report what you could not check instead.";

export const isReviewer = (input) => (input.tool_name === "Bash" || input.tool_name === "Monitor") && input.agent_type === REVIEWER;

const refuse = (segment, why) => ({ decision: "deny", why, reason: `tedy reviewer gate: the reviewer is read-only, so "${segment}" is refused (${why}). ${INSTEAD}` });

function redirectProblem(tokens, quoted, literalFrom) {
  const args = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (quoted[index]) {
      args.push(tokens[index]);
      continue;
    }
    if (/^\d*<>/.test(tokens[index])) return { args, problem: "<> opens a file for writing; read it with < or name it as an argument" };
    const match = tokens[index].match(/^(\d*|&)(>>?)(.*)$/);
    if (!match) {
      args.push(tokens[index]);
      continue;
    }
    const target = match[3] || tokens[(index += 1)];
    if (target !== "/dev/null" && !(literalFrom[index] === Infinity && COPIES_STREAM.test(tokens[index]))) return { args, problem: "it writes to a file; drop the redirect (or use 2>/dev/null) and pipe to head, tail, or rg instead" };
  }
  return { args, problem: null };
}

function listProblem(program, args) {
  const flag = READ_FLAGS[program] ? unlistedFlag(args, READ_FLAGS[program]) : null;
  if (flag === null) return null;
  if (!flag.startsWith("-")) return `${program} writes to its second file; pipe into ${program} without a file name`;
  return `${flag} is not on the reviewer's list of ${program} read flags; some ${program} flags run a program or write a file, so spell a read flag in full or drop it`;
}

function plainProblem(word, args) {
  if (word === "printf" && args[0]?.startsWith("-v")) return "printf -v sets a variable, and PATH or HOME decides what the next command runs";
  if (hasSubscriptCommandExec(word, args)) return "array subscript or arithmetic evaluates a command substitution";
  const unlisted = listProblem(word, args);
  if (unlisted) return unlisted;
  const test = word === "find" ? unlistedFindTest(args) : undefined;
  if (test) return `find ${test} is not on the reviewer's list of find tests; -exec, -delete, -rm and -fprint change files or run a program`;
  if (/grep$/.test(word) && args.some((arg) => GREP_CONFIG_FLAG.test(arg))) return "that grep option runs a program or writes a file";
  if (word === "fd" && args.some((arg) => FD_EXEC_FLAG.test(arg))) return "fd --exec runs a program";
  if (word === "sed") {
    const flags = args.filter((arg) => arg.startsWith("-"));
    const scripts = args.filter((arg) => !arg.startsWith("-"));
    if (!flags.includes("-n") || flags.some((arg) => !["-n", "-E", "-r"].includes(arg)) || !isSedPrintRanges(scripts[0] ?? "")) return "only sed -n 'N,Mp' reads are allowed; use Read with offset/limit or sed -n 'N,Mp' <file> instead";
  }
  return null;
}

const SAFE_FETCH_FLAGS = new Set(["-q", "--quiet", "--tags", "--no-tags", "-p", "--prune"]);

function safeGitFetch(args) {
  const positionals = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--depth") {
      if (!/^\d+$/.test(args[index + 1] ?? "")) return false;
      index += 1;
      continue;
    }
    if (/^--depth=\d+$/.test(arg) || SAFE_FETCH_FLAGS.has(arg)) continue;
    if (arg.startsWith("-")) return false;
    positionals.push(arg);
  }
  if (!positionals.length) return true;
  const [remote, ...refspecs] = positionals;
  if (!/^[A-Za-z0-9._-]+$/.test(remote)) return false;
  return refspecs.every((spec) => !spec.startsWith("+") && !spec.includes(":") && !spec.includes("://") && !spec.includes("@"));
}

const TAG_LIST_REQUIRED_VALUE = new Set(["--sort", "--format"]);
const TAG_LIST_OPTIONAL_VALUE = new Set(["--contains", "--no-contains", "--merged", "--no-merged", "--points-at"]);
const TAG_LIST_NO_VALUE = new Set(["-i", "--ignore-case"]);

function safeGitTagList(args) {
  let hasListFlag = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "-l" || arg === "--list") {
      hasListFlag = true;
      continue;
    }
    if (/^--(?:sort|format|contains|no-contains|merged|no-merged|points-at)=/.test(arg)) continue;
    if (TAG_LIST_REQUIRED_VALUE.has(arg)) {
      if (!args[i + 1] || args[i + 1].startsWith("-")) return false;
      i += 1;
      continue;
    }
    if (TAG_LIST_OPTIONAL_VALUE.has(arg)) {
      if (args[i + 1] && !args[i + 1].startsWith("-")) i += 1;
      continue;
    }
    if (TAG_LIST_NO_VALUE.has(arg) || /^-n\d*$/.test(arg)) continue;
    if (arg.startsWith("-")) return false;
  }
  return hasListFlag;
}

const REMOTE_NAME = /^[A-Za-z0-9._-]+$/;
const WORKTREE_LIST_FLAGS = new Set(["--porcelain", "-v", "--verbose", "-z"]);

function safeGitRemote(args) {
  if (!args.length) return true;
  if (args.every((arg) => arg === "-v" || arg === "--verbose")) return true;
  if (args[0] === "get-url") {
    const positionals = [];
    for (let i = 1; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === "--push" || arg === "--all") continue;
      if (arg.startsWith("-")) return false;
      positionals.push(arg);
    }
    return positionals.length === 1 && REMOTE_NAME.test(positionals[0]);
  }
  return false;
}

export function gitVerdict(segment, args) {
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) {
    if (args[at] === "-C") {
      if (!args[at + 1]) return refuse(segment, "git -C takes a directory");
      at += 2;
    } else if (["--no-pager", "-P", "--no-optional-locks"].includes(args[at])) at += 1;
    else return refuse(segment, `git option ${args[at]} can change what git runs`);
  }
  const [sub, ...rest] = args.slice(at);
  if (sub === "fetch") return safeGitFetch(rest) ? { decision: "allow" } : refuse(segment, "only plain git fetch from a named remote without a destination refspec is allowed");
  if (sub === "branch" && rest.length === 1 && rest[0] === "--show-current") return { decision: "allow" };
  if (sub === "tag") return safeGitTagList(rest) ? { decision: "allow" } : refuse(segment, "only read-only git tag -l/--list is allowed");
  if (sub === "remote") return safeGitRemote(rest) ? { decision: "allow" } : refuse(segment, "only read-only git remote (-v/--verbose or get-url) is allowed");
  if (sub === "worktree") return rest[0] === "list" && rest.slice(1).every((arg) => WORKTREE_LIST_FLAGS.has(arg)) ? { decision: "allow" } : refuse(segment, "only read-only git worktree list is allowed");
  if (sub === "sparse-checkout") return rest.length === 1 && rest[0] === "list" ? { decision: "allow" } : refuse(segment, "only read-only git sparse-checkout list is allowed");
  if (!GIT_READS.has(sub)) return refuse(segment, `git ${sub ?? ""} is not a read`);
  const unlisted = listProblem(`git ${sub}`, rest);
  if (unlisted) return refuse(segment, unlisted);
  if (
    rest.some(
      (arg) =>
        arg.startsWith("--output") ||
        /^--(?:ext|textc)/.test(arg) ||
        arg.startsWith("-O") ||
        arg.startsWith("--exec") ||
        arg.startsWith("--upload-pack") ||
        arg.startsWith("--config-env"),
    )
  ) {
    return refuse(segment, "that option writes a file or runs a program");
  }
  return { decision: "allow" };
}

function withoutGhRepo(args) {
  const kept = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "-R" || args[index] === "--repo") {
      if (!args[index + 1]) return null;
      index += 1;
    } else if (!/^(-R.+|--repo=.+)$/.test(args[index])) kept.push(args[index]);
  }
  return kept;
}

export function ghVerdict(segment, args) {
  const cleaned = withoutGhRepo(args);
  if (!cleaned) return refuse(segment, "gh -R/--repo takes a repository");
  const [group, action, ...rest] = cleaned;
  if (group === "api") {
    const all = [action, ...rest];
    if (all.some((arg) => /^\/?graphql\/?$/i.test(arg ?? ""))) return refuse(segment, "gh api graphql can mutate");
    for (let index = 0; index < all.length; index += 1) {
      const arg = (all[index] ?? "").replace(/^-i+(?=[A-Za-z])/, "-");
      const method = arg === "-X" || arg === "--method" ? all[index + 1] : arg.match(/^(?:-X|--method=)(.+)$/)?.[1];
      if (method !== undefined && method.toUpperCase() !== "GET") return refuse(segment, `gh api ${method} writes`);
      if (/^-[fF]/.test(arg) || /^--(field|raw-field|input)\b/.test(arg)) return refuse(segment, "gh api with fields sends a request body");
    }
    return { decision: "allow" };
  }
  return GH_READS[group]?.includes(action) ? { decision: "allow" } : refuse(segment, `gh ${group ?? ""} ${action ?? ""} is not a read`);
}

function nodeVerdict(segment, args, cwd, example) {
  if (args.length === 1 && (args[0] === "-v" || args[0] === "--version")) return { decision: "allow" };
  const [script, sub, ...rest] = args;
  if (!script || script.startsWith("-")) return refuse(segment, "node runs code");
  const path = example ? script : real(resolve(cwd, expandHome(script)));
  const trusted = example ? dirname(path) === "/plugin/scripts" : dirname(path) === SCRIPTS_DIR || isTrustedScriptPath(path, { cwd, allowWorktreeCandidates: false });
  const candidateName = basename(path);
  if (!trusted && REVIEWER_READ_SCRIPTS[candidateName]?.includes(sub)) {
    return refuse(segment, `${candidateName} must run from the live plugin (${join(SCRIPTS_DIR, candidateName)}) rather than a worktree copy`);
  }
  const name = trusted ? candidateName : null;
  if (!name || !REVIEWER_READ_SCRIPTS[name]?.includes(sub)) {
    return refuse(segment, "only the kit's read scripts (project-map resolve, prd-section find, figma-read text, review-calibration match, kb-search search, domain-check scan) may run");
  }
  const cap = CLI_CAPABILITIES[name];
  if (
    cap?.forbidReadFlags?.some((flag) => rest.some((arg) => arg === flag || arg.startsWith(`${flag}=`))) ||
    (typeof cap?.reviewerPredicate === "function" && !cap.reviewerPredicate(rest))
  ) {
    return refuse(segment, `${name} forbids --repo or out-of-cwd flags in reviewer mode; run \`cd <worktree> && node ...\` from inside the worktree without --repo`);
  }
  return { decision: "allow" };
}

function globCanAct(program, before, glob) {
  if (EVALUATES_NAMES.has(program)) return !before.startsWith("./");
  if (GLOB_SAFE.has(program) || !OPTION_NAME_START.test(before)) return false;
  return !(program === "rg" && SOURCE_GLOB.test(glob()));
}

function segmentVerdict(segment, cwd, example) {
  const quoted = [];
  const literalFrom = [];
  const tokens = tokenize(segment, quoted, literalFrom);
  if (!tokens.length) return { decision: "allow" };
  const { args: words, problem } = redirectProblem(tokens, quoted, literalFrom);
  if (problem) return refuse(segment, problem);
  const [word, ...args] = words;
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) return refuse(segment, "an environment assignment can change what a program runs; inline literal paths, refs, and flags directly without NAME=value");
  if (SHELL_LOOPS.has(word)) return refuse(segment, `${word} loops are not allowed; pass multiple paths directly to rg, git diff, head, or Read instead`);
  if (word === "tee") return refuse(segment, "tee writes to a file; omit tee and pipe directly to head, tail, or rg instead");
  const built = shellBuiltWord(segment, (before, glob) => globCanAct(word, before, glob));
  if (built) return refuse(segment, `the shell expands ${built}, and the result could be an option; write the value out, put a pattern in single quotes, or start a glob with ./`);
  if (word === "cd") return { decision: "allow", nextDir: resolve(cwd, expandHome(args.filter((arg) => arg !== "--").find((arg) => !/^-[LPe@]+$/.test(arg)) ?? "~")) };
  if (["pushd", "popd"].includes(word)) return { decision: "allow" };
  if (word === "git") return gitVerdict(segment, args);
  if (word === "gh") return ghVerdict(segment, args);
  if (word === "node") return nodeVerdict(segment, args, cwd, example);
  if (NETWORK.has(word)) return refuse(segment, "curl reaches the network while the reviewer reads untrusted PR text");
  if (!PLAIN_READS.has(word)) return refuse(segment, `${word} is not on the reviewer's read list`);
  const why = plainProblem(word, args);
  return why ? refuse(segment, why) : { decision: "allow" };
}

export function reviewerVerdict(command, cwd) {
  return reviewCommand(command, cwd, false);
}

export function reviewerExampleVerdict(command) {
  return reviewCommand(command, "/worktree", true);
}

function reviewCommand(command, cwd, example) {
  const { parts, unclosed } = scanParts(command, false);
  if (unclosed) return refuse(command, "a quote, a substitution or an expansion never closes, or the shell's reading is unclear: a # or a << inside parentheses or square brackets, a heredoc tag that is not one plain or quoted word, or a backtick inside a backtick pair");
  if ([command, ...parts.map((part) => part.text)].some((text) => substitutions(text)?.length !== 0)) return refuse(command, "a command substitution hides what runs; run the lookup first, then pass its literal output in a plain command");
  if ([command, ...parts.map((part) => part.text)].some((text) => hasPromptStringExpansion(text))) return refuse(command, "prompt-string expansion (@P or PS0/PS1/PS2/PS4/PROMPT_COMMAND) evaluates hidden commands");
  let asked = null;
  let dir = cwd;
  for (const { text, comment, piped } of parts) {
    if (comment) continue;
    const verdict = segmentVerdict(text.trim(), dir, example);
    if (verdict.decision === "deny") return verdict;
    if (verdict.decision === "ask") asked ??= verdict;
    if (verdict.nextDir && !piped) dir = verdict.nextDir;
  }
  return asked ?? { decision: "allow" };
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  if (!isReviewer(input)) return;
  const command = input.tool_input?.command ?? "";
  try {
    const verdict = reviewerVerdict(command, input.cwd ?? process.cwd());
    logGate({ hook: "reviewer-gate", decision: verdict.decision, agent: input.agent_id, ...(verdict.decision === "allow" ? { command: head(command) } : { command: commandHead(command, input.cwd), reason: head(verdict.why ?? verdict.reason) }) });
    if (verdict.decision === "deny") deny(verdict.reason);
    if (verdict.decision === "ask") ask(verdict.reason);
  } catch (error) {
    logGate({ hook: "reviewer-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy reviewer gate: could not read this command (${error.message}), so the read-only reviewer may not run it. ${INSTEAD}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
