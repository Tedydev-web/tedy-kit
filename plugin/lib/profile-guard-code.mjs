import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { inside, real } from "./cli-registry.mjs";
import { INTERPRETER, SHELLS, scriptOperand } from "./shell-program-arguments.mjs";
import { expandHome } from "./shell-segments.mjs";

export const WRITE_CALL = /\b(?:writeFile|writeTextFile|appendFile|copyFile|rename|unlink|truncate|rm|cp)(?:Sync)?\s*\(|\b(?:createWriteStream|write_text|write_bytes|file_put_contents)\s*\(|(?:\b|_)dump\s*\((?![^;\n]{0,200}sys\.stdout)|\b(?:shutil\.(?:copy\w*|move|rmtree)|os\.(?:replace|remove))\s*\(|\bopen(?:Sync)?\s*\([^;\n]{0,300}?,\s*(?:mode\s*=\s*)?['"][rbt]*[wax+][rwaxbt+]*['"]\s*[,)]|(?<!stdout|stderr|stdout\.buffer|stderr\.buffer)\.write\s*\(/;
export const MUTATES_OR_SPAWNS = new RegExp(
  `${WRITE_CALL.source}|\\b(?:chmod|chown|utimes|lutimes|link|symlink|mkdir|mkdtemp)(?:Sync)?\\s*\\(|\\b(?:promises|fsPromises)\\s*\\.\\s*(?:writeFile|appendFile|copyFile|rename|unlink|truncate|rm|cp|chmod|chown|link|symlink|open)\\b|\\b(?:Bun\\.write|Deno\\.(?:writeFile|writeTextFile|remove|rename|copyFile|chmod|symlink|link)(?:Sync)?)\\s*\\(|\\.(?:unlink|rmdir|rename|replace|chmod|touch|symlink_to|hardlink_to)\\s*\\(|\\b(?:os\\.(?:chmod|chown|unlink|rename|link|symlink|system|popen|exec\\w*|spawn\\w*)|subprocess\\.|child_process|execSync|execFileSync|spawnSync|execFile|spawn)\\b`,
);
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

export function codeChanges(text, named) {
  const stripped = stripReadCalls(foldLiteralConcat(text));
  return named(stripped) && MUTATES_OR_SPAWNS.test(stripped);
}

export function namesInCode(dir, command, named, trusted = () => false, checkRaw = false) {
  const [program, ...args] = command;
  if (!program || !(INTERPRETER.test(basename(program)) || SHELLS.has(basename(program)))) return false;
  const shell = SHELLS.has(basename(program));
  const check = (text) => (shell || checkRaw ? named(foldLiteralConcat(text)) : codeChanges(text, named));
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
    return shell || checkRaw ? named(body) : codeChanges(`${body}\n${args.slice(index + 1).join("\n")}`, named);
  } catch {
    return true;
  }
}
