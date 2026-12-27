import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { commonDir, originSlug } from "./app-run-record.mjs";
import { atomicWriteSync, logGate } from "./hook-io.mjs";
import { profileDir } from "./profile-config.mjs";
import { parseArgs } from "./publish-args.mjs";
import { withoutRedirects } from "./shell-program-arguments.mjs";
import { expandHome, substitutions, tokenize, walkCommands } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";
import { asksNow } from "./typed-request.mjs";
import { collapseDisplayPadding } from "./unicode-safety.mjs";
import { lastUserWords, optionLabels, questionsOf, withoutOtherVoices } from "./user-words.mjs";

export const LINEAGE_ENV = "TEDY_TURN_LINEAGE";

export const STAGED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const GRANT_TTL_MS = 15 * 60 * 1000;
export const LEASE_TTL_MS = 30 * 60 * 1000;
export const AUTO_TTL_MS = 3 * 60 * 60 * 1000;

const APPROVAL_CODE = /\[AP-([^\]<>\s]{1,40})\]/g;
const REFUSAL_WORD = /(?<![\p{L}\p{N}_/-])(?:hold|cancel|reject|skip|edit|reword|trim|drop|abort|no|not|don['’]?t|nope|never|stop|pause|defer|hoãn|hủy|huỷ|dừng|sửa|cắt\s+bớt|không|chưa|khoan|thôi|đừng|tránh|cấm|chớ|khỏi|avoid|instead|rather|tomorrow|myself|(?<!thứ\s)tự(?!\s+động))(?![\p{L}\p{N}_-])|^(?:keep|leave|wait|later|giữ|để|chờ|đợi|bỏ|tạm)(?![\p{L}\p{N}_-])|(?<![\p{L}\p{N}_-])(?:sau|mai|later)$/iu;
const LOOKS_FIRST = /^(?:(?:anh|em|tôi|mình|chỉ|cứ|only|just)\s+)*(?:xem|đọc|review|kiểm|rà|soát|check|look|read|inspect|verify|test|thử|hỏi|ask|đo|so\s+sánh|chạy\s+(?:lại\s+)?(?:test\p{L}*|thử|app|e2e|\/?verify))(?![\p{L}\p{N}_-])/iu;
const LEASE_OPTION = /(?:30\s*(?:phút|min)|\blease\b|phiên này|this session)/i;
const naming = (words) => new RegExp(`(?<![\\p{L}\\p{N}_-]|(?:trước\\s+khi|before)\\s+)(?:${words})(?![\\p{L}\\p{N}_-]|\\s+notes?)`, "iu");
const GOES_AHEAD = naming("merge|gộp|squash|ready|release|phát\\s+hành|push|đẩy|publish|đăng|gửi|deploy|ship|duyệt|approve|allow|cho\\s+phép|đồng\\s+ý|làm|ok|okay|yes|go");
const AUTONOMOUS_ON = /\b(?:don'?t stop|going to bed|run until done|be fully autonomous|--autonomous)\b|(?:đừng dừng|chạy thẳng không dừng|chạy hết đến cuối)/i;
const AUTONOMOUS_OFF = /\b(?:stop autonomous|no autonomous)\b|(?:dừng chạy thẳng|tắt chạy thẳng)/i;
const VALUE_FILE_FLAGS = new Set(["--body-file", "-F", "--input", "--file"]);
const GH_PR_VALUE_FLAGS = new Set(["--repo", "-R", "--body", "-b", "--body-file", "-F", "--subject", "-t", "--author-email", "-A", "--match-head-commit"]);
const VI_IMPERATIVE_PARTICLE = "(?:luôn|ngay|liền|lẹ|gấp|nốt|đi|giúp|giùm|dùm|hộ|nhé|nhá|nha|cho\\s+(?:tôi|anh|em|mình))";
const PR_INTENT_FILLER_WORD = "(?:luôn|ngay|liền|lẹ|gấp|nốt|tiếp|lại|số|đi|giúp|giùm|dùm|hộ|cho|tôi|anh|em|mình|nhé|nha|cái|now|please|pls|prs?|pull\\s+requests?|(?:tất\\s+cả|mấy|các|all|this|the)\\s+(?:pull\\s+requests?|prs?))";
const PR_INTENT_FILLERS = `(?:\\s+${PR_INTENT_FILLER_WORD}){0,5}`;
const PR_INTENT_FIRST_TARGET = "(?:([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)#(\\d+)|(?:(?:pull\\s+requests?|prs?)\\s+#?|#)(\\d+)|\\d+(?!\\d|\\s*(?:prs?|pull|cái|commits?|files?|branch(?:es)?|nhánh|tasks?)(?=$|[^\\p{L}\\p{N}_])))";
const PR_INTENT_NEXT_TARGET = "(?:(?:\\s*(?:,|/|&|\\+|(?<=^|[^\\p{L}\\p{N}_])và(?=$|[^\\p{L}\\p{N}_])|\\band\\b)\\s*|\\s+)(?:([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)#(\\d+)|(?:(?:pull\\s+requests?|prs?)\\s+#?|#)(\\d+)))";
const PR_INTENT_BARE_RUN = "(?:\\s*(?:,|(?<=[^\\p{L}\\p{N}_])và(?=\\s)|\\band\\b)\\s*\\d{1,4})+(?=\\s*(?:$|[;!,.\\n]|(?:và|and|then|please|pls|đi|luôn|ngay|nhé|nha|giúp|giùm|hộ|cho|rồi|vào|into)(?=$|[^\\p{L}\\p{N}_])))";
const PR_INTENT_LIST = `${PR_INTENT_FIRST_TARGET}(?:${PR_INTENT_NEXT_TARGET}|${PR_INTENT_BARE_RUN})*`;
const PR_MERGE_LEADING_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}_/-])(?:(?:merge|gộp)${PR_INTENT_FILLERS}|merged\\s+${VI_IMPERATIVE_PARTICLE}(?:\\s+${PR_INTENT_FILLER_WORD}){0,4})\\s+(${PR_INTENT_LIST})(?=$|[^\\p{L}\\p{N}_])`, "giu");
const PR_READY_LEADING_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}_/-])ready${PR_INTENT_FILLERS}\\s+(${PR_INTENT_LIST})(?=$|[^\\p{L}\\p{N}_])`, "giu");
const PR_MERGE_SUFFIX_RE = new RegExp(`(?:^|[^\\p{L}\\p{N}_/-])(?:([A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)#(\\d+)|(?:(?:pull\\s+request|pr)\\s+#?|#)(\\d+))\\s+(?:(?:merge|gộp)(?:\\s+${VI_IMPERATIVE_PARTICLE}(?=$|[^\\p{L}\\p{N}_])|(?=$|[.!\\n;]))|merged\\s+${VI_IMPERATIVE_PARTICLE}(?=$|[^\\p{L}\\p{N}_]))`, "giu");
const PR_TARGET_ITEM_RE = /([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)|(?:(?:pull\s+requests?|prs?)\s+)?#?(\d+)/gi;
const PR_REVIEW_MERGE_RE = /\/tedy[-:]review-pr\s+#?(\d+)\b[^\n]*--merge\b/gi;
const LITERAL_GH_REPO_RE = /^(?:[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BENIGN_LEADING_ENV_RE = /^NODE_OPTIONS=(?:--dns-result-order=ipv4first|"--dns-result-order=ipv4first"|'--dns-result-order=ipv4first')[ \t]+(?=\S)/;
const LITERAL_UNQUOTED_FORBIDDEN = /[$`\\*?[\]{}();&|<>#!~\n\r]/;
const LITERAL_DOUBLE_FORBIDDEN = /[$`\\!\n\r]/;

export const grantsDir = (state = stateDir()) => join(state, "grants");
export const stagedDir = (state = stateDir()) => join(grantsDir(state), "staged");
export const outboxDir = (state = stateDir()) => join(grantsDir(state), "outbox");
export const intentsDir = (state = stateDir()) => join(grantsDir(state), "turn-intents");

export function canonicalCwd(cwd) {
  const abs = resolve(cwd || process.cwd());
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

const ACTIVE_LOCK_STALE_MS = 5_000;
const MAX_SUMMARY = 1_200;
const LOCK_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function withActiveLock(oDir, fn) {
  ensurePrivateDir(oDir);
  const lockFile = join(oDir, "_active.lock");
  let acquired = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const fd = openSync(lockFile, "wx", 0o600);
      try {
        writeFileSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      acquired = true;
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") break;
      try {
        if (Date.now() - statSync(lockFile).mtimeMs > ACTIVE_LOCK_STALE_MS) {
          rmSync(lockFile, { force: true });
          continue;
        }
      } catch (statErr) {
        if (statErr?.code === "ENOENT") continue;
      }
      Atomics.wait(LOCK_SLEEP_BUF, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    if (acquired) rmSync(lockFile, { force: true });
  }
}

export function pruneActiveSession(session, { state = stateDir(), now = Date.now() } = {}) {
  if (!session || session === "default") return;
  const oDir = outboxDir(state);
  const activeFile = join(oDir, "_active.json");
  if (!existsSync(activeFile)) return;
  withActiveLock(oDir, () => {
    if (!existsSync(activeFile)) return;
    try {
      const prev = JSON.parse(readFileSync(activeFile, "utf8"));
      const byCwd = {};
      if (prev?.byCwd && typeof prev.byCwd === "object") {
        for (const [dirKey, entry] of Object.entries(prev.byCwd)) {
          if (entry && entry.session !== session && typeof entry.updatedAt === "number" && now - entry.updatedAt < STAGED_TTL_MS && entry.session) {
            byCwd[dirKey] = entry;
          }
        }
      }
      const remaining = Object.entries(byCwd).sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
      if (!remaining.length && prev?.session === session) {
        rmSync(activeFile, { force: true });
        return;
      }
      const nextTop = remaining[0];
      const topSession = prev?.session === session ? nextTop?.[1]?.session ?? "default" : prev?.session ?? "default";
      const topCwd = prev?.session === session ? nextTop?.[0] ?? null : prev?.cwd ?? null;
      const topUpdated = prev?.session === session ? nextTop?.[1]?.updatedAt ?? now : prev?.updatedAt ?? now;
      writeAtomicJson(activeFile, { session: topSession, cwd: topCwd, updatedAt: topUpdated, byCwd: Object.fromEntries(remaining) });
    } catch {
      rmSync(activeFile, { force: true });
    }
  });
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const plainLabel = (label) => String(label ?? "").replace(/\[AP-[^\]]*\]/g, " ").trim().replace(/^\(Recommended\)\s+|\s+\(Recommended\)$/g, "").trim();
export const refusalWord = (label) => REFUSAL_WORD.exec(plainLabel(label))?.[0] ?? null;
export const approvalCodes = (text) => [...new Set([...String(text ?? "").matchAll(APPROVAL_CODE)].map((match) => match[1]))];
export const isMultiSelect = (question) => Boolean(question?.multiSelect || question?.is_multi_select);
const sameCodes = (left, right) => left.length === right.length && left.every((code) => right.includes(code));
const goesAhead = (label) => GOES_AHEAD.test(plainLabel(label));
const rivals = (label) => !refusalWord(label) && !LEASE_OPTION.test(label) && goesAhead(label);
export const namesLease = (staged, label) => Boolean(staged.leaseEligible && staged.leaseScope && label.includes(staged.leaseScope));

export function optionReleases(question) {
  const labels = optionLabels(question);
  const many = isMultiSelect(question);
  const asked = approvalCodes(question?.question);
  const own = labels.map(approvalCodes);
  const firstApproves = !many && !own.some((codes) => codes.length) && !LOOKS_FIRST.test(plainLabel(labels[0])) && (goesAhead(labels[0]) || !labels.slice(1).some(rivals));
  return labels.map((label, index) => {
    const lease = LEASE_OPTION.test(label);
    const second = !many && index > 0 && (!own[index].length || own.slice(0, index).some((codes, before) => !refusalWord(labels[before]) && sameCodes(codes, own[index])));
    const releases = labels.length > 1 && !refusalWord(label) && (second ? lease : own[index].length > 0 || firstApproves);
    return { label, lease, second, codes: !releases ? [] : own[index].length ? own[index] : asked };
  });
}

function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
}

function writeAtomicJson(file, payload) {
  atomicWriteSync(file, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
}

export function rootSession(input) {
  const raw = input?.agy?.rootConversationId || input?.session_id || "default";
  return String(raw).replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 96) || "default";
}

function hashFileIfPresent(path) {
  try {
    if (!statSync(path).isFile()) return null;
    return sha256(readFileSync(path));
  } catch {
    return null;
  }
}

function collectBatchFileHashes(batchPath, baseDir) {
  const hashes = {};
  const batchHash = hashFileIfPresent(batchPath);
  if (!batchHash) return hashes;
  hashes[batchPath] = batchHash;
  try {
    const parsed = JSON.parse(readFileSync(batchPath, "utf8"));
    for (const item of Array.isArray(parsed?.items) ? parsed.items : []) {
      if (!Array.isArray(item)) continue;
      for (let index = 2; index < item.length; index += 1) {
        const word = String(item[index]);
        if (VALUE_FILE_FLAGS.has(word) && item[index + 1]) {
          const filePath = resolve(baseDir, expandHome(String(item[index + 1])));
          const digest = hashFileIfPresent(filePath);
          if (digest) hashes[filePath] = digest;
          index += 1;
          continue;
        }
        if (!word.startsWith("-")) {
          const candidate = resolve(baseDir, expandHome(word));
          const digest = hashFileIfPresent(candidate);
          if (digest) hashes[candidate] = digest;
        }
      }
    }
  } catch (err) {
    if (err?.code !== "ENOENT") logGate({ hook: "action-grant", decision: "warn", reason: `batch hash read skipped: ${err?.code || "invalid-json"}` });
  }
  return hashes;
}

function readPreviewRecord(state, hash) {
  if (!hash || !/^[0-9a-f]{16}$/.test(hash)) return null;
  try {
    return JSON.parse(readFileSync(join(state, "infra-previews", `${hash}.json`), "utf8"));
  } catch {
    return null;
  }
}

function commandFileHashes(commandText, cwd, state) {
  const hashes = {};
  const { parts } = walkCommands(commandText, cwd);
  for (const { text, dir } of parts) {
    const quoted = [];
    const tokens = withoutRedirects(tokenize(text, quoted), quoted);
    const publishBatchAt = tokens.findIndex((token) => /(?:^|\/)publish-batch\.mjs$/.test(token));
    if (publishBatchAt !== -1) {
      const [file] = parseArgs(tokens.slice(publishBatchAt + 1)).positional;
      if (file) Object.assign(hashes, collectBatchFileHashes(resolve(dir, expandHome(file)), dir));
    }
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (VALUE_FILE_FLAGS.has(token) && tokens[index + 1]) {
        const filePath = resolve(dir, expandHome(tokens[index + 1]));
        const digest = hashFileIfPresent(filePath);
        if (digest) hashes[filePath] = digest;
        index += 1;
        continue;
      }
      if (token === "--preview" && tokens[index + 1]) {
        const record = readPreviewRecord(state, tokens[index + 1]);
        if (record) hashes[`preview:${tokens[index + 1]}`] = sha256(JSON.stringify(record));
        index += 1;
        continue;
      }
      if (!token.startsWith("-") && /\.(?:md|json|txt)$/i.test(token)) {
        const candidate = resolve(dir, expandHome(token));
        const digest = hashFileIfPresent(candidate);
        if (digest) hashes[candidate] = digest;
      }
    }
  }
  return Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
}

function parseLiteralWords(text) {
  const words = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && (text[i] === " " || text[i] === "\t")) i += 1;
    if (i >= n) break;
    let word = "";
    let hasContent = false;
    while (i < n && text[i] !== " " && text[i] !== "\t") {
      const ch = text[i];
      if (ch === "'") {
        const end = text.indexOf("'", i + 1);
        if (end === -1) return null;
        const inner = text.slice(i + 1, end);
        if (/[\n\r]/.test(inner)) return null;
        word += inner;
        hasContent = true;
        i = end + 1;
        continue;
      }
      if (ch === '"') {
        const end = text.indexOf('"', i + 1);
        if (end === -1) return null;
        const inner = text.slice(i + 1, end);
        if (LITERAL_DOUBLE_FORBIDDEN.test(inner)) return null;
        word += inner;
        hasContent = true;
        i = end + 1;
        continue;
      }
      if (LITERAL_UNQUOTED_FORBIDDEN.test(ch)) return null;
      word += ch;
      hasContent = true;
      i += 1;
    }
    if (hasContent) words.push(word);
  }
  return words;
}

function scanTopLevel(text) {
  const operators = [];
  const outputRedirects = [];
  const stack = [];
  let hasHeredoc = false;
  let hasTopNewline = false;
  let trailing2to1At = -1;
  let wordStart = true;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    const top = stack.at(-1);

    if (top === "'") {
      if (ch === "'") stack.pop();
      wordStart = false;
      continue;
    }
    if (top === "$'") {
      if (ch === "\\") {
        if (i + 1 >= text.length) return { unclosed: true };
        i += 1;
        continue;
      }
      if (ch === "'") stack.pop();
      wordStart = false;
      continue;
    }
    if (top === '"') {
      if (ch === "\\") {
        if (i + 1 >= text.length) return { unclosed: true };
        i += 1;
        continue;
      }
      if (ch === '"') {
        stack.pop();
        wordStart = false;
      } else if (ch === "$" && next === "(") {
        stack.push(")");
        i += 1;
        wordStart = true;
      } else if (ch === "$" && next === "{") {
        stack.push('"${"');
        i += 1;
        wordStart = false;
      } else if (ch === "`") {
        stack.push("`");
        wordStart = false;
      } else {
        wordStart = false;
      }
      continue;
    }
    if (top === '"${"') {
      if (ch === "\\") {
        if (i + 1 >= text.length) return { unclosed: true };
        i += 1;
        continue;
      }
      if (ch === "}") {
        stack.pop();
        wordStart = false;
      } else if (ch === '"') {
        stack.push('"');
        wordStart = false;
      } else if (ch === "$" && next === "(") {
        stack.push(")");
        i += 1;
        wordStart = true;
      } else if (ch === "$" && next === "{") {
        stack.push('"${"');
        i += 1;
        wordStart = false;
      } else if (ch === "`") {
        stack.push("`");
        wordStart = false;
      } else {
        wordStart = false;
      }
      continue;
    }
    if (top === "`") {
      if (ch === "\\") {
        if (i + 1 >= text.length) return { unclosed: true };
        i += 1;
        continue;
      }
      if (ch === "`") stack.pop();
      wordStart = false;
      continue;
    }

    if (ch === "\\") {
      if (i + 1 >= text.length) return { unclosed: true };
      i += 1;
      wordStart = false;
      continue;
    }
    if (top === ")" && ch === "#" && wordStart) {
      const nl = text.indexOf("\n", i);
      if (nl === -1) return { unclosed: true };
      i = nl;
      wordStart = true;
      continue;
    }
    if (top === ")" && ch === "<" && next === "<") {
      if (text[i + 2] === "<") {
        i += 2;
      } else {
        hasHeredoc = true;
        i += 1;
      }
      wordStart = false;
      continue;
    }
    if (ch === "$" && next === "'") {
      stack.push("$'");
      i += 1;
      wordStart = false;
      continue;
    }
    if (ch === "'") {
      stack.push("'");
      wordStart = false;
      continue;
    }
    if (ch === '"') {
      stack.push('"');
      wordStart = false;
      continue;
    }
    if (ch === "`") {
      stack.push("`");
      wordStart = false;
      continue;
    }
    if ((ch === "$" || ch === "<" || ch === ">") && next === "(") {
      if (ch === ">" && stack.length === 0) outputRedirects.push(i);
      stack.push(")");
      i += 1;
      wordStart = true;
      continue;
    }
    if (ch === "$" && next === "{") {
      stack.push("}");
      i += 1;
      wordStart = false;
      continue;
    }
    if (ch === "(") {
      stack.push(")");
      wordStart = true;
      continue;
    }
    if (ch === ")") {
      if (top !== ")") return { unclosed: true };
      stack.pop();
      wordStart = false;
      continue;
    }
    if (ch === "}" && top === "}") {
      stack.pop();
      wordStart = false;
      continue;
    }
    if (stack.length > 0) {
      wordStart = /[\s;&|]/.test(ch);
      continue;
    }

    if (ch === "#" && wordStart) {
      const nl = text.indexOf("\n", i);
      if (nl === -1) break;
      hasTopNewline = true;
      operators.push({ kind: "\n", start: nl, end: nl + 1 });
      i = nl;
      wordStart = true;
      continue;
    }
    if (ch === "\n") {
      hasTopNewline = true;
      operators.push({ kind: "\n", start: i, end: i + 1 });
      wordStart = true;
      continue;
    }
    if (ch === " " || ch === "\t") {
      wordStart = true;
      continue;
    }
    if (ch === "<" && next === "<" && text[i + 2] === "<") {
      i += 2;
      wordStart = false;
      continue;
    }
    if (ch === "<" && next === "<") {
      hasHeredoc = true;
      i += 1;
      wordStart = false;
      continue;
    }
    if (ch === "2" && i > 0 && wordStart && text.slice(i, i + 4) === "2>&1" && i + 4 === text.length) {
      trailing2to1At = i;
      i += 3;
      wordStart = false;
      continue;
    }
    if (ch === "&" && next === ">") {
      outputRedirects.push(i);
      i += text[i + 2] === ">" ? 2 : 1;
      wordStart = false;
      continue;
    }
    if (ch === ">") {
      outputRedirects.push(i);
      if (next === "&" || next === ">" || next === "|") i += 1;
      wordStart = false;
      continue;
    }
    if (ch === "<") {
      if (next === "&" || next === ">") i += 1;
      wordStart = false;
      continue;
    }
    if (ch === "&" && next === "&") {
      operators.push({ kind: "&&", start: i, end: i + 2 });
      i += 1;
      wordStart = true;
      continue;
    }
    if (ch === "|" && next === "|") {
      operators.push({ kind: "||", start: i, end: i + 2 });
      i += 1;
      wordStart = true;
      continue;
    }
    if (ch === "|" && next === "&") {
      operators.push({ kind: "|&", start: i, end: i + 2 });
      i += 1;
      wordStart = true;
      continue;
    }
    if (ch === "|") {
      operators.push({ kind: "|", start: i, end: i + 1 });
      wordStart = true;
      continue;
    }
    if (ch === ";") {
      operators.push({ kind: ";", start: i, end: i + 1 });
      wordStart = true;
      continue;
    }
    if (ch === "&") {
      operators.push({ kind: "&", start: i, end: i + 1 });
      wordStart = true;
      continue;
    }
    wordStart = false;
  }

  if (stack.length > 0) return { unclosed: true };
  return { unclosed: false, operators, outputRedirects, hasHeredoc, hasTopNewline, trailing2to1At };
}

