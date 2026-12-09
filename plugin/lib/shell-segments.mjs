import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { redirectLength, withoutRedirects } from "./shell-program-arguments.mjs";

const SHELL_WRAPPER = /^(?:bash|sh|zsh|dash|ksh)\s+(?:--login\s+)?-[a-zA-Z]*c[a-zA-Z]*\s+(?:--\s+)?(['"])([\s\S]*)\1$/;
const HEREDOC = /(?<!<)<<(?!<)(-?)[ \t]*(?:(['"])(\w+)\2|\\(\w+)|([^\s;&|<>()'"\\$`]+))(?=$|[\s;&|<>()])/g;
const HEREDOC_OPERATOR = /(?<!<)<<(?!<)/g;

const oddHeredoc = (line) => line.includes("<<") && (line.match(HEREDOC_OPERATOR) ?? []).length !== [...line.matchAll(HEREDOC)].length;

function skipHeredocs(command, index, line, expanded = []) {
  let at = index;
  for (const [, dash, quote, quotedTag, escapedTag, plainTag] of line.matchAll(HEREDOC)) {
    const tag = quotedTag ?? escapedTag ?? plainTag;
    const from = at;
    while (at < command.length) {
      const end = command.indexOf("\n", at + 1);
      const body = command.slice(at + 1, end === -1 ? command.length : end);
      at = end === -1 ? command.length : end;
      if ((dash ? body.replace(/^\t+/, "") : body) === tag) break;
    }
    if (!quote && !escapedTag) expanded.push(command.slice(from, at));
  }
  return at;
}

const QUOTED_EXPANSION = "quoted }";
const ANSI_QUOTE = "$'";
const PROCESS_ID = "$$";

function ansiQuoteEnd(text, start) {
  let index = start + 2;
  while (index < text.length && text[index] !== "'") index += text[index] === "\\" ? 2 : 1;
  return index < text.length ? index : -1;
}

function opens(text, index, quoted) {
  const char = text[index];
  if (char === "`") return "`";
  const next = text[index + 1];
  if (next === "(" && (char === "$" || (!quoted && (char === "<" || char === ">")))) return ")";
  return next === "{" && char === "$" ? "}" : "";
}

function hasBacktick(text, from, to) {
  for (let index = from; index < to; index += text[index] === "\\" ? 2 : 1) if (text[index] === "`") return true;
  return false;
}

function spanEnd(text, start, quoted = false) {
  const stack = [];
  const ticks = [];
  let line = "";
  let wordStart = true;
  let index = start;
  const open = (closer, width, dq) => {
    if (closer === "`") ticks.push(index);
    stack.push(closer === "}" && dq ? QUOTED_EXPANSION : closer);
    index += width;
  };
  open(opens(text, start, quoted), text[start] === "`" ? 1 : 2, quoted);
  while (index < text.length) {
    const char = text[index];
    const frame = stack.at(-1);
    const closer = frame === QUOTED_EXPANSION ? "}" : frame;
    const dq = frame === '"' || frame === QUOTED_EXPANSION;
    const code = closer === ")" || closer === "`";
    if (char === "\\") {
      index += 2;
      wordStart = false;
      continue;
    }
    if (char === closer) {
      stack.pop();
      if (char === "`" && hasBacktick(text, ticks.pop() + 1, index)) return -1;
      if (!stack.length) return index;
      if (char === '"') line += char;
      index += 1;
      wordStart = false;
      continue;
    }
    const opened = opens(text, index, dq);
    if (opened) {
      line += "$";
      open(opened, char === "`" ? 1 : 2, dq);
      wordStart = true;
      continue;
    }
    if (char === '"') {
      line += char;
      open(char, 1, true);
      continue;
    }
    if (text.startsWith(PROCESS_ID, index)) {
      line += "  ";
      index += 2;
      wordStart = false;
      continue;
    }
    if (!dq && text.startsWith(ANSI_QUOTE, index)) {
      const end = ansiQuoteEnd(text, index);
      if (end === -1) return -1;
      line += " ";
      index = end + 1;
      wordStart = false;
      continue;
    }
    if (char === "'" && !dq) {
      const end = text.indexOf("'", index + 1);
      if (end === -1) return -1;
      line += text.slice(index, end + 1).replace(/[^\w'"]/g, " ");
      index = end + 1;
      wordStart = false;
      continue;
    }
    if (code && char === "(") {
      open(")", 1, false);
      continue;
    }
    if (code && char === "#" && wordStart) {
      const end = text.indexOf("\n", index);
      if (end === -1) return -1;
      index = end;
      continue;
    }
    if (code && char === "\n") {
      if (oddHeredoc(line)) return -1;
      index = skipHeredocs(text, index, line) + 1;
      line = "";
      wordStart = true;
      continue;
    }
    line += code || /[\w'"]/.test(char) ? char : " ";
    wordStart = code && /[\s;&|]/.test(char);
    index += 1;
  }
  return -1;
}

function scan(command, unwrap, level = 0) {
  const segments = [];
  let current = "";
  let line = "";
  let quote = null;
  let piped = false;
  let depth = 0;
  let unclosed = false;
  let square = 0;
  let escaped = -1;
  const end = (next = false) => {
    segments.push({ text: current, piped, depth });
    current = "";
    piped = next;
  };
  const span = (from, quoted) => {
    const found = spanEnd(command, from, quoted);
    if (found === -1) unclosed = true;
    const last = found === -1 ? command.length - 1 : found;
    current += command.slice(from, last + 1);
    line += "$";
    return last;
  };
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const pair = command.slice(index, index + 2);
    if (quote) {
      if (char === "\\" && quote !== "'") {
        current += char + (command[index + 1] ?? "");
        index += 1;
        continue;
      }
      if (quote === '"' && opens(command, index, true)) {
        index = span(index, true);
        continue;
      }
      if (char === (quote === ANSI_QUOTE ? "'" : quote)) quote = null;
      current += char;
      line += /[\w'"]/.test(char) ? char : " ";
      continue;
    }
    if (command.startsWith(PROCESS_ID, index)) {
      current += pair;
      line += pair;
      index += 1;
      continue;
    }
    if (pair === ANSI_QUOTE) {
      quote = ANSI_QUOTE;
      current += pair;
      line += pair;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      line += char;
      continue;
    }
    if (char === "\\" && command[index + 1] === "\n") {
      index += 1;
      escaped = index;
      continue;
    }
    if (char === "\\" && index + 1 < command.length) {
      current += pair;
      line += pair;
      index += 1;
      escaped = index;
      continue;
    }
    if (opens(command, index, false)) {
      index = span(index, false);
      continue;
    }
    if (char === "#" && (current === "" || (/\s/.test(command[index - 1]) && escaped !== index - 1))) {
      const stop = command.indexOf("\n", index);
      const until = stop === -1 ? command.length : stop;
      if (depth > 0 || square > 0) unclosed = true;
      end();
      for (const text of command.slice(index + 1, until).split(/[;&|()]+/)) segments.push({ text, piped: false, depth, comment: true });
      index = until - 1;
      continue;
    }
    const definition = char === "(" && current.trim() ? command.slice(index).match(/^\(\s*\)/) : null;
    if (definition) {
      current += definition[0];
      line += definition[0];
      index += definition[0].length - 1;
      continue;
    }
    if (char === "(" || char === ")") {
      line += char;
      end();
      depth = Math.max(0, depth + (char === "(" ? 1 : -1));
      continue;
    }
    if (pair === "&&" || pair === "||") {
      line += pair;
      end();
      index += 1;
      continue;
    }
    if (char === "\n") {
      const expanded = [];
      if (oddHeredoc(line)) unclosed = true;
      index = skipHeredocs(command, index, line, expanded);
      line = "";
      end();
      const queue = [];
      const enqueue = (text, quoted, nest) => {
        const bodies = level < MAX_SUBSTITUTION_DEPTH && nest <= MAX_SUBSTITUTION_DEPTH ? substitutions(text, quoted, false) : null;
        if (bodies === null) unclosed = true;
        for (const found of bodies ?? []) queue.push({ text: found, nest });
      };
      for (const body of expanded) enqueue(body, true, 1);
      for (let next = 0; next < queue.length; next += 1) {
        const { text, nest } = queue[next];
        const inner = scan(text, unwrap, level + 1);
        unclosed ||= inner.unclosed;
        inner.parts.forEach((part, at) => {
          segments.push({ ...part, depth: depth + 1 + part.depth, expanded: true, fresh: at === 0 || part.fresh === true });
          if (!part.expanded) enqueue(part.text, false, nest + 1);
        });
      }
      continue;
    }
    if (char === "&" && command[index - 1] === "|") continue;
    if (char === "&" && !/[<>]/.test(command[index - 1] ?? "") && command[index + 1] !== ">") {
      line += char;
      end();
      continue;
    }
    if (char === ";" || (char === "|" && (command[index - 1] !== ">" || command[index - 2] === "\\"))) {
      line += char;
      end(char === "|");
      continue;
    }
    if (char === "[") square += 1;
    else if (char === "]") square = Math.max(0, square - 1);
    else if (pair === "<<" && (depth > 0 || square > 0) && command[index + 2] !== "<" && command[index - 1] !== "<") unclosed = true;
    line += char;
    current += char;
  }
  end();
  if (quote) unclosed = true;
  const parts = segments
    .map((part) => ({ ...part, text: part.text.trim() }))
    .filter((part) => part.text)
    .flatMap((part) => {
      const wrapped = unwrap && part.text.match(SHELL_WRAPPER);
      if (!wrapped) return [part];
      const inner = scan(wrapped[2], true);
      unclosed ||= inner.unclosed;
      return inner.parts.map((item, index) => ({ ...item, depth: item.depth + part.depth, piped: item.piped || (index === 0 && part.piped), ...(part.comment ? { comment: part.comment } : {}) }));
    });
  return { parts, unclosed };
}

export function scanParts(command, unwrap = true) {
  return scan(command, unwrap);
}

export function splitParts(command, unwrap = true) {
  return scan(command, unwrap).parts;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const LEADING_WORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "{", "!", "builtin", "command"]);

function* walk(split, cwd) {
  const scopes = [{ dir: cwd, stack: [] }];
  for (const part of split) {
    if (part.fresh) while (scopes.length > part.depth) scopes.pop();
    while (scopes.length > part.depth + 1) scopes.pop();
    while (scopes.length < part.depth + 1) scopes.push({ dir: scopes.at(-1).dir, stack: [...scopes.at(-1).stack] });
    const scope = scopes.at(-1);
    if (part.comment || !/\b(?:cd|pushd|popd)\b/.test(part.text)) {
      yield { ...part, dir: scope.dir, changesDir: false };
      continue;
    }
    const quoted = [];
    const tokens = tokenize(part.text, quoted);
    let at = 0;
    for (;;) {
      if (at < tokens.length && (ASSIGNMENT.test(tokens[at]) || LEADING_WORDS.has(tokens[at]))) at += 1;
      else if (redirectLength(tokens, at, false, quoted)) at += redirectLength(tokens, at, false, quoted);
      else if (tokens[at] === "time") {
        at += 1;
        while (tokens[at]?.startsWith("-")) at += 1;
      } else break;
    }
    const word = tokens[at];
    const args = withoutRedirects(tokens.slice(at + 1), quoted.slice(at + 1));
    const target = args.find((arg) => !/^[-+<>]|^\d+[<>]/.test(arg));
    const changesDir = word === "cd" || word === "popd" || (word === "pushd" && target !== undefined);
    yield { ...part, dir: scope.dir, changesDir };
    if (word === "cd") scope.dir = resolve(scope.dir, expandHome(args.filter((arg) => arg !== "--").find((arg) => !/^-[LPe@]+$/.test(arg)) ?? "~"));
    else if (word === "popd") scope.dir = scope.stack.pop() ?? scope.dir;
    else if (changesDir) {
      scope.stack.push(scope.dir);
      scope.dir = resolve(scope.dir, expandHome(target));
    }
  }
}

export function walkCommands(command, cwd) {
  const top = scan(command, true);
  const parts = [...walk(top.parts, cwd)];
  let tooDeep = false;
  let unclosed = top.unclosed;
  const nested = parts.flatMap((part) => {
    const bodies = part.expanded ? [] : substitutions(part.text);
    if (bodies === null) tooDeep = true;
    return (bodies ?? []).flatMap((body) => {
      const inner = scan(body, true);
      unclosed ||= inner.unclosed && !part.comment;
      return [...walk(inner.parts, part.dir)];
    });
  });
  return { parts: [...parts, ...nested], tooDeep, unclosed };
}

export function splitSegments(command, unwrap = true) {
  const parts = splitParts(command, unwrap);
  const bodies = parts.filter((part) => !part.expanded).flatMap((part) => substitutions(part.text) ?? []);
  return [...parts.map((part) => part.text), ...bodies.flatMap((body) => splitParts(body, unwrap).map((part) => part.text))];
}

const OPERATOR = /^\d*(?:[<>][<>&|-]*|&>>?)/;

export function tokenize(segment, quoted = []) {
  const tokens = [];
  let current = "";
  let quote = null;
  let started = false;
  let literal = Infinity;
  const push = () => {
    tokens.push(current);
    quoted.push(literal !== Infinity && OPERATOR.test(current) && !OPERATOR.test(current.slice(0, literal)));
    current = "";
    literal = Infinity;
  };
  const span = (from, quoted) => {
    const found = spanEnd(segment, from, quoted);
    const last = found === -1 ? segment.length - 1 : found;
    current += segment.slice(from, last + 1);
    return last;
  };
  for (let index = 0; index < segment.length; index += 1) {
    const char = segment[index];
    if (quote) {
      if (char === (quote === ANSI_QUOTE ? "'" : quote)) quote = null;
      else if (char === "\\" && quote === ANSI_QUOTE && index + 1 < segment.length) current += /['\\]/.test(segment[index + 1]) ? segment[(index += 1)] : char + segment[(index += 1)];
      else if (char === "\\" && quote === '"' && /["\\$`]/.test(segment[index + 1] ?? "")) current += segment[(index += 1)];
      else if (quote === '"' && opens(segment, index, true)) index = span(index, true);
      else current += char;
      continue;
    }
    if (char === "\\") {
      const next = segment[(index += 1)];
      if (next !== undefined && next !== "\n") {
        literal = Math.min(literal, current.length);
        current += next;
        started = true;
      }
      continue;
    }
    if (opens(segment, index, false)) {
      index = span(index, false);
      started = true;
      continue;
    }
    if (segment.startsWith(PROCESS_ID, index)) {
      current += "$$";
      index += 1;
      started = true;
      continue;
    }
    if (char === "$" && (segment[index + 1] === "'" || segment[index + 1] === '"')) {
      quote = segment[(index += 1)] === "'" ? ANSI_QUOTE : '"';
      literal = Math.min(literal, current.length);
      started = true;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      literal = Math.min(literal, current.length);
      started = true;
      continue;
    }
    if (/\s/.test(char)) {
      if (started) push();
      current = "";
      started = false;
      continue;
    }
    if ((char === "<" || char === ">") && segment[index + 1] !== "(" && started && !/^(\d*|&)$|[<>]$/.test(current)) push();
    current += char;
    started = true;
  }
  if (started) push();
  return tokens;
}

export const shellWords = (segment) => tokenize(segment).join(" ");

const MAX_SUBSTITUTION_DEPTH = 20;

let lastSubstitutions = null;

export function substitutions(command, quoted = false, deep = true) {
  const last = lastSubstitutions;
  if (last !== null && last.command === command && last.quoted === quoted && last.deep === deep) return last.bodies;
  const bodies = findSubstitutions(command, quoted, deep);
  lastSubstitutions = { command, quoted, deep, bodies: bodies === null ? null : Object.freeze(bodies) };
  return lastSubstitutions.bodies;
}

function findSubstitutions(command, quoted, deep) {
  const bodies = [];
  const pending = [{ text: command, depth: 0, quoted }];
  while (pending.length) {
    const { text, depth, quoted } = pending.pop();
    let quote = quoted ? '"' : null;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (quote === "'") {
        if (char === "'") quote = null;
        continue;
      }
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (quote === ANSI_QUOTE) {
        if (char === "'") quote = null;
        continue;
      }
      if (text.startsWith(PROCESS_ID, index)) {
        index += 1;
        continue;
      }
      if (!quote && text.startsWith(ANSI_QUOTE, index)) {
        quote = ANSI_QUOTE;
        index += 1;
        continue;
      }
      if (char === "'" && !quote) {
        quote = char;
        continue;
      }
      if (char === '"' && !quoted) {
        quote = quote ? null : char;
        continue;
      }
      const closer = opens(text, index, quote === '"');
      if (!closer) continue;
      if (depth === MAX_SUBSTITUTION_DEPTH) return null;
      const found = spanEnd(text, index, quote === '"');
      const inner = text.slice(index + (char === "`" ? 1 : 2), found === -1 ? text.length : found);
      if (closer !== "}") bodies.push(inner);
      if (deep || closer === "}") pending.push({ text: inner, depth: depth + 1, quoted: closer === "}" && quote === '"' });
      if (found === -1) break;
      index = found;
    }
  }
  return bodies;
}

export function expandHome(path) {
  if (path === "~" || path.startsWith("~/")) return join(homedir(), path.slice(1));
  if (path === "$HOME" || path === "${HOME}") return homedir();
  if (path.startsWith("$HOME/")) return join(homedir(), path.slice(6));
  if (path.startsWith("${HOME}/")) return join(homedir(), path.slice(8));
  return path;
}

export function shortenHomePath(filePath, home = homedir()) {
  const s = String(filePath ?? "");
  const h = String(home ?? "").replace(/\/+$/, "");
  if (!h || !s) return s;
  if (s === h) return "~";
  if (s.startsWith(`${h}/`)) return `~/${s.slice(h.length + 1)}`;
  return s;
}

export function* walkSegments(command, cwd) {
  for (const { text, dir, changesDir } of walkCommands(command, cwd).parts) if (!changesDir) yield { dir, tokens: tokenize(text) };
}
