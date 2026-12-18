import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { boundedGlobMatch } from "./bounded-glob.mjs";
import { inside, real, realDeep, worktreeMainRepo } from "./cli-registry.mjs";
import { INTERPRETER, SHELLS, scriptOperand } from "./shell-program-arguments.mjs";
import { expandHome } from "./shell-segments.mjs";

export const WRITE_CALL = /\b(?:writeFile|writeTextFile|appendFile|copyFile|rename|unlink|truncate|rm|cp)(?:Sync)?\s*\(|\b(?:createWriteStream|write_text|write_bytes|file_put_contents)\s*\(|(?:\b|_)dump\s*\((?![^;\n]{0,200}sys\.stdout)|\b(?:shutil\.(?:copy\w*|move|rmtree)|os\.(?:replace|remove))\s*\(|\bopen(?:Sync)?\s*\([^;\n]{0,300}?,\s*(?:mode\s*=\s*)?['"][rbt]*[wax+][rwaxbt+]*['"]\s*[,)]|(?<!stdout|stderr|stdout\.buffer|stderr\.buffer)\.write\s*\(/;
export const MUTATES_OR_SPAWNS = new RegExp(
  `${WRITE_CALL.source}|\\b(?:chmod|chown|utimes|lutimes|link|symlink|mkdir|mkdtemp)(?:Sync)?\\s*\\(|\\b(?:promises|fsPromises)\\s*\\.\\s*(?:writeFile|appendFile|copyFile|rename|unlink|truncate|rm|cp|chmod|chown|link|symlink|open)\\b|\\b(?:Bun\\.write|Deno\\.(?:writeFile|writeTextFile|remove|rename|copyFile|chmod|symlink|link)(?:Sync)?)\\s*\\(|\\.(?:unlink|rmdir|rename|chmod|touch|symlink_to|hardlink_to)\\s*\\(|\\b(?:os\\.(?:chmod|chown|unlink|rename|link|symlink|system|popen|exec\\w*|spawn\\w*)|subprocess\\.|child_process|execSync|execFileSync|spawnSync|execFile|spawn)\\b`,
);

function skipQuoted(text, at) {
  const quote = text[at];
  if ((quote === "'" || quote === '"') && text[at + 1] === quote && text[at + 2] === quote) {
    let i = at + 3;
    while (i < text.length) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === quote && text[i + 1] === quote && text[i + 2] === quote) return i + 2;
      i += 1;
    }
    return text.length;
  }
  let i = at + 1;
  while (i < text.length) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === quote) return i;
    i += 1;
  }
  return text.length;
}

function skipRegexLiteral(text, at) {
  let i = at + 1;
  let inClass = false;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "\n") return at;
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) return i;
    i += 1;
  }
  return at;
}

const PATH_CLASS_BEFORE_REPLACE = /^(?:Path|PosixPath|WindowsPath|PurePath|PurePosixPath|PureWindowsPath)$/;

function identBefore(text, at) {
  let end = at;
  while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) start -= 1;
  return text.slice(start, end);
}

function hasFStringPrefix(text, quoteAt) {
  let start = quoteAt;
  while (start > 0 && /[A-Za-z]/.test(text[start - 1])) start -= 1;
  const prefix = text.slice(start, quoteAt);
  if (!prefix || prefix.length > 2) return false;
  if (start > 0 && /[A-Za-z0-9_$]/.test(text[start - 1])) return false;
  return /[fF]/.test(prefix);
}