function isBenignReadOnlyFilter(words) {
  if (!Array.isArray(words) || words.length === 0) return false;
  const cmd = words[0];
  if (cmd === "cat") return words.length === 1;
  if (cmd === "wc") {
    for (let i = 1; i < words.length; i += 1) {
      if (!/^-[lwcmL]+$/.test(words[i])) return false;
    }
    return true;
  }
  if (cmd === "tail" || cmd === "head") {
    const countRe = cmd === "tail" ? /^[+-]?\d+$/ : /^\d+$/;
    const gluedFlagRe = cmd === "tail" ? /^-[nc][+-]?\d+$/ : /^-[nc]\d+$/;
    const longFlagRe = cmd === "tail" ? /^--(?:lines|bytes)=[+-]?\d+$/ : /^--(?:lines|bytes)=\d+$/;
    const shortNumRe = cmd === "tail" ? /^[-+]\d+$/ : /^-\d+$/;
    let seenShortNum = false;
    for (let i = 1; i < words.length; i += 1) {
      const w = words[i];
      if (i === 1 && shortNumRe.test(w)) {
        seenShortNum = true;
        continue;
      }
      if (!seenShortNum && (gluedFlagRe.test(w) || longFlagRe.test(w))) continue;
      if (w === "-q" || w === "--quiet" || w === "--silent") continue;
      if (!seenShortNum && (w === "-n" || w === "-c") && i + 1 < words.length && countRe.test(words[i + 1])) {
        i += 1;
        continue;
      }
      return false;
    }
    return true;
  }
  if (cmd === "cut") {
    const rangeRe = /^(?:\d+-\d+|\d+-|-\d+|\d+)(?:,(?:\d+-\d+|\d+-|-\d+|\d+))*$/;
    let sawMode = false;
    for (let i = 1; i < words.length; i += 1) {
      const w = words[i];
      if (w === "-s" || w === "--only-delimited" || w === "-n" || w === "--complement" || w === "-z" || w === "--zero-terminated") continue;
      if ((w === "-c" || w === "-b" || w === "-f") && i + 1 < words.length && rangeRe.test(words[i + 1])) {
        sawMode = true;
        i += 1;
        continue;
      }
      if (/^-[cbf]/.test(w) && rangeRe.test(w.slice(2))) {
        sawMode = true;
        continue;
      }
      if (/^--(?:bytes|characters|fields)=/.test(w) && rangeRe.test(w.slice(w.indexOf("=") + 1))) {
        sawMode = true;
        continue;
      }
      if (w === "-d" && i + 1 < words.length && words[i + 1].length <= 1) {
        i += 1;
        continue;
      }
      if (/^-d.$/.test(w) || /^--delimiter=.?$/.test(w) || /^--output-delimiter=[^\n\r]{0,16}$/.test(w)) continue;
      return false;
    }
    return sawMode;
  }
  if (cmd === "grep") {
    const longBool = new Set([
      "--extended-regexp", "--fixed-strings", "--basic-regexp",
      "--ignore-case", "--invert-match", "--word-regexp", "--line-regexp",
      "--count", "--line-number", "--only-matching", "--quiet", "--silent",
      "--no-messages", "--no-filename", "--text",
    ]);
    let hasPattern = false;
    let seenPositional = false;
    let afterDoubleDash = false;
    for (let i = 1; i < words.length; i += 1) {
      const w = words[i];
      if (seenPositional) return false;
      if (!afterDoubleDash && w === "--") {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && w.startsWith("-")) {
        if (longBool.has(w) || /^-[EFGivwxcnoqsha]+$/.test(w)) continue;
        if ((w === "-e" || w === "--regexp") && i + 1 < words.length) {
          hasPattern = true;
          i += 1;
          continue;
        }
        if (w.startsWith("--regexp=") && w.length > 9) {
          hasPattern = true;
          continue;
        }
        if ((w === "-m" || w === "-A" || w === "-B" || w === "-C") && i + 1 < words.length && /^\d+$/.test(words[i + 1])) {
          i += 1;
          continue;
        }
        if (/^-[mABC]\d+$/.test(w) || /^--(?:max-count|after-context|before-context|context)=\d+$/.test(w)) continue;
        if (/^--color=(?:never|auto|always)$/.test(w)) continue;
        return false;
      }
      if (hasPattern || seenPositional) return false;
      seenPositional = true;
      hasPattern = true;
    }
    return hasPattern;
  }
  return false;
}

