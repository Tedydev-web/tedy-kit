const C_STYLE_EXTENSIONS = new Set(["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "sol", "go", "rs", "java", "kt", "swift", "cs", "tact", "tolk"]);
const HASH_EXTENSIONS = new Set(["py", "sh", "bash", "rb"]);
const SQL_EXTENSIONS = new Set(["sql"]);
const TEST_PATH = /(\.(test|spec)\.[^/]+$)|(^|\/)(?:__tests__|tests?)\/|(?:^|\/)test_[^/]+\.py$|_test\.(?:py|go)$/;
const C_DIRECTIVE = /^(\/\/\/?|\/\*+)\s*(eslint-|@ts-|prettier-|biome-|istanbul\b|c8\b|<reference\b|@vitest-environment\b|[@#]__PURE__|webpack[A-Z]|@jsx)/;
const HASH_DIRECTIVE = /^#\s*(?:type:\s*ignore|noqa\b|pragma:\s*no\s*cover|pyright:|mypy:|ruff:|pylint:|flake8:|shellcheck\b|rubocop:|frozen_string_literal:|coding[:=]|encoding[:=])/i;
const SQL_DIRECTIVE = /^(--|\/\*+)\s*(?:\+goose\b|migrate:|sqlfluff:|nolint\b|prisma\b)/i;
const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);
const VALUE_END = new Set([")", "]", "}", '"', "'", "`"]);
const isLineBreak = (ch) => ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";

function nextLineBreak(source, from) {
  for (let i = from; i < source.length; i += 1) {
    if (isLineBreak(source[i])) return i;
  }
  return -1;
}

function extOf(path) {
  const raw = String(path ?? "");
  const dot = raw.lastIndexOf(".");
  return dot === -1 ? "" : raw.slice(dot + 1).toLowerCase();
}

export function isScannedFile(path) {
  const ext = extOf(path);
  return (C_STYLE_EXTENSIONS.has(ext) || HASH_EXTENSIONS.has(ext) || SQL_EXTENSIONS.has(ext)) && !TEST_PATH.test(path);
}

function regexAllowedAt(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(source[cursor])) cursor -= 1;
  if (cursor < 0) return true;
  const previous = source[cursor];
  if (/[\w$]/.test(previous)) {
    let start = cursor;
    while (start > 0 && /[\w$]/.test(source[start - 1])) start -= 1;
    return REGEX_AFTER_WORD.has(source.slice(start, cursor + 1));
  }
  return !VALUE_END.has(previous);
}

function scanCStyle(source, { maskStrings = false, ext = "", includeDirectives = false } = {}) {
  const comments = [];
  const out = [];
  const rawBacktick = ext === "go";
  const templateBacktick = !rawBacktick && ext !== "rs" && ext !== "sol" && ext !== "java" && ext !== "cs";
  let index = 0;
  let line = 1;
  let prevCh = "";
  const emit = (str, mask = false) => {
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (isLineBreak(ch) && !(ch === "\n" && prevCh === "\r")) line += 1;
      prevCh = ch;
      out.push(mask && !isLineBreak(ch) ? " " : ch);
    }
    index += str.length;
  };
  const record = (startLine, text) => {
    if (includeDirectives || !C_DIRECTIVE.test(text.trim())) comments.push({ line: startLine, text: text.trim() });
  };
  const skipRegex = () => {
    emit(source[index]);
    let inClass = false;
    while (index < source.length && !isLineBreak(source[index])) {
      const char = source[index];
      if (char === "\\") {
        emit(source.slice(index, Math.min(source.length, index + 2)), maskStrings);
        continue;
      }
      if (char === "[") inClass = true;
      if (char === "]") inClass = false;
      if (char === "/" && !inClass) break;
      emit(char, maskStrings);
    }
    if (index < source.length) emit(source[index]);
    while (index < source.length && /[a-z]/i.test(source[index])) emit(source[index], maskStrings);
  };
  const skipQuoted = (quote) => {
    if (ext === "rs" && quote === "'") {
      const charLit = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n\r])'/.exec(source.slice(index));
      if (charLit) emit(charLit[0], maskStrings);
      else emit("'");
      return;
    }
    emit(source[index]);
    while (index < source.length && source[index] !== quote) {
      if (source[index] === "\\" && !(rawBacktick && quote === "`")) {
        emit(source.slice(index, Math.min(source.length, index + 2)), maskStrings);
        continue;
      }
      if ((source[index] === "\n" || source[index] === "\r") && quote !== "`") return;
      if (quote === "`" && templateBacktick && source[index] === "$" && source[index + 1] === "{") {
        emit("${", maskStrings);
        scanExpr(true);
        continue;
      }
      emit(source[index], maskStrings);
    }
    if (index < source.length) emit(source[index]);
  };
  function scanExpr(stopAtBrace) {
    let depth = 0;
    while (index < source.length) {
      const char = source[index];
      const next = source[index + 1];
      if (char === '"' || char === "'" || char === "`") {
        skipQuoted(char);
      } else if (char === "/" && next === "/") {
        const startLine = line;
        const end = nextLineBreak(source, index);
        const slice = source.slice(index, end === -1 ? source.length : end);
        emit(slice, true);
        record(startLine, slice);
      } else if (char === "/" && next === "*") {
        const startLine = line;
        const close = source.indexOf("*/", index + 2);
        const slice = source.slice(index, close === -1 ? source.length : close + 2);
        emit(slice, true);
        record(startLine, slice);
      } else if (char === "/" && regexAllowedAt(source, index)) {
        skipRegex();
      } else if (stopAtBrace && char === "{") {
        depth += 1;
        emit(char);
      } else if (stopAtBrace && char === "}") {
        if (depth === 0) {
          emit(char, maskStrings);
          return;
        }
        depth -= 1;
        emit(char);
      } else {
        emit(char);
      }
    }
  }
  if (source.startsWith("#!")) {
    const end = nextLineBreak(source, 0);
    emit(source.slice(0, end === -1 ? source.length : end), true);
  }
  scanExpr(false);
  return { comments, scrubbed: out.join("") };
}