export function hasSingleArgReplace(text, depthLimit = 8) {
  if (depthLimit <= 0) return true;
  const src = String(text ?? "");
  const stack = [];
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (stack.length === 0) {
      if (ch !== "." || !src.startsWith(".replace", i)) continue;
      if (/[A-Za-z0-9_$]/.test(src[i + 8] ?? "")) continue;
      let open = i + 8;
      while (open < src.length && /\s/.test(src[open])) open += 1;
      if (src[open] !== "(") continue;
      if (PATH_CLASS_BEFORE_REPLACE.test(identBefore(src, i))) return true;
      stack.push({ kind: "replace", close: ")", sawComma: false, hasSecondArg: false, hasStarAfterComma: false, atArgStart: true, expectExpr: true });
      i = open;
      continue;
    }
    const top = stack.at(-1);
    if (ch === "'" || ch === '"' || ch === "`") {
      if (top.kind === "replace" && top.sawComma && !top.hasStarAfterComma) top.hasSecondArg = true;
      top.atArgStart = false;
      top.expectExpr = false;
      const end = skipQuoted(src, i);
      if (end >= src.length) return true;
      if (ch === "`" || hasFStringPrefix(src, i)) {
        const inner = src.slice(i + 1, end);
        if (inner.includes(".replace") && hasSingleArgReplace(inner, depthLimit - 1)) return true;
      }
      i = end;
      continue;
    }
    if (ch === "/" && top.expectExpr && src[i + 1] !== "/" && src[i + 1] !== "*") {
      const end = skipRegexLiteral(src, i);
      if (end > i) {
        if (top.kind === "replace" && top.sawComma && !top.hasStarAfterComma) top.hasSecondArg = true;
        top.atArgStart = false;
        top.expectExpr = false;
        i = end;
        continue;
      }
    }
    if (ch === "/" && src[i + 1] === "*") {
      let end = i + 2;
      while (end < src.length && !(src[end] === "*" && src[end + 1] === "/")) end += 1;
      if (end >= src.length) return true;
      i = end + 1;
      continue;
    }
    if (ch === "#" && src[i - 1] !== ".") {
      while (i < src.length && src[i] !== "\n") i += 1;
      continue;
    }
    if (/\s/.test(ch)) continue;
    if (ch === "." && src.startsWith(".replace", i) && !/[A-Za-z0-9_$]/.test(src[i + 8] ?? "")) {
      let open = i + 8;
      while (open < src.length && /\s/.test(src[open])) open += 1;
      if (src[open] === "(") {
        if (PATH_CLASS_BEFORE_REPLACE.test(identBefore(src, i))) return true;
        if (top.kind === "replace" && top.sawComma && !top.hasStarAfterComma) top.hasSecondArg = true;
        top.atArgStart = false;
        top.expectExpr = false;
        stack.push({ kind: "replace", close: ")", sawComma: false, hasSecondArg: false, hasStarAfterComma: false, atArgStart: true, expectExpr: true });
        i = open;
        continue;
      }
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      if (top.kind === "replace" && top.sawComma && !top.hasStarAfterComma) top.hasSecondArg = true;
      top.atArgStart = false;
      top.expectExpr = false;
      stack.push({ kind: "paren", close: ch === "(" ? ")" : ch === "[" ? "]" : "}", expectExpr: true });
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      if (ch !== top.close) return true;
      const frame = stack.pop();
      if (frame.kind === "replace" && (frame.hasStarAfterComma || !frame.hasSecondArg)) return true;
      if (stack.length > 0) {
        stack.at(-1).atArgStart = false;
        stack.at(-1).expectExpr = false;
      }
      continue;
    }
    if (ch === "," && top.kind === "replace") {
      top.sawComma = true;
      top.atArgStart = true;
      top.expectExpr = true;
      continue;
    }
    if (ch === "*" && top.kind === "replace" && top.sawComma && top.atArgStart) {
      top.hasStarAfterComma = true;
      top.atArgStart = false;
      top.expectExpr = true;
      continue;
    }
    if (top.kind === "replace" && top.sawComma && !top.hasStarAfterComma) top.hasSecondArg = true;
    top.atArgStart = false;
    top.expectExpr = /[=:?!&|;,+\-*%^~<>]/.test(ch);
  }
  return stack.length > 0;
}