function literalCdTarget(head) {
  const words = parseLiteralWords(head);
  if (!words) return null;
  if (words.length === 2 && words[0] === "cd" && words[1] && !words[1].startsWith("-")) return words[1];
  if (words.length === 3 && words[0] === "cd" && words[1] === "--" && words[2] && words[2] !== "-") return words[2];
  return null;
}

export function canonicalizeShellForFingerprint(command, cwd) {
  const original = String(command ?? "").trim();
  const baseLogical = resolve(cwd || process.cwd());
  const baseCwd = canonicalCwd(baseLogical);
  if (!original) return { command: "", cwd: baseCwd };
  const initialScan = scanTopLevel(original);
  if (
    initialScan.unclosed ||
    initialScan.hasHeredoc ||
    initialScan.hasTopNewline ||
    initialScan.operators.some((op) => op.kind === "||" || op.kind === "&" || op.kind === "\n")
  ) {
    return { command: original, cwd: baseCwd };
  }

  let effectiveCwd = baseCwd;
  let text = original;

  const firstOp = initialScan.operators[0];
  const semicolons = initialScan.operators.filter((op) => op.kind === ";");
  if (semicolons.length > 0) {
    if (semicolons.length > 1 || firstOp?.kind !== ";" || initialScan.outputRedirects.some((pos) => pos < firstOp.start)) {
      return { command: original, cwd: baseCwd };
    }
    const head = text.slice(0, firstOp.start).trim();
    const tail = text.slice(firstOp.end).trim();
    const dir = tail ? literalCdTarget(head) : null;
    if (!dir || canonicalCwd(resolve(baseLogical, dir)) !== baseCwd) {
      return { command: original, cwd: baseCwd };
    }
    text = tail;
  } else if (firstOp && firstOp.kind === "&&" && !initialScan.outputRedirects.some((pos) => pos < firstOp.start)) {
    const head = text.slice(0, firstOp.start).trim();
    const tail = text.slice(firstOp.end).trim();
    const dir = tail ? literalCdTarget(head) : null;
    if (dir) {
      effectiveCwd = canonicalCwd(resolve(baseLogical, dir));
      text = tail;
    }
  }

  for (;;) {
    const m = BENIGN_LEADING_ENV_RE.exec(text);
    if (!m) break;
    const rest = text.slice(m[0].length);
    if (!rest || /^[;|&<>(\n\r]/.test(rest)) break;
    text = rest;
  }

  for (;;) {
    const scan = scanTopLevel(text);
    if (scan.unclosed || scan.hasHeredoc || scan.hasTopNewline) break;
    if (scan.trailing2to1At !== -1) {
      const lastOp = scan.operators.at(-1);
      const segStart = lastOp ? lastOp.end : 0;
      const hasOtherOutRedirect = scan.outputRedirects.some((pos) => pos >= segStart && pos < scan.trailing2to1At);
      const hasCmdBefore2to1 = text.slice(segStart, scan.trailing2to1At).trim().length > 0;
      const before = text.slice(0, scan.trailing2to1At).trim();
      if (!hasOtherOutRedirect && hasCmdBefore2to1 && before) {
        text = before;
        continue;
      }
    }
    const lastOp = scan.operators.at(-1);
    if (!lastOp || (lastOp.kind !== "|" && lastOp.kind !== "|&")) break;
    const lhs = text.slice(0, lastOp.start).trim();
    const rhs = text.slice(lastOp.end).trim();
    if (!lhs || !rhs) break;
    if (scan.outputRedirects.some((pos) => pos > lastOp.end)) break;
    const words = parseLiteralWords(rhs);
    if (!words || !isBenignReadOnlyFilter(words)) break;
    text = lhs;
  }

  return { command: text, cwd: effectiveCwd };
}

export function actionFingerprint(input, { state = stateDir() } = {}) {
  const tool = String(input?.tool_name ?? "unknown");
  const cwd = canonicalCwd(input?.cwd ?? process.cwd());
  const toolInput = input?.tool_input ?? {};
  if (tool === "Bash" || tool === "Monitor" || ( /^mcp__.+__ctx_(?:execute|execute_file)$/.test(tool) && toolInput.language === "shell")) {
    const rawCommand = String(toolInput.command ?? toolInput.code ?? "").trim();
    const { command, cwd: effectiveCwd } = canonicalizeShellForFingerprint(rawCommand, cwd);
    const files = commandFileHashes(command, effectiveCwd, state);
    const canonical = JSON.stringify({ kind: "shell", cwd: effectiveCwd, command, files });
    const fingerprint = sha256(canonical);
    return { fingerprint, token: fingerprint.slice(0, 8), kind: "shell", command, cwd: effectiveCwd };
  }
  if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) {
    const rawPath = String(toolInput.file_path ?? toolInput.notebook_path ?? "");
    const target = rawPath ? resolve(cwd, expandHome(rawPath)) : "";
    const canonical = JSON.stringify({ kind: "edit", tool, target, input: toolInput });
    const fingerprint = sha256(canonical);
    return { fingerprint, token: fingerprint.slice(0, 8), kind: "edit", target, cwd };
  }
  const canonical = JSON.stringify({ kind: "tool", tool, cwd, input: toolInput });
  const fingerprint = sha256(canonical);
  return { fingerprint, token: fingerprint.slice(0, 8), kind: "tool", cwd };
}

