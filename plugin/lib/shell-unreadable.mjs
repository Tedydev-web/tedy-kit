import { basename, isAbsolute, resolve } from "node:path";
import { CTX_TOOL } from "./ctx-tool-patterns.mjs";
import { KIT_PUBLISH_APPLY_VERBS, KIT_PUBLISH_WRITE_VERBS } from "./publish-approval-settings.mjs";
import { INTERPRETER, SHELLS, STDIN_FEED, readsUnreadableCode, redirectLength, scriptOperand, variableScriptArguments, withoutRedirects } from "./shell-program-arguments.mjs";
import { splitSegments, substitutions, tokenize } from "./shell-segments.mjs";
import { trackerWriters } from "./tracker.mjs";

export const DATA_PROGRAMS = new Set(["printf", "echo", "cat", "tee", "mkdir", "cp", "mv", "rm", "touch", "chmod", "cd", "true"]);

export const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
export const WRAPPERS = new Map([
  ["if", []],
  ["then", []],
  ["else", []],
  ["elif", []],
  ["do", []],
  ["while", []],
  ["until", []],
  ["command", []],
  ["exec", ["-a"]],
  ["builtin", []],
  ["nohup", []],
  ["time", ["-f", "-o"]],
  ["timeout", ["-s", "--signal", "-k", "--kill-after"]],
  ["sudo", ["-u", "-g", "-C", "-D", "-h", "-p", "-U", "-r", "-t", "-T"]],
  ["doas", ["-u", "-C"]],
  ["nice", ["-n", "--adjustment"]],
  ["ionice", ["-c", "-n", "-p"]],
  ["stdbuf", ["-i", "-o", "-e"]],
  ["xargs", ["-I", "-n", "-P", "-L", "-d", "-E", "-s", "-a"]],
  ["env", ["-u", "-C", "-S", "--unset", "--chdir", "--split-string"]],
  ["setsid", []],
  ["flock", ["-w", "--timeout", "-E", "--conflict-exit-code"]],
  ["npx", ["-p", "--package"]],
  ["ssh-agent", ["-a", "-E", "-P", "-t"]],
  ["taskset", []],
  ["fakeroot", ["-l", "--lib", "--faked", "-i", "-s", "-b"]],
  ["strace", ["-e", "-o", "-p", "-s", "-u", "-E", "-a", "-b", "-I", "-O", "-S", "-P", "-X"]],
  ["unshare", ["-S", "--setuid", "-G", "--setgid", "-R", "--root", "-w", "--wd"]],
  ["watch", ["-n", "--interval", "-q", "--equexit"]],
  ["chrt", ["-T", "--sched-runtime", "-P", "--sched-period", "-D", "--sched-deadline"]],
  ["parallel", ["-j", "--jobs", "-S", "--sshlogin", "-a", "--arg-file", "-I", "-N", "-n", "--max-args", "--colsep", "-d", "--delimiter", "--joblog", "--results", "--tmpdir", "--env"]],
  ["rtk", ["--format", "--config"]],
]);
const RTK_PASSTHROUGH_VERBS = new Set(["proxy", "bypass", "run"]);
const WRAPPER_ARGUMENTS = new Map([["timeout", 1], ["flock", 1], ["taskset", 1], ["chrt", 1]]);
export const STDIN_WRAPPERS = new Set(["xargs", "parallel"]);
export const SHELL_STRING_WRAPPERS = new Set(["watch", "parallel"]);
export const LOCAL_RUNNERS = new Set(["find", "script", "busybox"]);
const TRACKER_SCRIPTS = trackerWriters().map((adapter) => adapter.cli);
export const KIT_SCRIPTS = ["github-write.mjs", ...TRACKER_SCRIPTS, "figma-comments.mjs", "gdoc-comments.mjs", "doc-comment-file.mjs", "publish-batch.mjs"];
const FIND_EXEC = /^-(?:exec|execdir|ok|okdir)$/;
const SUDO_SHELL = /^(?:-[a-zA-Z]*[si]|--shell|--login)$/;
const EVAL_WORDS = new Set(["eval", "source", ".", "alias", "function"]);
export const NOT_LITERAL = /[$`(*?,{]|^\[(?!\[?$)|.}|[^[]\[/;
export const RUNNERS = new Set(["env", "script", "ssh", "su", "runuser", "sg", "setsid", "flock", "watch", "parallel", "tmux", "screen", "expect", "unbuffer", "at", "batch", "chroot", "systemd-run", "nsenter", "unshare", "firejail", "bwrap"]);
export const MAX_COMMAND = 10_000;
const escapeName = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const scriptVerbs = (table) => Object.entries(table).map(([script, verbs]) => `${escapeName(script)}["']?\\s+(?:${verbs.join("|")})`).join("|");
export const PUBLISH = new RegExp(`(?:${scriptVerbs(KIT_PUBLISH_WRITE_VERBS)})\\b|^(?=[\\s\\S]*--apply\\b)[\\s\\S]*?(?:${scriptVerbs(KIT_PUBLISH_APPLY_VERBS)})\\b|publish-batch\\.mjs["']?\\s[\\s\\S]*?--shows\\b`);
const KIT_WRITER = new RegExp(`(?:${["github-write", ...TRACKER_SCRIPTS.map((script) => escapeName(script.replace(/\.mjs$/, ""))), "figma-comments", "gdoc-comments", "doc-comment-file"].join("|")})\\.mjs`);
export const BATCH_SCRIPT = /publish-batch\.mjs/;
const KIT_VERB = new RegExp(`(?<![\\w-])(?:${[...new Set([...Object.values(KIT_PUBLISH_WRITE_VERBS), ...Object.values(KIT_PUBLISH_APPLY_VERBS)].flat())].join("|")})(?![\\w-])`);
const CTX_CODE_PUBLISH_REASON = "tedy gate: this context-mode code names a kit publish script with a write verb, and code in a language other than shell cannot be verified by the one-way [AP-<8hex>] approval gate, so it would write unguarded. It is refused. Run the publish as a plain Bash command of its own, `node <plugin>/scripts/<script>.mjs <verb> …`, so it passes through the [AP-<8hex>] gate.";
const CTX_LANGUAGES = new Set(["javascript", "typescript", "python", "ruby", "go", "rust", "php", "perl", "r", "elixir", "csharp"]);
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env", "--attr-source"]);
export const CONFIG_VALUE_OPTIONS = new Set(["-f", "--file", "--blob", "--type", "--default", "--comment", "--value"]);
export const CONFIG_READ = /^(?:--get(?:-all|-regexp|-urlmatch)?|-l|--list)$/;
export const CONFIG_WRITE = /^(?:--add|--unset(?:-all)?|--replace-all)$/;
export const CONFIG_SUBCOMMANDS = new Set(["get", "set", "unset", "list", "edit", "rename-section", "remove-section"]);
const GITHUB_PATH = /(^|[\s'"`(=,/])\.github(?=[/'"`\s),]|$)/gi;
const RAW_GITHUB_URL = /https?:\/\/raw\.githubusercontent\.com\/[A-Za-z0-9._~:/?#[\]@!&+,=%-]*/gi;
const SUBPROCESS_CALL = /\b(?:child_process|execSync|execFileSync|spawnSync|execFile|spawn|fork|subprocess|os\.(?:system|popen|exec\w*|spawn\w*)|Bun\.spawn(?:Sync)?|Deno\.Command)\b|(?<!\.)\b(?:system|exec|shell_exec|popen)\s*\(/;
const GUARDED_SUBPROCESS_TARGET = /\b(?:git|aws|ssh|scp|sftp|rsync|kubectl|terraform|ansible(?:-playbook)?|pass|gpg2?)\b/;
const githubInCode = (text) => /\bgh\b|github/i.test(text.replace(RAW_GITHUB_URL, "").replace(GITHUB_PATH, "$1"));
const PRINT_REPO_URL = /^\s*(?:node -e 'console\.log|python3? -c 'print)\("https:\/\/github\.com\/[\w.-]+\/[\w./-]+"\)'\s*$/;
const inlineCodeBlocked = (text) => {
  if (PRINT_REPO_URL.test(text)) return false;
  const cleaned = text.replace(RAW_GITHUB_URL, "").replace(GITHUB_PATH, "$1");
  return /\bgh\b|github/i.test(cleaned) || (SUBPROCESS_CALL.test(cleaned) && GUARDED_SUBPROCESS_TARGET.test(cleaned));
};
export { CTX_TOOL };

export function envRunChildOffset(tokens, start = 0) {
  const head = tokens[start];
  if (!head || tokens.length - start < 4) return -1;
  const prog = basename(head);
  let restOffset = -1;
  if (prog === "tedy" || prog === "tedy.mjs" || prog === "tedy-cli.mjs") {
    restOffset = start + 1;
  } else if ((prog.startsWith("node") || prog === "bun" || prog === "deno") && INTERPRETER.test(prog)) {
    const { script, index } = scriptOperand(prog, tokens.slice(start + 1));
    if (script !== undefined) {
      const base = basename(script);
      if (base === "tedy.mjs" || base === "tedy-cli.mjs") restOffset = start + 1 + index + 1;
    }
  }
  if (restOffset === -1 || tokens[restOffset] !== "env" || tokens[restOffset + 1] !== "run") return -1;
  const split = tokens.indexOf("--", restOffset + 2);
  return split !== -1 && split + 1 < tokens.length ? split + 1 : -1;
}

export function strippedWords(segment, keep = new Set()) {
  const quoted = [];
  const all = tokenize(segment, quoted);
  let at = 0;
  for (;;) {
    for (let skip = 1; skip; at += skip) {
      while (at < all.length && (ENV_ASSIGNMENT.test(all[at]) || /^[({!]+$/.test(all[at]))) at += 1;
      const before = all[at];
      if (at < all.length) all[at] = all[at].replace(/^[({!]+/, "");
      skip = redirectLength(all, at, before !== all[at], quoted);
    }
    const envChild = envRunChildOffset(all, at);
    if (envChild !== -1) {
      at = envChild;
      continue;
    }
    const wrapperName = basename(all[at] ?? "");
    const flags = keep.has(wrapperName) ? undefined : WRAPPERS.get(wrapperName);
    if (!flags) break;
    let positionals = WRAPPER_ARGUMENTS.get(wrapperName) ?? 0;
    at += 1;
    while (at < all.length) {
      if (ENV_ASSIGNMENT.test(all[at])) at += 1;
      else if (redirectLength(all, at, false, quoted)) at += redirectLength(all, at, false, quoted);
      else if (all[at].startsWith("-")) at += flags.includes(all[at]) ? 2 : 1;
      else if (positionals > 0) {
        positionals -= 1;
        at += 1;
      } else break;
    }
    if (wrapperName === "rtk" && at < all.length && RTK_PASSTHROUGH_VERBS.has(all[at])) {
      at += 1;
      while (at < all.length) {
        if (all[at] === "--") {
          at += 1;
          break;
        }
        if (ENV_ASSIGNMENT.test(all[at])) at += 1;
        else if (redirectLength(all, at, false, quoted)) at += redirectLength(all, at, false, quoted);
        else if (all[at].startsWith("-")) at += flags.includes(all[at]) ? 2 : 1;
        else break;
      }
    }
  }
  return { tokens: all.slice(at), quoted: quoted.slice(at), prefixCount: at };
}

export const strippedTokens = (segment, keep) => strippedWords(segment, keep).tokens;

export function commandWords(segment, keep) {
  const { tokens, quoted, prefixCount } = strippedWords(segment, keep);
  return { tokens: tokens.length && tokens[0].includes("/") ? [basename(tokens[0]), ...tokens.slice(1)] : tokens, quoted, prefixCount };
}

export const commandTokens = (segment, keep) => commandWords(segment, keep).tokens;

export function kitScriptCall(segment) {
  const { tokens: rawTokens, quoted } = strippedWords(segment);
  const headProgram = basename(rawTokens[0] ?? "");
  if (!KIT_SCRIPTS.includes(headProgram) && !INTERPRETER.test(headProgram)) return null;
  const all = tokenize(segment);
  const tokens = withoutRedirects(rawTokens, quoted);
  const [word = "", ...args] = tokens;
  const program = basename(word);
  const viaXargs = all.slice(0, all.length - rawTokens.length).some((token) => basename(token) === "xargs");
  if (KIT_SCRIPTS.includes(program)) return { words: [program, ...args], viaXargs };
  if (!INTERPRETER.test(program)) return null;
  const { script, index } = scriptOperand(program, args);
  return script !== undefined && KIT_SCRIPTS.includes(basename(script)) ? { words: [basename(script), ...args.slice(index + 1)], viaXargs } : null;
}

export function dataOnlySegment(segment) {
  if (substitutions(segment)?.length !== 0) return false;
  const [word, ...args] = tokenize(segment);
  if (word === "printf") return !args.some((arg) => arg.startsWith("-v"));
  return DATA_PROGRAMS.has(word);
}

export const dataOnlyCommand = (command) => splitSegments(command, false).every(dataOnlySegment);

export function gitOptions(args, cwd) {
  let dir = cwd;
  let configEnv = false;
  const config = [];
  const options = [];
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) {
    const option = args[index];
    const separate = GIT_VALUE_OPTIONS.has(option);
    const value = separate ? args[index + 1] : undefined;
    const gitDir = option === "--git-dir" ? value : option.match(/^--git-dir=([\s\S]*)$/)?.[1];
    if (option === "-C") dir = resolve(dir, value ?? ".");
    if (gitDir !== undefined) dir = resolve(dir, gitDir);
    if (option === "-c") config.push(value ?? "");
    options.push({ option, value });
    if (/^--config-env/.test(option)) configEnv = true;
    index += separate ? 2 : 1;
  }
  return { dir, config, configEnv, options, index };
}

export function configReads(words) {
  const positionals = [];
  let read = false;
  for (let at = 0; at < words.length; at += 1) {
    if (CONFIG_VALUE_OPTIONS.has(words[at])) at += 1;
    else if (CONFIG_READ.test(words[at])) read = true;
    else if (CONFIG_WRITE.test(words[at]) || /^(?:-e|--edit|--rename-section|--remove-section)$/.test(words[at])) return false;
    else if (!words[at].startsWith("-")) positionals.push(words[at]);
  }
  if (CONFIG_SUBCOMMANDS.has(positionals[0])) return positionals[0] === "get" || positionals[0] === "list";
  return read || positionals.length <= 1;
}

const SUBSCRIPT_CMD = /^[A-Za-z_]\w*\[[^\]\n]*(?:\$\(|`)/;
const ASSIGN_LHS_SUBSCRIPT = /^[A-Za-z_]\w*\[[^\]\n]*(?:\$\(|`)/;
const ANY_CMD_SUB = /\$\(|`/;
const SUBSCRIPT_VAR_BUILTINS = new Set(["unset", "mapfile", "readarray", "declare", "typeset", "local", "export", "readonly"]);
const READ_VALUE_FLAGS = new Set(["-p", "-d", "-n", "-N", "-t", "-u", "-i"]);

export function hasSubscriptCommandExec(program, args) {
  if (program === "let" || program.startsWith("((")) return ANY_CMD_SUB.test(program) || args.some((a) => ANY_CMD_SUB.test(a));
  if (program === "mapfile" || program === "readarray") {
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "-C" && args[i + 1]) return true;
      if (/^-C.+/.test(args[i])) return true;
    }
  }
  if (program === "wait") {
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "-p" && SUBSCRIPT_CMD.test(args[i + 1] ?? "")) return true;
    }
    return false;
  }
  if (program === "printf") {
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === "-v") return SUBSCRIPT_CMD.test(args[i + 1] ?? "");
      if (/^-[A-Za-z]*v$/.test(args[i])) return SUBSCRIPT_CMD.test(args[i + 1] ?? "");
    }
    return false;
  }
  if (program === "read") {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i];
      if (a === "--") return args.slice(i + 1).some((v) => SUBSCRIPT_CMD.test(v));
      if (READ_VALUE_FLAGS.has(a)) {
        i += 1;
        continue;
      }
      if (a.startsWith("-")) continue;
      if (SUBSCRIPT_CMD.test(a)) return true;
    }
    return false;
  }
  if (SUBSCRIPT_VAR_BUILTINS.has(program)) {
    const intFlag = args.some((a) => /^-[A-Za-z]*i/.test(a));
    return args.some((a) => {
      if (a.startsWith("-")) return false;
      const eq = a.indexOf("=");
      const lhs = eq === -1 ? a : a.slice(0, eq);
      return ASSIGN_LHS_SUBSCRIPT.test(lhs) || (intFlag && eq !== -1 && ANY_CMD_SUB.test(a.slice(eq + 1)));
    });
  }
  if (program === "test" || program === "[") {
    for (let i = 0; i < args.length; i += 1) {
      if ((args[i] === "-v" || args[i] === "-R") && SUBSCRIPT_CMD.test(args[i + 1] ?? "")) return true;
    }
    return false;
  }
  if (program === "[[") {
    const arithCmp = args.some((a) => /^-(?:eq|ne|lt|le|gt|ge)$/.test(a));
    return args.some((a) => SUBSCRIPT_CMD.test(a) || (arithCmp && ANY_CMD_SUB.test(a)));
  }
  return false;
}

const PROMPT_VAR_TARGET_RE = /^(?:PS[0124]|PROMPT_COMMAND)(?:\[[^\]]*\])?$/;
const PROMPT_VAR_ASSIGN_TOK_RE = /^(?:PS[0124]|PROMPT_COMMAND)(?:\[[^\]]*\])?\+?=/;
const PROMPT_DECL_BUILTINS = new Set(["export", "declare", "typeset", "local", "readonly"]);
const PROMPT_MAPFILE_VALUE_FLAGS = new Set(["-d", "-n", "-O", "-s", "-u", "-C", "-c"]);
const PROMPT_PREFIX_WRAPPERS = new Set(["env", "command", "builtin", "nohup", "time"]);

function decodeAnsiCQuotes(text) {
  if (!text.includes("$'")) return text;
  return text.replace(/\$'((?:\\.|[^'\\])*)'/g, (_, body) =>
    body
      .replace(/\\U([0-9a-fA-F]{1,8})/g, (__, hex) => {
        const cp = parseInt(hex, 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      })
      .replace(/\\u([0-9a-fA-F]{1,4})/g, (__, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\x([0-9a-fA-F]{1,2})/g, (__, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\([0-7]{1,3})/g, (__, oct) => String.fromCharCode(parseInt(oct, 8))),
  );
}

function hasExpandableAtP(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "$" && text[i + 1] === "{") {
      let depth = 1;
      let innerSingle = false;
      let j = i + 2;
      for (; j < text.length && depth > 0; j += 1) {
        const c = text[j];
        if (innerSingle) {
          if (c === "'") innerSingle = false;
          continue;
        }
        if (c === "\\") {
          j += 1;
          continue;
        }
        if (c === "'") {
          innerSingle = true;
          continue;
        }
        if (c === "$" && text[j + 1] === "{") {
          depth += 1;
          j += 1;
          continue;
        }
        if (c === "}") {
          depth -= 1;
          continue;
        }
        if (depth === 1 && c === "@" && text[j + 1] === "P") {
          const after = text[j + 2] ?? "";
          if (!after || !/[A-Za-z0-9_]/.test(after)) return true;
        }
      }
      i = j - 1;
    }
  }
  return false;
}

function segmentSetsPromptVar(seg) {
  const tokens = tokenize(seg);
  if (!tokens.length) return false;
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (PROMPT_VAR_ASSIGN_TOK_RE.test(tok)) return true;
    if (ENV_ASSIGNMENT.test(tok) || /^[({!]+$/.test(tok)) {
      i += 1;
      continue;
    }
    const base = basename(tok);
    if (PROMPT_PREFIX_WRAPPERS.has(base)) {
      i += 1;
      while (i < tokens.length && tokens[i].startsWith("-")) {
        if (base === "env" && (tokens[i] === "-u" || tokens[i] === "-C" || tokens[i] === "-S")) i += 2;
        else i += 1;
      }
      continue;
    }
    break;
  }
  if (i >= tokens.length) return false;
  const cmd = basename(tokens[i]);
  const args = tokens.slice(i + 1);
  if (PROMPT_DECL_BUILTINS.has(cmd)) {
    const isNameref = args.some((a) => /^-[A-Za-z]*n/.test(a));
    for (const arg of args) {
      if (arg === "--" || arg.startsWith("-")) continue;
      if (PROMPT_VAR_ASSIGN_TOK_RE.test(arg) || PROMPT_VAR_TARGET_RE.test(arg)) return true;
      if (isNameref) {
        const eq = arg.indexOf("=");
        if (eq !== -1 && PROMPT_VAR_TARGET_RE.test(arg.slice(eq + 1))) return true;
      }
    }
    return false;
  }
  if (cmd === "printf") {
    for (let j = 0; j < args.length; j += 1) {
      const arg = args[j];
      if (arg === "--") break;
      if (/^-[A-Za-z]*v/.test(arg)) {
        const glued = arg.replace(/^-[A-Za-z]*v/, "");
        const target = glued || (args[j + 1] ?? "");
        if (PROMPT_VAR_TARGET_RE.test(target)) return true;
        if (!glued) j += 1;
      }
    }
    return false;
  }
  if (cmd === "read") {
    for (let j = 0; j < args.length; j += 1) {
      const arg = args[j];
      if (arg === "--") continue;
      if (READ_VALUE_FLAGS.has(arg)) {
        j += 1;
        continue;
      }
      if (arg.startsWith("-")) continue;
      if (PROMPT_VAR_TARGET_RE.test(arg)) return true;
    }
    return false;
  }
  if (cmd === "mapfile" || cmd === "readarray") {
    for (let j = 0; j < args.length; j += 1) {
      const arg = args[j];
      if (arg === "--") continue;
      if (PROMPT_MAPFILE_VALUE_FLAGS.has(arg)) {
        j += 1;
        continue;
      }
      if (arg.startsWith("-")) continue;
      if (PROMPT_VAR_TARGET_RE.test(arg)) return true;
    }
    return false;
  }
  return false;
}

export function hasPromptStringExpansion(segment) {
  const raw = String(segment ?? "");
  if (!raw) return false;
  const joined = raw.replace(/\\\r?\n/g, "");
  if (hasExpandableAtP(joined)) return true;
  if (joined.includes("$'")) {
    const decoded = decodeAnsiCQuotes(joined);
    if (decoded !== joined && (hasExpandableAtP(decoded) || /(?:\$\{[^}]*@P\b|(?:^|[\s;|&(])(?:PS[0124]|PROMPT_COMMAND)(?:\[[^\]]*\])?\+?=)/.test(decoded))) {
      return true;
    }
  }
  for (const part of splitSegments(joined)) {
    if (segmentSetsPromptVar(part)) return true;
  }
  return false;
}

const shortToken = (value) => String(value ?? "").replace(/[\r\n]+/g, " ").slice(0, 40);
const dynamicWord = (word) => /^\$[A-Za-z_]\w{0,38}$/.test(word) ? ` "${word}"` : "";

export function unreadableCause(segment, piped = false) {
  if (/^\s*\(\([\s\S]*(?:\$\(|`)/.test(segment)) return "arithmetic command evaluates a command substitution";
  if (hasPromptStringExpansion(segment)) return "prompt-string expansion (@P or PS0/PS1/PS2/PS4/PROMPT_COMMAND)";
  const stripped = strippedWords(segment);
  const tokens = stripped.tokens;
  const [word = "", ...args] = tokens;
  if (EVAL_WORDS.has(word)) return `builtin "${shortToken(word)}" evaluates dynamic shell code`;
  if (NOT_LITERAL.test(word)) return `command word${dynamicWord(word)} is built at run time`;
  const program = basename(word);
  if (hasSubscriptCommandExec(program, args) && !(PUBLISH.test(segment) && !/\b(?:git|gh|aws|ssh|scp|rsync|kubectl|terraform|rm)\b/.test(segment))) return "array subscript or arithmetic evaluates a command substitution";
  if (/\$'[^']*\\/.test(segment)) return "ANSI-C escape ($'...') can hide command names";
  const rawQuoted = [];
  const raw = tokenize(segment, rawQuoted);
  const leadingStdin = raw.slice(0, raw.length - tokens.length).some((tok, idx) => !rawQuoted[idx] && STDIN_FEED.test(tok));
  const runnerWithGh = raw.find((token, index) => RUNNERS.has(basename(token)) && raw.slice(index + 1).some((arg) => /\s/.test(arg) && githubInCode(arg)));
  if (runnerWithGh) return `runner "${shortToken(basename(runnerWithGh))}" wraps an argument mentioning gh/GitHub`;
  const carries = (token) => token.split(/\s+/).some((part) => ["git", "gh"].includes(basename(part)) || SHELLS.has(basename(part)) || INTERPRETER.test(basename(part)));
  if (LOCAL_RUNNERS.has(program) && (program !== "find" || args.some((arg) => FIND_EXEC.test(arg))) && args.some(carries)) return `runner "${shortToken(program)}" executes a nested shell, git, gh, or interpreter`;
  if (raw.some((token, index) => basename(token) === "flock" && raw.slice(index + 1).some((arg) => arg === "-c" || /^--command(=|$)/.test(arg)))) return "flock -c runs an opaque command string";
  if ((!word || /^\d*[<>]/.test(word)) && raw.some((token, index) => ["sudo", "doas"].includes(basename(token)) && raw.slice(index + 1).some((arg) => SUDO_SHELL.test(arg)))) return "sudo/doas starts an interactive shell";
  if (SHELLS.has(program)) {
    return args.some((arg) => /^-[a-zA-Z]*[cs]/.test(arg) || arg === "<<<" || arg === "<") || readsUnreadableCode(program, args, piped || leadingStdin)
      ? `shell "${shortToken(program)}" runs code from -c/-s, stdin, heredoc, or pipe`
      : null;
  }
  if (INTERPRETER.test(program) && readsUnreadableCode(program, args, piped || leadingStdin)) return `interpreter "${shortToken(program)}" reads code from stdin, heredoc, or pipe`;
  const variable = INTERPRETER.test(program) ? variableScriptArguments(program, args) : null;
  if (variable?.some((_, at) => KIT_SCRIPTS.some((name) => PUBLISH.test(`${name} ${variable.slice(at).join(" ")}`)))) return `interpreter "${shortToken(program)}" builds a publish script path dynamically`;
  if (INTERPRETER.test(program) && scriptOperand(program, args).inline && !args.some((arg) => arg === "--test" || arg === "--run") && inlineCodeBlocked(segment)) return `inline "${shortToken(program)}" code mentions gh/GitHub or spawns a guarded CLI`;
  if (program === "git") {
    const cleanArgs = withoutRedirects(args, stripped.quoted.slice(1));
    const { config, configEnv, index } = gitOptions(cleanArgs, "/");
    if (NOT_LITERAL.test(cleanArgs[index] ?? "")) return `git subcommand${dynamicWord(cleanArgs[index])} is built at run time`;
    if (configEnv || config.some((entry) => /^(alias|core)\./i.test(entry))) return "git -c alias/core or --config-env overrides what git runs";
    if (cleanArgs[index] === "config" && cleanArgs.slice(index + 1).some((arg) => /^(alias|core)\./i.test(arg)) && !configReads(cleanArgs.slice(index + 1))) return "git config modifies alias/core";
  }
  return null;
}

export const unreadable = (segment, piped = false) => Boolean(unreadableCause(segment, piped));

function batchCommands(commands) {
  let list = commands;
  if (typeof list === "string") {
    if (!list.trim()) return null;
    try {
      list = JSON.parse(list);
    } catch {
      list = [list];
    }
    if (!Array.isArray(list)) list = [commands];
  }
  if (!Array.isArray(list) || !list.length) return null;
  const read = list.map((item) => (typeof item === "string" ? item : item?.command));
  return read.every((command) => typeof command === "string") ? read : null;
}

export function bashInputs(input) {
  if (input.tool_name === "Monitor") return { inputs: [{ ...input, tool_name: "Bash" }] };
  const tool = String(input.tool_name ?? "").match(CTX_TOOL)?.[1];
  if (!tool) return { inputs: [input] };
  const toolInput = input.tool_input;
  if (!toolInput || typeof toolInput !== "object") return { malformed: "no tool input" };
  const own = tool === "execute_file" ? undefined : toolInput.cwd;
  if (own !== undefined && typeof own !== "string") return { malformed: "`cwd` is not a string" };
  if (own !== undefined && !isAbsolute(own)) return { malformed: "`cwd` is relative, and context-mode resolves it against its own install directory, which the gate cannot see; pass an absolute `cwd`" };
  const cwd = own ?? process.env.CLAUDE_PROJECT_DIR ?? input.agy?.workspacePaths?.[0] ?? input.cwd;
  const shell = (command) => ({ ...input, tool_name: "Bash", cwd, tool_input: { command } });
  if (tool === "batch_execute" || tool === "batch") {
    const commands = batchCommands(toolInput.commands);
    return commands ? { inputs: commands.map(shell) } : { malformed: "`commands` is not a non-empty list of commands" };
  }
  if (typeof toolInput.language !== "string" || typeof toolInput.code !== "string") return { malformed: "`language` or `code` is not a string" };
  if (toolInput.language === "shell") return { inputs: [shell(toolInput.code)] };
  if ((KIT_WRITER.test(toolInput.code) && KIT_VERB.test(toolInput.code)) || BATCH_SCRIPT.test(toolInput.code)) return { refused: CTX_CODE_PUBLISH_REASON };
  if (CTX_LANGUAGES.has(toolInput.language)) return { inputs: [] };
  return { malformed: `language \`${toolInput.language.slice(0, 40)}\` is not one the gate knows` };
}