const JS_RUNTIME = /^(?:node|deno|bun|tsx|ts-node)[\d.]*$|^(?:javascript|typescript)$/;
const REPLACE_CALL = /\.\s*replace\s*\(/;

function ambiguousReplace(text, language) {
  if (JS_RUNTIME.test(language) || !REPLACE_CALL.test(text)) return false;
  if (!/^python[\d.]*$/.test(language)) return true;
  const strings = new Set();
  for (const line of text.split(/\r?\n/)) {
    const code = line.trim();
    if (!code || code.startsWith("#")) continue;
    if (/^[A-Za-z_]\w*\s*=\s*\d+$/.test(code)) continue;
    const literal = /^([A-Za-z_]\w*)\s*=\s*(?:"[^"\\]*"|'[^'\\]*')$/.exec(code);
    if (literal) {
      strings.add(literal[1]);
      continue;
    }
    const printed = /^print\(\s*(?:([A-Za-z_]\w*)|"[^"\\]*"|'[^'\\]*')\.replace\((.*)\)\s*\)$/.exec(code);
    if (!printed || (printed[1] && !strings.has(printed[1])) || REPLACE_CALL.test(printed[2])) return true;
  }
  return false;
}

const mutatesOrSpawns = (text, language = "") => MUTATES_OR_SPAWNS.test(text) || (!JS_RUNTIME.test(language) && hasSingleArgReplace(text));
const READ_CALLS = new Set(["readFileSync", "existsSync", "statSync", "lstatSync", "readdirSync", "require", "open"]);
const ALLOWED_KW = new Set(["encoding", "errors", "mode"]);

const openReadsOnly = (inner) => {
  const comma = inner.indexOf(",");
  if (comma === -1) return true;
  const tail = inner.slice(comma + 1).trim();
  return !/['"][rbt]*[wax+]/i.test(tail) && /^(?:(?:mode\s*=\s*)?['"][rbt]+['"]|(?:encoding|errors)\s*=\s*['"][^'"]*['"])(?:\s*,\s*(?:encoding|errors)\s*=\s*['"][^'"]*['"])?$/.test(tail);
};

export function stripReadCalls(text) {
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
      if (READ_CALLS.has(frame.id) && !frame.dirty && !mutatesOrSpawns(inner) && (frame.id !== "open" || openReadsOnly(inner))) {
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

export function foldLiteralConcat(text) {
  let out = String(text ?? "");
  for (let pass = 0; pass < 4; pass += 1) {
    const next = out.replace(/(['"`])([^'"`\\]{0,200})\1\s*\+\s*(['"`])([^'"`\\]{0,200})\3/g, "$1$2$4$1");
    if (next === out) break;
    out = next;
  }
  return out;
}

export function readLocalScriptBundle(entryPath) {
  const baseDir = dirname(entryPath);
  const boundary = dirname(baseDir);
  let combined = readFileSync(entryPath, "utf8");
  const jsSpecs = [...combined.matchAll(/(?:(?:\bfrom|\bimport)\s+|\b(?:require|import)\s*\(\s*)(['"])(\.\.?\/[^'"]+)\1/g)].map((m) => m[2]);
  const pySpecs = entryPath.endsWith(".py") ? [...combined.matchAll(/^\s*(?:from\s+\.?([A-Za-z_]\w*)\s+import|import\s+([A-Za-z_]\w*))/gm)].map((m) => `./${m[1] ?? m[2]}`) : [];
  for (const rel of [...new Set([...jsSpecs, ...pySpecs])].slice(0, 6)) {
    for (const ext of ["", ".mjs", ".js", ".cjs", ".ts", ".py"]) {
      const dep = resolve(baseDir, `${rel}${ext}`);
      try {
        if (dep !== entryPath && inside(boundary, dep) && existsSync(dep) && statSync(dep).isFile()) {
          combined += `\n${readFileSync(dep, "utf8")}`;
          break;
        }
      } catch {}
    }
  }
  return foldLiteralConcat(combined);
}

export function codeChanges(text, named, language) {
  const folded = foldLiteralConcat(text);
  if (ambiguousReplace(folded, language) && named(folded)) return true;
  const stripped = stripReadCalls(folded);
  return named(stripped) && mutatesOrSpawns(stripped, language);
}

export function namesInCode(dir, command, named, trusted = () => false, checkRaw = false) {
  const [program, ...args] = command;
  if (!program || !(INTERPRETER.test(basename(program)) || SHELLS.has(basename(program)))) return false;
  const shell = SHELLS.has(basename(program));
  const check = (text) => (shell || checkRaw ? named(foldLiteralConcat(text)) : codeChanges(text, named, basename(program)));
  if (args.some(check)) return true;
  const { script, index, inline } = scriptOperand(basename(program), args);
  if (inline && !shell) return check(args.join("\n"));
  if (script === undefined || script === "-") return false;
  const path = resolve(dir, expandHome(script));
  if (trusted(real(path))) return false;
  try {
    if (!statSync(path).isFile()) return false;
  } catch {
    return false;
  }
  try {
    const body = readLocalScriptBundle(path);
    return check(`${body}\n${args.slice(index + 1).join("\n")}`);
  } catch {
    return true;
  }
}

export const GRANTS_MENTION = /[\\/]grants[\\/](?:(?:AP-[0-9a-f]{8}|lease-[0-9a-f]{12})\.json|(?:staged|outbox|turn-intents)(?:[\\/]|$))|[\\/]\.local[\\/]state[\\/]tedy[\\/]grants(?:[\\/'"`\s)]|$)/;
const LOCKS_MENTION = /[\\/]locks[\\/][0-9a-f]{16}\.lock\b|[\\/]\.local[\\/]state[\\/]tedy[\\/]locks(?:[\\/'"`\s)]|$)/;
export const grantsCodeMention = (text, grantsRoots) => GRANTS_MENTION.test(text) || grantsRoots.some((root) => text.includes(root));
export const locksCodeMention = (text, locksRoots) => LOCKS_MENTION.test(text) || locksRoots.some((root) => text.includes(root));

export function protectedExample(command) {
  const folded = foldLiteralConcat(command);
  return grantsCodeMention(folded, []) || (locksCodeMention(folded, []) && /(?:^|\s)(?:rm|mv|cp|tee|unlink)\s|>/.test(command));
}

const REDIRECT_PREFIX = /^\d*(?:&>>?|>>?\|?|<>|<)/;
const HOME_VARIABLE = /^\$(?:\{HOME\}|HOME(?![A-Za-z0-9_]))/;
export const OUTPUT_REDIRECT = /^\d*(?:&>>?|>>?\|?|<>)/;
const OUTPUT_REDIRECT_BARE = /^\d*(?:&>>?|>>?\|?|<>)$/;
const SAFE_REDIRECT_TARGET = /^(?:&[12]|\/dev\/null)$/;
const SAFE_TIME_FLAGS = new Set(["-p", "--portability", "-v", "--verbose", "-q", "--quiet", "--"]);
const WRAPPER_OUTPUT_FLAG = /^(?:-[A-Za-z]*o|--ou[a-z]*|--results|--joblog|--log-file)$/;
const WRAPPER_OUTPUT_ATTACHED = /^(?:-[A-Za-z]*o.+|--ou[a-z]*=|--results=|--joblog=|--log-file=)/;

export function hasFileOutputRedirect(tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    const m = /^(\d*)(&>>?|>>?\|?|<>)(.*)$/.exec(tokens[i]);
    if (!m) continue;
    if (m[2] === "<>") return true;
    const target = m[3] || tokens[i + 1] || "";
    if (!SAFE_REDIRECT_TARGET.test(target)) return true;
  }
  return false;
}

export function isSafeLeadingWrapper(tokens, prefixCount = 0) {
  if (prefixCount <= 0) return true;
  if (basename(tokens[0] ?? "") !== "time") return false;
  return tokens.slice(1, prefixCount).every((a) => SAFE_TIME_FLAGS.has(a));
}

export function spellings(token) {
  const path = token.replace(REDIRECT_PREFIX, "");
  const value = path.indexOf("=");
  const out = value > 0 ? [path, path.slice(value + 1)] : [path];
  const shortOut = /^-[A-Za-z]*o(.+)$/.exec(path);
  if (shortOut) out.push(shortOut[1]);
  return out.map((form) => form.replace(HOME_VARIABLE, "~"));
}

export function writtenAt(tokens, at, prefixCount = 0) {
  if (OUTPUT_REDIRECT.test(tokens[at]) || OUTPUT_REDIRECT_BARE.test(tokens[at - 1] ?? "")) return true;
  return at < prefixCount && (WRAPPER_OUTPUT_FLAG.test(tokens[at - 1] ?? "") || WRAPPER_OUTPUT_ATTACHED.test(tokens[at]));
}

export function globReachesRoot(baseDir, pattern, roots) {
  if (typeof pattern !== "string" || !pattern) return false;
  const resolvedPat = resolve(baseDir, expandHome(pattern));
  const candidates = roots.flatMap((root) => [root, `${root}/probe`]);
  if (candidates.some((cand) => { try { return boundedGlobMatch(cand, resolvedPat); } catch { return true; } })) return true;
  const staticPrefix = resolvedPat.split(/[*?[{]/)[0].replace(/\/+$/, "");
  if (staticPrefix) {
    const resolvedPrefix = resolve(staticPrefix);
    const checks = [resolvedPrefix, real(resolvedPrefix), realDeep(resolvedPrefix)];
    if (checks.some((t) => roots.some((root) => inside(root, t) || inside(t, root)))) return true;
  }
  return false;
}

export function commonGitDir(repoRoot) {
  try {
    const dotGit = resolve(repoRoot, ".git");
    if (statSync(dotGit).isDirectory()) return real(dotGit);
    const mainRepo = worktreeMainRepo(repoRoot);
    return mainRepo ? real(resolve(mainRepo, ".git")) : null;
  } catch {
    return null;
  }
}