function collectGhPrRepos(tokens, startIndex = 3) {
  const repos = [];
  for (let index = startIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--") break;
    if (token === "--repo" || token === "-R") {
      repos.push(tokens[index + 1] ?? "");
      index += 1;
      continue;
    }
    if (token.startsWith("--repo=")) {
      repos.push(token.slice(7));
      continue;
    }
    if (token.startsWith("-R") && token.length > 2) {
      repos.push(token.slice(2));
      continue;
    }
    if (GH_PR_VALUE_FLAGS.has(token)) {
      index += 1;
    }
  }
  return repos;
}

function repoFromTokens(tokens, startIndex = 3) {
  const repos = collectGhPrRepos(tokens, startIndex);
  if (!repos.length) return "";
  const last = repos.at(-1) ?? "";
  return LITERAL_GH_REPO_RE.test(last) ? last : "";
}

function firstGhPrPositional(tokens, startIndex) {
  for (let index = startIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "--") return tokens[index + 1] ?? "";
    if (GH_PR_VALUE_FLAGS.has(token)) {
      index += 1;
      continue;
    }
    if (token.startsWith("-")) continue;
    return token;
  }
  return "";
}

function parseGhPrAction(text) {
  const quoted = [];
  const tokens = tokenize(text, quoted);
  const ghAt = tokens.findIndex((token) => basename(token) === "gh");
  if (ghAt !== 0 || tokens[1] !== "pr" || (tokens[2] !== "merge" && tokens[2] !== "ready")) return null;
  const repos = collectGhPrRepos(tokens, 3);
  if (repos.length > 1) return null;
  const repo = repos[0] ?? "";
  if (repos.length === 1 && !LITERAL_GH_REPO_RE.test(repo)) return null;
  const verb = tokens[2];
  const pr = firstGhPrPositional(tokens, 3);
  const method = tokens.find((token) => token === "--squash" || token === "--merge" || token === "--rebase") ?? "";
  const hasRedirects = withoutRedirects(tokens, quoted).length !== tokens.length;
  return { verb, pr, repo, method, tokens, hasRedirects };
}