function scanHashStyle(source, ext, includeDirectives = false) {
  const comments = [];
  const isShell = ext === "sh" || ext === "bash";
  const pendingHeredocs = [];
  let index = 0;
  let line = 1;
  const consumeHeredocs = () => {
    while (pendingHeredocs.length > 0 && index < source.length) {
      const { delim, stripTabs } = pendingHeredocs.shift();
      while (index < source.length) {
        const nl = source.indexOf("\n", index);
        const rawLine = source.slice(index, nl === -1 ? source.length : nl);
        const trimmed = stripTabs ? rawLine.replace(/^\t+/, "") : rawLine;
        if (nl === -1) {
          index = source.length;
          break;
        }
        index = nl + 1;
        line += 1;
        if (trimmed === delim) break;
      }
    }
  };
  const advance = (n = 1) => {
    for (let i = 0; i < n && index < source.length; i += 1) {
      const crossedNl = source[index] === "\n";
      if (crossedNl) line += 1;
      index += 1;
      if (crossedNl && pendingHeredocs.length > 0) consumeHeredocs();
    }
  };
  const skipBalanced = (openCh, closeCh) => {
    let depth = 1;
    while (index < source.length && depth > 0) {
      const c = source[index];
      if (c === "\\") advance(2);
      else if (c === "'" || c === '"') skipString(c, false);
      else if (c === openCh) {
        depth += 1;
        advance(1);
      } else if (c === closeCh) {
        depth -= 1;
        advance(1);
      } else advance(1);
    }
  };
  function skipString(ch, isPyFString) {
    advance(1);
    while (index < source.length && source[index] !== ch) {
      if (source[index] === "\\" && (!isShell || ch === '"')) advance(2);
      else if (isShell && ch === '"' && source.startsWith("$(", index)) {
        advance(2);
        skipBalanced("(", ")");
      } else if (ext === "rb" && ch === '"' && source.startsWith("#{", index)) {
        advance(2);
        skipBalanced("{", "}");
      } else if (isPyFString && source[index] === "{") {
        if (source[index + 1] === "{") advance(2);
        else {
          advance(1);
          skipBalanced("{", "}");
        }
      } else if (!isShell && source[index] === "\n") break;
      else advance(1);
    }
    if (source[index] === ch) advance(1);
  }
  if (source.startsWith("#!")) {
    while (index < source.length && source[index] !== "\n") advance();
  }
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      advance(2);
    } else if (isShell && source.startsWith("<<", index) && !source.startsWith("<<<", index)) {
      const m = /^<<(-?)\s*(?:(['"])([A-Za-z_]\w*)\2|\\?([A-Za-z_]\w*))/.exec(source.slice(index));
      if (m) {
        pendingHeredocs.push({ delim: m[3] ?? m[4], stripTabs: m[1] === "-" });
        advance(m[0].length);
      } else advance(2);
    } else if (!isShell && (source.startsWith('"""', index) || source.startsWith("'''", index))) {
      const isPyF = ext === "py" && index > 0 && /[fF]/.test(source[index - 1]);
      const delim = source.slice(index, index + 3);
      advance(3);
      while (index < source.length && !source.startsWith(delim, index)) {
        if (source[index] === "\\") advance(2);
        else if (isPyF && source[index] === "{") {
          if (source[index + 1] === "{") advance(2);
          else {
            advance(1);
            skipBalanced("{", "}");
          }
        } else advance(1);
      }
      advance(3);
    } else if (ch === "'" || ch === '"') {
      const isPyF = ext === "py" && index > 0 && /[fF]/.test(source[index - 1]);
      skipString(ch, isPyF);
    } else if (ch === "#" && (!isShell || index === 0 || /[\s;&|()]/.test(source[index - 1]))) {
      const startLine = line;
      const start = index;
      while (index < source.length && !isLineBreak(source[index])) index += 1;
      const text = source.slice(start, index).trim();
      if (includeDirectives || !HASH_DIRECTIVE.test(text)) comments.push({ line: startLine, text });
    } else {
      advance(1);
    }
  }
  return comments;
}

function scanSqlStyle(source, includeDirectives = false) {
  const comments = [];
  let index = 0;
  let line = 1;
  const advance = (n = 1) => {
    for (let i = 0; i < n && index < source.length; i += 1) {
      if (source[index] === "\n") line += 1;
      index += 1;
    }
  };
  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];
    if (ch === "'" || ch === '"') {
      const escapeLit = ch === "'" && index > 0 && /[eE]/.test(source[index - 1]);
      advance(1);
      while (index < source.length) {
        if (source[index] === ch && source[index + 1] === ch) advance(2);
        else if (escapeLit && source[index] === "\\") advance(2);
        else if (source[index] === ch) {
          advance(1);
          break;
        } else advance(1);
      }
    } else if (ch === "-" && next === "-") {
      const startLine = line;
      const start = index;
      while (index < source.length && !isLineBreak(source[index])) advance(1);
      const text = source.slice(start, index).trim();
      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });
    } else if (ch === "/" && next === "*") {
      const startLine = line;
      const start = index;
      advance(2);
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) advance(1);
      advance(2);
      const text = source.slice(start, index).trim();
      if (includeDirectives || !SQL_DIRECTIVE.test(text)) comments.push({ line: startLine, text });
    } else {
      advance(1);
    }
  }
  return comments;
}

export function stripCommentsKeepStrings(source, ext = "") {
  return scanCStyle(String(source ?? ""), { maskStrings: false, ext }).scrubbed;
}

export function maskStringsAndComments(source, ext = "") {
  return scanCStyle(String(source ?? ""), { maskStrings: true, ext }).scrubbed;
}

export function findComments(source, path = "", { includeDirectives = false } = {}) {
  const text = String(source ?? "");
  const ext = extOf(path);
  if (HASH_EXTENSIONS.has(ext)) return scanHashStyle(text, ext, includeDirectives);
  if (SQL_EXTENSIONS.has(ext)) return scanSqlStyle(text, includeDirectives);
  return scanCStyle(text, { ext, includeDirectives }).comments;
}

export function newComments(before, after, path = "") {
  const remaining = new Map();
  for (const comment of findComments(before, path)) remaining.set(comment.text, (remaining.get(comment.text) ?? 0) + 1);
  return findComments(after, path).filter((comment) => {
    const count = remaining.get(comment.text) ?? 0;
    if (count === 0) return true;
    remaining.set(comment.text, count - 1);
    return false;
  });
}
