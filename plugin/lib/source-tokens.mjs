const JS_TS_EXTENSIONS = new Set(["", "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"]);
const REGEX_AFTER_WORD = new Set([
  "return",
  "typeof",
  "instanceof",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
  "case",
  "do",
  "else",
  "yield",
  "await",
]);
const CONTROL_PAREN_WORDS = new Set(["if", "while", "for", "with"]);
const BLOCK_AFTER_PAREN_WORDS = new Set(["if", "while", "for", "with", "switch", "catch"]);
const BLOCK_AFTER_WORD = new Set(["else", "do", "try", "finally"]);
const NON_BLOCK_BEFORE_BRACE = new Set(["extends", "as", "satisfies", "is", "asserts"]);
const NON_LABEL_WORDS = new Set(["const", "let", "var", "return", "throw", "export", "import", "function", "class", "type", "interface", "enum", "namespace", "module", "async", "await", "yield", "new", "delete", "typeof", "void", "if", "else", "for", "while", "do", "switch", "try", "catch", "finally", "case"]);
const IDENT_START = /[A-Za-z_$]/;
const IDENT_PART = /[\w$]/;
const DIGIT = /[0-9]/;

export const isLineBreak = (ch) => ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";

export function nextLineBreak(source, from) {
  for (let i = from; i < source.length; i += 1) {
    if (isLineBreak(source[i])) return i;
  }
  return -1;
}