function parseGhPrReadyAndMergePair(canonCommand, canonCwd) {
  const scan = scanTopLevel(canonCommand);
  if (scan.unclosed || scan.hasHeredoc || scan.hasTopNewline || scan.outputRedirects.length > 0) return null;
  if (scan.operators.length !== 1 || scan.operators[0].kind !== "&&") return null;
  const { parts, tooDeep, unclosed } = walkCommands(canonCommand, canonCwd);
  if (tooDeep || unclosed || parts.length !== 2) return null;
  const left = canonCommand.slice(0, scan.operators[0].start).trim();
  const right = canonCommand.slice(scan.operators[0].end).trim();
  if (substitutions(left).length > 0 || substitutions(right).length > 0) return null;
  const a = parseGhPrAction(left);
  const b = parseGhPrAction(right);
  if (!a || !b || a.hasRedirects || b.hasRedirects || a.verb !== "ready" || b.verb !== "merge") return null;
  if (!/^\d+$/.test(a.pr) || a.pr !== b.pr) return null;
  if (a.repo.toLowerCase() !== b.repo.toLowerCase()) return null;
  return { pr: a.pr, repo: a.repo, method: b.method, ready: a, merge: b };
}

function spanOf(match) {
  const lead = /^[^\p{L}\p{N}_#/]/u.exec(match[0])?.[0].length ?? 0;
  return [match.index + lead, match.index + match[0].length];
}

const asksFor = (words, action) => [...words.matchAll(action)].some((match) => asksNow(words, ...spanOf(match)));

function addPrIntentEntry(map, pr, repo) {
  const existing = map.get(pr);
  const normRepo = repo ? repo.toLowerCase() : "";
  if (!existing) {
    map.set(pr, { unqualified: !normRepo, repos: new Set(normRepo ? [normRepo] : []) });
    return;
  }
  if (!normRepo) existing.unqualified = true;
  else existing.repos.add(normRepo);
}

function matchesPrIntent(map, pr, repo) {
  const entry = map.get(pr);
  if (!entry) return false;
  if (entry.unqualified) return true;
  if (!repo) return false;
  return entry.repos.has(repo.toLowerCase());
}

export function extractGhPrIntent(promptText) {
  const merge = new Map();
  const ready = new Map();
  const collect = (pattern, targets, itemsOf) => {
    for (const match of promptText.matchAll(pattern)) {
      if (!asksNow(promptText, ...spanOf(match))) continue;
      for (const [repo, pr] of itemsOf(match)) addPrIntentEntry(targets, pr, repo);
    }
  };
  const listed = (match) => [...match[1].matchAll(PR_TARGET_ITEM_RE)].map((item) => [item[1] ?? "", item[2] ?? item[3]]);
  collect(PR_MERGE_LEADING_RE, merge, listed);
  collect(PR_READY_LEADING_RE, ready, listed);
  collect(PR_MERGE_SUFFIX_RE, merge, (match) => [[match[1] ?? "", match[2] ?? match[3]]]);
  collect(PR_REVIEW_MERGE_RE, merge, (match) => [["", match[1]]]);
  return { merge, ready };
}

export function describeOneWayDoor(input, reason, { state = stateDir(), profile = profileDir() } = {}) {
  const cleanReason = collapseDisplayPadding(String(reason ?? "")).replace(/\s+/g, " ").trim();
  const tool = String(input?.tool_name ?? "");
  const command = String(input?.tool_input?.command ?? input?.tool_input?.code ?? "").trim();
  if (tool === "Bash" || tool === "Monitor" || command) {
    const callerCwd = canonicalCwd(input?.cwd ?? process.cwd());
    const { command: canonCommand, cwd: canonCwd } = canonicalizeShellForFingerprint(command, callerCwd);
    const cwdSuffix = canonCwd !== callerCwd ? ` in ${canonCwd}` : "";
    const pair = parseGhPrReadyAndMergePair(canonCommand, canonCwd);
    if (pair) {
      const target = `${pair.repo ? `${pair.repo}#` : "#"}${pair.pr}`;
      const where = pair.repo ? "" : cwdSuffix;
      const summary = `Mark PR ${target} ready and merge${pair.method ? ` (${pair.method.slice(2)})` : ""}${where}`;
      return { summary, blastRadius: "Door: one-way · Marks draft PR ready and merges into base branch", leaseEligible: false, leaseScope: null };
    }
    const { parts } = walkCommands(canonCommand, canonCwd);
    if (parts.length === 1) {
      const tokens = tokenize(parts[0].text);
      const ghAt = tokens.findIndex((token) => basename(token) === "gh");
      if (ghAt !== -1 && tokens[ghAt + 1] === "pr" && (tokens[ghAt + 2] === "merge" || tokens[ghAt + 2] === "ready")) {
        const verb = tokens[ghAt + 2];
        const pr = firstGhPrPositional(tokens, ghAt + 3) || "?";
        const repo = repoFromTokens(tokens, ghAt + 3);
        const method = tokens.find((token) => token === "--squash" || token === "--merge" || token === "--rebase") ?? "";
        const target = `${repo ? `${repo}#` : "#"}${pr}`;
        const where = repo ? "" : cwdSuffix;
        const summary = verb === "merge" ? `Merge PR ${target}${method ? ` (${method.slice(2)})` : ""}${where}` : `Mark PR ${target} ready for review${where}`;
        return { summary, blastRadius: "Door: one-way · Updates shared pull-request state", leaseEligible: false, leaseScope: null, prReadyOnly: verb === "ready" };
      }
      const runnerAt = tokens.findIndex((token) => /(?:^|\/)infra-run\.mjs$/.test(token));
      if (runnerAt !== -1 && tokens[runnerAt + 1] === "run" && tokens[runnerAt + 2]) {
        const spec = tokens[runnerAt + 2];
        const previewIdx = tokens.indexOf("--preview");
        const previewHash = previewIdx !== -1 ? tokens[previewIdx + 1] : null;
        const record = readPreviewRecord(state, previewHash);
        let tier = record?.tier ?? null;
        if (!tier) {
          try {
            const [mapName, envName] = String(spec).split("/");
            if (mapName && envName && !/[/\\]/.test(mapName)) {
              const map = JSON.parse(readFileSync(join(profile, "projects", `${mapName}.json`), "utf8"));
              tier = map?.deploy?.environments?.[envName]?.tier ?? null;
            }
          } catch (err) {
            if (err?.code !== "ENOENT") tier = null;
          }
        }
        const cls = record?.cls ?? "M";
        const leaseEligible = Boolean(tier && tier !== "prod" && cls !== "D");
        return {
          summary: `Infra run on ${spec} (tier ${tier ?? "unknown"}, class ${cls})`,
          blastRadius: record?.argv ? `Door: one-way · Command: ${record.argv.slice(0, 4).join(" ")}` : "Door: one-way · Mutates remote infrastructure",
          leaseEligible,
          leaseScope: leaseEligible ? spec : null,
        };
      }
      const releaseAt = tokens.findIndex((token) => /(?:^|\/)release\.mjs$/.test(token));
      if (releaseAt !== -1) {
        const tag = tokens.slice(releaseAt + 1).find((token) => !token.startsWith("-")) ?? "release";
        return {
          summary: `Release tedy-kit ${tag}${cwdSuffix}`,
          blastRadius: "Door: one-way · Tags main, pushes origin, moves live release worktree",
          leaseEligible: false,
          leaseScope: null,
        };
      }
      if (tokens.some((token) => /(?:^|\/)publish-batch\.mjs$/.test(token))) {
        return {
          summary: cleanReason || "Publish external batch under user's name",
          blastRadius: "Door: one-way · Publishes comments or work items under user's account",
          leaseEligible: false,
          leaseScope: null,
        };
      }
      const gitAt = tokens.findIndex((token) => basename(token) === "git");
      if (gitAt !== -1 && tokens.includes("push")) {
        return {
          summary: cleanReason.slice(0, MAX_SUMMARY) || `Push: ${parts[0].text.slice(0, 140)}${cwdSuffix}`,
          blastRadius: "Door: one-way · Updates remote git refs",
          leaseEligible: false,
          leaseScope: null,
        };
      }
    }
  }
  return {
    summary: cleanReason.slice(0, MAX_SUMMARY) || (command ? `Run: ${command.slice(0, 140)}` : `Authorize ${tool}`),
    blastRadius: "Door: one-way · Requires explicit user confirmation",
    leaseEligible: false,
    leaseScope: null,
  };
}

function updateAutonomousState(promptText, session, state, now) {
  const dir = intentsDir(state);
  const file = join(dir, `auto-${session}.json`);
  if (promptText && AUTONOMOUS_OFF.test(promptText)) {
    rmSync(file, { force: true });
    return false;
  }
  if (promptText && AUTONOMOUS_ON.test(promptText)) {
    ensurePrivateDir(dir);
    writeAtomicJson(file, { session, createdAt: now, expiresAt: now + AUTO_TTL_MS });
    return true;
  }
  if (!existsSync(file)) return false;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (typeof saved?.expiresAt === "number" && saved.expiresAt > now) return true;
    rmSync(file, { force: true });
  } catch {
    rmSync(file, { force: true });
  }
  return false;
}