export function scanCStyleSource(source, { maskStrings = false, ext = "" } = {}) {
  const comments = [];
  const out = [];
  const rawBacktick = ext === "go";
  const templateBacktick = !rawBacktick && ext !== "rs" && ext !== "sol" && ext !== "java" && ext !== "cs";
  const hasRegexLiterals = JS_TS_EXTENSIONS.has(ext);
  const isJsx = ext === "jsx" || ext === "tsx";
  let index = 0;
  let line = 1;
  let prevCh = "";
  let regexAllowed = true;
  let stmtStart = true;
  let afterDot = false;
  let prevWord = "";
  let expectBlockBrace = false;
  let hadLineBreak = false;
  let labelCandidate = false;
  let inCaseHeader = false;
  const stack = [];

  const emit = (str, mask = false) => {
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (isLineBreak(ch) && !(ch === "\n" && prevCh === "\r")) line += 1;
      prevCh = ch;
      out.push(mask && !isLineBreak(ch) ? " " : ch);
    }
    index += str.length;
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
      else if (char === "]") inClass = false;
      else if (char === "/" && !inClass) break;
      emit(char, maskStrings);
    }
    if (index < source.length && source[index] === "/") emit(source[index]);
    while (index < source.length && /[a-z]/i.test(source[index])) emit(source[index], maskStrings);
    regexAllowed = false;
    stmtStart = false;
    afterDot = false;
    prevWord = "";
    expectBlockBrace = false;
    hadLineBreak = false;
    labelCandidate = false;
  };

  const skipQuoted = (quote) => {
    if (ext === "rs" && quote === "'") {
      const charLit = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n\r])'/.exec(source.slice(index));
      if (charLit) emit(charLit[0], maskStrings);
      else emit("'");
      regexAllowed = false;
      stmtStart = false;
      afterDot = false;
      prevWord = "";
      hadLineBreak = false;
      labelCandidate = false;
      return;
    }
    emit(source[index]);
    while (index < source.length && source[index] !== quote) {
      if (source[index] === "\\" && !(rawBacktick && quote === "`")) {
        const step = source[index + 1] === "\r" && source[index + 2] === "\n" ? 3 : 2;
        emit(source.slice(index, Math.min(source.length, index + step)), maskStrings);
        continue;
      }
      if ((source[index] === "\n" || source[index] === "\r") && quote !== "`") break;
      if (quote === "`" && templateBacktick && source[index] === "$" && source[index + 1] === "{") {
        emit("${", maskStrings);
        const saved = { regexAllowed, stmtStart, afterDot, prevWord, expectBlockBrace, hadLineBreak, labelCandidate, inCaseHeader };
        stack.push({ kind: "template", saved });
        regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        inCaseHeader = false;
        scanTokens(true);
        continue;
      }
      emit(source[index], maskStrings);
    }
    if (index < source.length && source[index] === quote) emit(source[index]);
    regexAllowed = false;
    stmtStart = false;
    afterDot = false;
    prevWord = "";
    expectBlockBrace = false;
    hadLineBreak = false;
    labelCandidate = false;
  };

  const skipRustRawString = () => {
    const m = /^(?:b?r)(#*)"/.exec(source.slice(index));
    if (!m) return false;
    const hashes = m[1];
    emit(m[0], false);
    const close = `"${hashes}`;
    while (index < source.length && !source.startsWith(close, index)) {
      emit(source[index], maskStrings);
    }
    if (source.startsWith(close, index)) emit(close, false);
    regexAllowed = false;
    stmtStart = false;
    afterDot = false;
    prevWord = "";
    hadLineBreak = false;
    labelCandidate = false;
    return true;
  };

  function scanTokens(stopAtTemplateClose) {
    while (index < source.length) {
      const char = source[index];
      const next = source[index + 1];

      if (char === " " || char === "\t" || char === "\f" || char === "\v" || isLineBreak(char)) {
        if (isLineBreak(char)) hadLineBreak = true;
        emit(char);
        continue;
      }

      if (char === "/" && next === "/") {
        const startLine = line;
        const end = nextLineBreak(source, index);
        const slice = source.slice(index, end === -1 ? source.length : end);
        emit(slice, true);
        comments.push({ line: startLine, text: slice.trim() });
        continue;
      }

      if (char === "/" && next === "*") {
        const startLine = line;
        const close = source.indexOf("*/", index + 2);
        const slice = source.slice(index, close === -1 ? source.length : close + 2);
        if (nextLineBreak(slice, 0) !== -1) hadLineBreak = true;
        emit(slice, true);
        comments.push({ line: startLine, text: slice.trim() });
        continue;
      }

      if (ext === "rs" && (char === "r" || (char === "b" && next === "r")) && skipRustRawString()) {
        continue;
      }

      if (char === '"' || char === "'" || char === "`") {
        skipQuoted(char);
        continue;
      }

      if (isJsx && char === "<" && next === "/") {
        emit("</");
        regexAllowed = false;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "/") {
        if (hasRegexLiterals && regexAllowed) {
          skipRegex();
        } else if (next === "=") {
          emit("/=");
          regexAllowed = true;
          stmtStart = false;
          afterDot = false;
          prevWord = "";
          expectBlockBrace = false;
          hadLineBreak = false;
          labelCandidate = false;
        } else {
          emit("/");
          regexAllowed = true;
          stmtStart = false;
          afterDot = false;
          prevWord = "";
          expectBlockBrace = false;
          hadLineBreak = false;
          labelCandidate = false;
        }
        continue;
      }

      if (IDENT_START.test(char)) {
        let end = index + 1;
        while (end < source.length && IDENT_PART.test(source[end])) end += 1;
        const word = source.slice(index, end);
        emit(word);
        if (afterDot) {
          regexAllowed = false;
          stmtStart = false;
          afterDot = false;
          prevWord = "";
          expectBlockBrace = false;
          labelCandidate = false;
        } else {
          if (word === "case") inCaseHeader = true;
          labelCandidate = word === "default" || (stmtStart && !NON_LABEL_WORDS.has(word));
          regexAllowed = REGEX_AFTER_WORD.has(word);
          expectBlockBrace = BLOCK_AFTER_WORD.has(word);
          stmtStart = false;
          afterDot = false;
          prevWord = word;
        }
        hadLineBreak = false;
        continue;
      }

      if (DIGIT.test(char)) {
        let end = index + 1;
        while (end < source.length && /[\w.]/.test(source[end])) end += 1;
        emit(source.slice(index, end));
        regexAllowed = false;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "(") {
        const isControl = !afterDot && CONTROL_PAREN_WORDS.has(prevWord);
        const isBlockHeader = !afterDot && BLOCK_AFTER_PAREN_WORDS.has(prevWord);
        stack.push({ kind: "paren", isControl, isBlockHeader });
        emit("(");
        regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === ")") {
        emit(")");
        let frame = null;
        while (stack.length && stack[stack.length - 1].kind !== "template") {
          const popped = stack.pop();
          if (popped.kind === "paren") {
            frame = popped;
            break;
          }
        }
        regexAllowed = Boolean(frame?.isControl);
        stmtStart = Boolean(frame?.isControl);
        expectBlockBrace = Boolean(frame?.isBlockHeader);
        afterDot = false;
        prevWord = "";
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "{") {
        const isBlock = stmtStart || expectBlockBrace || (!regexAllowed && !NON_BLOCK_BEFORE_BRACE.has(prevWord));
        stack.push({ kind: "brace", isBlock });
        emit("{");
        regexAllowed = true;
        stmtStart = isBlock;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        inCaseHeader = false;
        continue;
      }

      if (char === "}") {
        if (stopAtTemplateClose && stack.length && stack[stack.length - 1].kind === "template") {
          const frame = stack.pop();
          emit("}", maskStrings);
          regexAllowed = frame.saved.regexAllowed;
          stmtStart = frame.saved.stmtStart;
          afterDot = frame.saved.afterDot;
          prevWord = frame.saved.prevWord;
          expectBlockBrace = frame.saved.expectBlockBrace;
          hadLineBreak = frame.saved.hadLineBreak;
          labelCandidate = frame.saved.labelCandidate;
          inCaseHeader = frame.saved.inCaseHeader;
          return;
        }
        emit("}");
        let frame = null;
        while (stack.length && stack[stack.length - 1].kind !== "template") {
          const popped = stack.pop();
          if (popped.kind === "brace") {
            frame = popped;
            break;
          }
        }
        const wasBlock = Boolean(frame?.isBlock);
        regexAllowed = wasBlock;
        stmtStart = wasBlock;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        inCaseHeader = false;
        continue;
      }

      if (char === "[") {
        stack.push({ kind: "bracket" });
        emit("[");
        regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "]") {
        emit("]");
        while (stack.length && stack[stack.length - 1].kind !== "template") {
          const popped = stack.pop();
          if (popped.kind === "bracket") break;
        }
        regexAllowed = false;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "+" && next === "+") {
        emit("++");
        if (hadLineBreak) regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "-" && next === "-") {
        emit("--");
        if (hadLineBreak) regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "!" && next !== "=") {
        emit("!");
        if (hadLineBreak) regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "=" && next === ">") {
        emit("=>");
        regexAllowed = true;
        stmtStart = false;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = true;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === "?" && next === "." && !DIGIT.test(source[index + 2] ?? "")) {
        emit("?.");
        regexAllowed = false;
        stmtStart = false;
        afterDot = true;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === ".") {
        if (next === "." && source[index + 2] === ".") {
          emit("...");
          regexAllowed = true;
          stmtStart = false;
          afterDot = false;
        } else {
          emit(".");
          regexAllowed = false;
          stmtStart = false;
          afterDot = true;
        }
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        continue;
      }

      if (char === ";") {
        emit(";");
        regexAllowed = true;
        stmtStart = true;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        inCaseHeader = false;
        continue;
      }

      if (char === ":") {
        const top = stack[stack.length - 1];
        const inBlockOrTop = !top || (top.kind === "brace" && top.isBlock);
        const isStmtColon = inBlockOrTop && (labelCandidate || inCaseHeader);
        emit(":");
        regexAllowed = true;
        stmtStart = isStmtColon;
        afterDot = false;
        prevWord = "";
        expectBlockBrace = false;
        hadLineBreak = false;
        labelCandidate = false;
        inCaseHeader = false;
        continue;
      }

      emit(char);
      regexAllowed = true;
      stmtStart = false;
      afterDot = false;
      prevWord = "";
      expectBlockBrace = false;
      hadLineBreak = false;
      labelCandidate = false;
    }
  }

  if (source.startsWith("#!")) {
    const end = nextLineBreak(source, 0);
    emit(source.slice(0, end === -1 ? source.length : end), true);
  }
  scanTokens(false);
  return { comments, scrubbed: out.join("") };
}