export function isAutonomousSession(input, { state = stateDir(), now = Date.now() } = {}) {
  const session = rootSession(input);
  const said = lastUserWords(input?.transcript_path);
  return updateAutonomousState(said?.text ?? "", session, state, now);
}

function turnIntentFile(key, { state }) {
  return join(intentsDir(state), `used-${sha256(key).slice(0, 16)}.json`);
}

function hasTurnIntent(key, { state }) {
  return existsSync(turnIntentFile(key, { state }));
}

function claimTurnIntent(key, { state, now }) {
  const dir = intentsDir(state);
  ensurePrivateDir(dir);
  const file = turnIntentFile(key, { state });
  try {
    const fd = openSync(file, "wx", 0o600);
    try {
      writeFileSync(fd, `${JSON.stringify({ key, at: now })}\n`);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch {
    return false;
  }
}

function releaseTurnIntent(key, { state }) {
  rmSync(turnIntentFile(key, { state }), { force: true });
}

function hasGitAncestor(dir) {
  let cur = dir;
  for (;;) {
    if (existsSync(join(cur, ".git"))) return true;
    const parent = dirname(cur);
    if (!parent || parent === cur) return false;
    cur = parent;
  }
}

function sharesRepository(left, right) {
  const common = commonDir(left);
  return Boolean(common) && common === commonDir(right);
}

function isWithinAuthorizedPrCwd(callerCwd, canonCwd, repo) {
  if (canonCwd === callerCwd || Boolean(repo)) return true;
  if (!callerCwd || callerCwd === "/" || callerCwd === canonicalCwd(homedir())) return false;
  if (sharesRepository(callerCwd, canonCwd)) return true;
  if (!canonCwd.startsWith(`${callerCwd}/`)) return false;
  return !hasGitAncestor(callerCwd);
}

const beyondTheRequest = (action) => action.tokens.some((token) => /^--(?:admin|undo|disable-auto|auto)(?:=|$)/.test(token));

function requestedDoor(command, { callerCwd, words, stale }) {
  const { command: canonCommand, cwd: canonCwd } = canonicalizeShellForFingerprint(command, callerCwd);
  const sameCwd = canonCwd === callerCwd;
  const pair = parseGhPrReadyAndMergePair(canonCommand, canonCwd);
  if (pair) {
    if (stale || beyondTheRequest(pair.merge) || beyondTheRequest(pair.ready) || !isWithinAuthorizedPrCwd(callerCwd, canonCwd, pair.repo)) return null;
    const intent = extractGhPrIntent(words);
    if (!matchesPrIntent(intent.merge, pair.pr, pair.repo)) return null;
    return { target: `pr-ready-merge:${pair.pr}`, claims: [`pr-merge:${pair.pr}`, `pr-ready:${pair.pr}`] };
  }
  const { parts } = walkCommands(canonCommand, canonCwd);
  if (parts.length !== 1) return null;
  const tokens = tokenize(parts[0].text);
  const ghAction = parseGhPrAction(parts[0].text);
  if (ghAction) {
    if (stale || beyondTheRequest(ghAction) || !isWithinAuthorizedPrCwd(callerCwd, canonCwd, ghAction.repo)) return null;
    const { verb, pr, repo } = ghAction;
    if (!/^\d+$/.test(pr)) return null;
    const intent = extractGhPrIntent(words);
    const authorized = matchesPrIntent(intent.merge, pr, repo) || (verb === "ready" && matchesPrIntent(intent.ready, pr, repo));
    return authorized ? { target: `pr-${verb}:${pr}`, claims: [`pr-${verb}:${pr}`] } : null;
  }
  const releaseAt = tokens.findIndex((token) => /(?:^|\/)release\.mjs$/.test(token));
  if (sameCwd && releaseAt !== -1 && !tokens.includes("--rollback") && !tokens.includes("--check")) {
    const tag = tokens.slice(releaseAt + 1).find((token) => /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(token));
    if (!tag) return null;
    const bare = tag.slice(1).replace(/\./g, "\\.");
    const re = new RegExp(`(?:^|[^\\w/-])(?:release|phát hành)\\s+v?${bare}\\b`, "gi");
    if (asksFor(words, re)) return { target: `release:${tag}`, claims: [`release:${tag}`] };
  }
  const profileAt = tokens.findIndex((token) => /(?:^|\/)profile\.mjs$/.test(token));
  if (sameCwd && profileAt !== -1 && tokens[profileAt + 1] === "publish-approval" && (tokens[profileAt + 2] === "ask" || tokens[profileAt + 2] === "sync")) {
    const sub = tokens[profileAt + 2];
    const re = /(?:^|[^\w/-])publish-approval\s+(?:ask|sync)\b/gi;
    if (asksFor(words, re)) return { target: `publish-approval:${sub}`, claims: [`publish-approval:${sub}`] };
  }
  return null;
}

function userRequest(input, env, now = Date.now()) {
  if (input?.agent_id || input?.agent_type || String(env?.[LINEAGE_ENV] ?? "").trim() || String(input?.tool_name ?? "") !== "Bash") return null;
  const said = lastUserWords(input?.transcript_path);
  if (!said) return null;
  const age = now - Date.parse(said.entry.timestamp);
  return {
    words: said.text.normalize("NFC"),
    message: said.message,
    age,
    stale: age > LEASE_TTL_MS,
    turn: `${rootSession(input)}:${String(said.entry.timestamp ?? sha256(said.text).slice(0, 12))}`,
    command: String(input?.tool_input?.command ?? "").trim(),
    callerCwd: canonicalCwd(input?.cwd ?? process.cwd()),
  };
}

export function userTurnAuthorized(input, { state = stateDir(), now = Date.now(), env = process.env } = {}) {
  const request = userRequest(input, env, now);
  const door = request && requestedDoor(request.command, request);
  if (!door) return null;
  const claimed = [];
  for (const key of door.claims.map((claim) => `${request.turn}:${claim}`)) {
    if (claimTurnIntent(key, { state, now })) {
      claimed.push(key);
      continue;
    }
    for (const taken of claimed) releaseTurnIntent(taken, { state });
    return null;
  }
  return { allow: true, via: "user-intent", target: door.target };
}

function opensNow(command, request, state) {
  const door = requestedDoor(command, request);
  return Boolean(door) && !door.claims.some((claim) => hasTurnIntent(`${request.turn}:${claim}`, { state }));
}

export function requestedCommands(staged, input, { state = stateDir(), now = Date.now(), env = process.env } = {}) {
  const request = userRequest({ ...input, tool_name: "Bash" }, env, now);
  if (!request) return null;
  const commands = (staged.commands ?? [staged]).map(({ command, cwd }) => (!cwd || cwd === request.callerCwd ? command : `cd ${JSON.stringify(cwd)} && ${command}`));
  return commands.every((command) => opensNow(command, request, state)) ? commands : null;
}

function readsStandardInput(text) {
  const quoted = [];
  return tokenize(text, quoted).some((token, index) => /^(?:--[a-z-]+=|-F)?(?:-|\/dev\/(?:stdin|fd\/0))$/.test(token) || (!quoted[index] && /^\d*</.test(token)));
}

function requestedDoorAlone(input, { state = stateDir(), now = Date.now(), env = process.env } = {}) {
  const request = userRequest(input, env, now);
  if (!request) return null;
  const { parts, tooDeep, unclosed } = walkCommands(request.command, request.callerCwd);
  if (tooDeep || unclosed) return null;
  const starts = parts.findIndex((part) => !/^cd(?:\s|$)/.test(part.text.trim()));
  const doors = parts.flatMap((part, index) => {
    const text = part.text.trim().replace(/(?:\s*(?:2>&1|[12&]?>\s*\/dev\/null))+$/, "");
    const action = parseGhPrAction(text);
    return action && part.dir && !readsStandardInput(text) ? [{ ...action, text, dir: part.dir, after: index > starts }] : [];
  });
  const asked = { ...request, stale: false };
  const { stale } = request;
  const late = stale && opensNow(request.command, asked, state);
  const pairs = doors.flatMap((ready) => (ready.verb === "ready" ? doors.filter((merge) => merge.verb === "merge" && merge.pr === ready.pr && merge.dir === ready.dir).map((merge) => [ready, merge]) : []));
  for (const group of [...pairs, ...doors.map((door) => [door])]) {
    const { dir, after } = group[0];
    const alone = `${canonicalCwd(dir) === request.callerCwd ? "" : `cd ${JSON.stringify(dir)} && `}${group.map((door) => door.text).join(" && ")}`;
    if (opensNow(alone, asked, state)) return { command: alone, after, stale, late };
    const slug = canonicalCwd(dir).startsWith(`${request.callerCwd}/`) ? originSlug(dir) : null;
    const named = slug && group.map((door) => `${door.text} --repo ${slug}`).join(" && ");
    if (named && opensNow(named, asked, state)) return { command: named, after, stale, late };
  }
  return null;
}

export function stageAction(input, reason, { state = stateDir(), profile = profileDir(), now = Date.now(), extraFingerprints = [], anyOf = false, addToOutbox = true } = {}) {
  const session = rootSession(input);
  const { fingerprint, token, command, target } = actionFingerprint(input, { state });
  const fingerprints = [...new Set([fingerprint, ...extraFingerprints])];
  const details = describeOneWayDoor(input, reason, { state, profile });
  const dir = stagedDir(state);
  ensurePrivateDir(dir);
  const normCwd = canonicalCwd(input?.cwd ?? process.cwd());
  const record = {
    token,
    fingerprint,
    fingerprints,
    anyOf: Boolean(anyOf),
    session,
    summary: details.summary,
    blastRadius: details.blastRadius,
    leaseEligible: details.leaseEligible,
    leaseScope: details.leaseScope,
    ...(details.prReadyOnly ? { prReadyOnly: true } : {}),
    command: command ?? null,
    target: target ?? null,
    cwd: normCwd,
    createdAt: now,
    expiresAt: now + STAGED_TTL_MS,
  };
  writeAtomicJson(join(dir, `AP-${token}.json`), record);
  const oDir = outboxDir(state);
  ensurePrivateDir(oDir);
  if (session !== "default") {
    withActiveLock(oDir, () => {
      const activeFile = join(oDir, "_active.json");
      let byCwd = {};
      if (existsSync(activeFile)) {
        try {
          const prev = JSON.parse(readFileSync(activeFile, "utf8"));
          if (prev?.byCwd && typeof prev.byCwd === "object") {
            for (const [dirKey, entry] of Object.entries(prev.byCwd)) {
              if (entry && typeof entry.updatedAt === "number" && now - entry.updatedAt < STAGED_TTL_MS && entry.session) {
                byCwd[dirKey] = entry;
              }
            }
          }
        } catch {
          byCwd = {};
        }
      }
      byCwd[normCwd] = { session, updatedAt: now };
      const prunedEntries = Object.entries(byCwd)
        .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
        .slice(0, 32);
      writeAtomicJson(activeFile, { session, cwd: normCwd, updatedAt: now, byCwd: Object.fromEntries(prunedEntries) });
    });
  }
  if (addToOutbox) {
    const outboxFile = join(oDir, `${session}.json`);
    let items = [];
    if (existsSync(outboxFile)) {
      try {
        const existing = JSON.parse(readFileSync(outboxFile, "utf8"));
        items = (Array.isArray(existing?.items) ? existing.items : []).filter((item) => item.expiresAt > now && item.fingerprint !== fingerprint);
      } catch {
        items = [];
      }
    }
    items.push(record);
    writeAtomicJson(outboxFile, { session, cwd: normCwd, updatedAt: now, items });
  }
  return record;
}

export function stageBundle(records, { session = "default", state = stateDir(), now = Date.now() } = {}) {
  const groups = records
    .map((record) => [...new Set(record.fingerprints ?? [record.fingerprint])].filter(Boolean))
    .filter((group) => group.length > 0);
  const fingerprints = [...new Set(groups.flat())].sort();
  if (!fingerprints.length) return null;
  const bundleDigest = sha256(JSON.stringify({ session, fingerprints }));
  const token = bundleDigest.slice(0, 8);
  const dir = stagedDir(state);
  ensurePrivateDir(dir);
  const summary = `${records.length} one-way action${records.length === 1 ? "" : "s"}: ${records.map((item, idx) => `${idx + 1}) ${item.summary}`).join("; ")}`;
  const sharedScope = records.length > 0 && records.every((item) => item?.leaseEligible && item?.leaseScope && item.leaseScope === records[0].leaseScope) ? records[0].leaseScope : null;
  const record = {
    token,
    fingerprint: bundleDigest,
    fingerprints,
    groups,
    commands: records.map(({ command, cwd }) => ({ command: command ?? null, cwd: cwd ?? null })),
    session,
    summary,
    blastRadius: "Door: one-way · Combined outbox batch",
    leaseEligible: Boolean(sharedScope),
    leaseScope: sharedScope,
    createdAt: now,
    expiresAt: now + STAGED_TTL_MS,
  };
  writeAtomicJson(join(dir, `AP-${token}.json`), record);
  return record;
}

export function revokeSessionGrants(session = "default", { state = stateDir(), reason = "failure_seen" } = {}) {
  const dir = grantsDir(state);
  if (!existsSync(dir)) return 0;
  let revoked = 0;
  for (const name of readdirSync(dir).filter((entry) => entry.startsWith("AP-") && entry.endsWith(".json")).sort()) {
    const file = join(dir, name);
    let grant;
    try {
      grant = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!grant) continue;
    const targetSession = session || "default";
    const matchesSession = (grant.session || "default") === targetSession;
    if (!matchesSession) continue;
    rmSync(file, { force: true });
    revoked += 1;
  }
  if (revoked > 0) logGate({ hook: "action-grant", decision: "revoked-on-failure", session, count: revoked, reason });
  return revoked;
}

export function consumeActionGrant(input, { state = stateDir(), now = Date.now() } = {}) {
  const dir = grantsDir(state);
  if (!existsSync(dir)) return null;
  const session = rootSession(input);
  const { fingerprint } = actionFingerprint(input, { state });
  for (const name of readdirSync(dir).filter((entry) => entry.startsWith("AP-") && entry.endsWith(".json")).sort()) {
    const file = join(dir, name);
    let grant;
    try {
      grant = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!grant || typeof grant.expiresAt !== "number" || grant.expiresAt <= now) {
      rmSync(file, { force: true });
      continue;
    }
    if ((grant.session || "default") !== session) continue;
    const list = Array.isArray(grant.fingerprints) ? grant.fingerprints : grant.fingerprint ? [grant.fingerprint] : [];
    if (Array.isArray(grant.groups) && grant.groups.length > 0) {
      const matchedIdx = grant.groups.findIndex((group) => Array.isArray(group) && group.includes(fingerprint));
      if (matchedIdx === -1) continue;
      const remainingGroups = grant.groups.filter((_, idx) => idx !== matchedIdx);
      const remaining = [...new Set(remainingGroups.flat())];
      if (remaining.length === 0) rmSync(file, { force: true });
      else writeAtomicJson(file, { ...grant, groups: remainingGroups, fingerprints: remaining });
    } else {
      if (!list.includes(fingerprint)) continue;
      const remaining = grant.anyOf ? [] : list.filter((entry) => entry !== fingerprint);
      if (remaining.length === 0) rmSync(file, { force: true });
      else writeAtomicJson(file, { ...grant, fingerprints: remaining });
    }
    const outboxFiles = new Set([join(outboxDir(state), `${session}.json`), join(outboxDir(state), "default.json")]);
    for (const oFile of outboxFiles) {
      if (!existsSync(oFile)) continue;
      try {
        const box = JSON.parse(readFileSync(oFile, "utf8"));
        const kept = (Array.isArray(box?.items) ? box.items : []).filter((item) => {
          const itemFps = Array.isArray(item.fingerprints) ? item.fingerprints : [item.fingerprint];
          return !itemFps.includes(fingerprint);
        });
        writeAtomicJson(oFile, { ...box, updatedAt: now, items: kept });
      } catch {
        rmSync(oFile, { force: true });
      }
    }
    return { allow: true, via: "grant", token: grant.token };
  }
  return null;
}

export function hasInfraLease(input, { state = stateDir(), profile = profileDir(), now = Date.now() } = {}) {
  const details = describeOneWayDoor(input, "", { state, profile });
  if (!details.leaseEligible || !details.leaseScope) return null;
  const session = rootSession(input);
  const key = sha256(`${session}:${details.leaseScope}`).slice(0, 12);
  const file = join(grantsDir(state), `lease-${key}.json`);
  if (!existsSync(file)) return null;
  try {
    const lease = JSON.parse(readFileSync(file, "utf8"));
    if (typeof lease?.expiresAt === "number" && lease.expiresAt > now && lease.scope === details.leaseScope) {
      return { allow: true, via: "lease", scope: details.leaseScope };
    }
    rmSync(file, { force: true });
  } catch {
    rmSync(file, { force: true });
  }
  return null;
}

function agyAnswersByIndex(result, count) {
  const bodyLines = String(result ?? "")
    .split("\n")
    .filter((line) => !/^(?:Created|Completed) At: /.test(line));
  const byIndex = new Map();
  let current = null;
  for (const line of bodyLines) {
    const match = /^A(\d+):\s*(.*)$/.exec(line);
    if (match) {
      current = Number(match[1]) - 1;
      byIndex.set(current, match[2]);
    } else if (current !== null) {
      byIndex.set(current, `${byIndex.get(current)}\n${line}`);
    }
  }
  if (byIndex.size === 0 && count === 1) {
    const trimmed = bodyLines.join("\n").trim();
    if (trimmed) byIndex.set(0, trimmed);
  }
  return byIndex;
}

const REJECT_NOTE = /(?<![\p{L}\p{N}_])(?:no|nope|cancel|hold|wait|stop|skip|edit|reword|change|abort|reject|don't|dont|do not|hủy|huỷ|khoan|dừng|chờ|đợi|chưa|không|ko|sửa|đổi|bỏ|hoãn|từ chối|xóa|xoá|xem lại|kiểm tra lại)(?![\p{L}\p{N}_])/iu;

export function releasedCodes(question, answer) {
  const options = optionReleases(question);
  const chosen = Array.isArray(answer) ? answer : typeof answer !== "string" ? [] : isMultiSelect(question) ? answer.split(/,\s*|\n/).map((part) => part.trim()) : [answer];
  return chosen.flatMap((label) => {
    const { codes = [], lease, second } = options.find((option) => option.label === label) ?? {};
    return codes.map((token) => ({ token, lease, second, label }));
  });
}

function extractApprovedTokens(input) {
  const questions = questionsOf(input?.tool_input);
  if (typeof input?.agy_result === "string" && !input?.agy_error) {
    const byIndex = agyAnswersByIndex(input.agy_result, questions.length);
    return questions.flatMap((question, index) => releasedCodes(question, byIndex.get(index)));
  }
  const response = input?.tool_response;
  if (!response || typeof response !== "object" || response.afkTimeoutMs !== undefined || response.followUp || response.response !== undefined) return [];
  const { answers } = response;
  if (!answers || typeof answers !== "object") return [];
  return questions.flatMap((question) => {
    const text = String(question?.question ?? "");
    const note = String(response.annotations?.[text]?.notes ?? "").trim();
    return !text || (note && REJECT_NOTE.test(note)) ? [] : releasedCodes(question, answers[text]);
  });
}

export function waitingApproval(token, session, { state = stateDir(), now = Date.now() } = {}) {
  const file = join(stagedDir(state), `AP-${token}.json`);
  if (!/^[0-9a-f]{8}$/.test(token) || !existsSync(file)) return null;
  let staged;
  try {
    staged = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!staged || typeof staged.expiresAt !== "number" || staged.expiresAt <= now) {
    rmSync(file, { force: true });
    return null;
  }
  return staged.session && staged.session !== "default" && staged.session !== session ? null : staged;
}

export function rememberAsked(token, session, { question, approve }, { state = stateDir(), now = Date.now() } = {}) {
  const staged = waitingApproval(token, session, { state, now });
  if (staged) writeAtomicJson(join(stagedDir(state), `AP-${token}.json`), { ...staged, asked: { question, approve } });
}

function grantAnswerSentAsMessage(input, { state, now, env = process.env }) {
  const request = userRequest(input, env, now);
  if (request?.age > GRANT_TTL_MS) return;
  const session = rootSession(input);
  const approved = approvalCodes(request?.message).filter((token) => {
    const asked = waitingApproval(token, session, { state, now })?.asked;
    return asked?.approve.some((label) => request.message === withoutOtherVoices(`${asked.question}\n${label}`));
  });
  mintGrants(approved.map((token) => ({ token })), session, null, { state, now: now - (request?.age || 0) });
}

export function recordActionGrants(input, { state = stateDir(), now = Date.now() } = {}) {
  return mintGrants(extractApprovedTokens(input), rootSession(input), input?.tool_use_id ?? null, { state, now });
}

function mintGrants(approved, session, toolUseId, { state, now }) {
  if (!approved.length) return [];
  const gDir = grantsDir(state);
  ensurePrivateDir(gDir);
  const minted = [];
  for (const { token, lease, second, label } of approved) {
    const staged = waitingApproval(token, session, { state, now });
    if (!staged || (second && !namesLease(staged, label))) continue;
    const effectiveSession = staged.session && staged.session !== "default" ? staged.session : session;
    const grantRecord = {
      token,
      fingerprints: Array.isArray(staged.fingerprints) ? staged.fingerprints : [staged.fingerprint],
      ...(Array.isArray(staged.groups) ? { groups: staged.groups } : {}),
      anyOf: Boolean(staged.anyOf),
      session: effectiveSession,
      summary: staged.summary,
      createdAt: now,
      expiresAt: now + GRANT_TTL_MS,
      tool_use_id: toolUseId,
    };
    writeAtomicJson(join(gDir, `AP-${token}.json`), grantRecord);
    rmSync(join(stagedDir(state), `AP-${token}.json`), { force: true });
    if (lease && staged.leaseEligible && staged.leaseScope) {
      const leaseKey = sha256(`${effectiveSession}:${staged.leaseScope}`).slice(0, 12);
      writeAtomicJson(join(gDir, `lease-${leaseKey}.json`), {
        session: effectiveSession,
        scope: staged.leaseScope,
        createdAt: now,
        expiresAt: now + LEASE_TTL_MS,
      });
    }
    minted.push(token);
  }
  return minted;
}

export function holdOrAllow(input, reason, { state = stateDir(), profile = profileDir(), now = Date.now() } = {}) {
  const byIntent = userTurnAuthorized(input, { state, now });
  if (byIntent?.allow) return byIntent;
  grantAnswerSentAsMessage(input, { state, now });
  const byGrant = consumeActionGrant(input, { state, now });
  if (byGrant?.allow) return byGrant;
  const byLease = hasInfraLease(input, { state, profile, now });
  if (byLease?.allow) return byLease;
  const alone = requestedDoorAlone(input, { state, now });
  if (alone && !alone.late) {
    const run = alone.after ? "Run what comes before it in a call of its own, and go on only when that went well. Then run" : "Run";
    const values = alone.command.includes("$") ? ", with the value in place of each variable" : "";
    const why = alone.stale ? `the user asked for one part of this more than ${LEASE_TTL_MS / 60_000} minutes ago, so that part gets a question of its own` : "the user's last message already asks for this, so ask nothing";
    return {
      allow: false,
      reason: `tedy gate: ${why}. ${run} it as the only command of the call${values}: \`${alone.command}\`. Read the result in the next call.`,
    };
  }
  const staged = stageAction(input, reason, { state, profile, now });
  if (isAutonomousSession(input, { state, now })) {
    return {
      allow: false,
      token: staged.token,
      reason: `tedy gate: autonomous session — one-way door [AP-${staged.token}] (${staged.summary}) is parked in the session outbox. Local drafts and changes remain untouched; nothing was published or pushed. Continue all remaining reversible work; at the end of the run, call \`node <plugin>/scripts/outbox.mjs summary\` and ask once with AskUserQuestion.`,
    };
  }
  const leaseHint = staged.leaseEligible ? `; or put "(Recommended) Allow on ${staged.leaseScope} for 30 min" first when multiple non-prod runs follow` : "";
  const lateHint = alone ? ` The user's request for this is more than ${LEASE_TTL_MS / 60_000} minutes old; say so in the question.` : "";
  const mergeBundleHint = staged.prReadyOnly
    ? "; if you will also merge this PR next, bundle both into one [AP-<8hex>] via `outbox.mjs stage --cmd \"<ready>\" --cmd \"<merge>\"` or `gh pr ready <n> --repo <owner/repo> && gh pr merge <n> --repo <owner/repo> ...` so the user confirms once instead of twice"
    : "";
  return {
    allow: false,
    token: staged.token,
    reason: `tedy gate: one-way door held [AP-${staged.token}] — ${staged.summary} (${staged.blastRadius}). Local drafts and changes remain untouched; nothing was published or pushed.${lateHint} Ask the user once with AskUserQuestion including [AP-${staged.token}] in the question text (option 1 "(Recommended)" approves, option 2 edits or holds${leaseHint}${mergeBundleHint}); once approved, re-run this exact call.`,
  };
}
