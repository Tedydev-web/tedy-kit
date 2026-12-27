import { appendFileSync, chmodSync, closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { redact } from "./secret-redact.mjs";
import { loadConfig, profileDir } from "./profile-config.mjs";
import { STATE_DIR } from "./state-dir.mjs";

export { redact, STATE_DIR };

export const MAX_GATE_LOG_BYTES = 5_000_000;
export const MAX_HOOK_STDIN_BYTES = 1_048_576;
export const MAX_HOOK_OUTPUT_CHARS = 10_000;
export const MAX_SPILLS_PER_PREFIX = 40;
const HOOK_SPILL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STALE_GUARD_MS = 60_000;
const SECRET_FIELD_KEY = /^(?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|client[_-]?secret|auth[_-]?token|bearer[_-]?token|token|secret(?:[_-]?key)?|password|passwd|authorization|(?:set-)?cookie|private[_-]?key|x-figma-token|x-api-key|credential)$/i;
const APPROVAL_TOKEN_RE = /^AP-[0-9a-f]{8}$/i;
const SHA_FIELD_KEY = /^(?:head|heads|sha|commit|commits)$/i;
const GIT_SHA_RE = /^[0-9a-f]{7,40}$/;
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
let call = {};
let activeCapture = null;

export function readStdinBounded(fd = 0, maxBytes = MAX_HOOK_STDIN_BYTES) {
  const chunks = [];
  let total = 0;
  const buf = Buffer.allocUnsafe(65_536);
  for (;;) {
    let n;
    try {
      n = readSync(fd, buf, 0, buf.length, null);
    } catch (error) {
      if (error.code === "EAGAIN" || error.code === "EINTR") continue;
      throw error;
    }
    if (n === 0) break;
    total += n;
    if (total > maxBytes) throw new Error(`hook stdin exceeded ${maxBytes} bytes`);
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

export function safeSliceUtf16(str, maxLen) {
  const s = String(str ?? "");
  if (s.length <= maxLen || maxLen <= 0) return maxLen <= 0 ? "" : s;
  let end = maxLen;
  const code = s.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return s.slice(0, end);
}

export function safeTailUtf16(str, maxLen) {
  const s = String(str ?? "");
  if (s.length <= maxLen || maxLen <= 0) return maxLen <= 0 ? "" : s;
  let start = s.length - maxLen;
  const code = s.charCodeAt(start);
  if (code >= 0xdc00 && code <= 0xdfff) start += 1;
  return s.slice(start);
}

export function openRegularFileReadOnly(filePath) {
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  const fd = openSync(filePath, flags);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      const err = new Error(`not a regular file: ${filePath}`);
      err.code = "EINVAL";
      throw err;
    }
    return { fd, stat: st };
  } catch (error) {
    try {
      closeSync(fd);
    } catch (closeError) {
      logGate({ hook: "hook-io", decision: "fd-close-failed", error: closeError.message });
    }
    throw error;
  }
}

export function atomicWriteSync(filePath, content, { mode = 0o600 } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  let created = false;
  try {
    writeFileSync(tmp, content, { mode, flag: "wx" });
    created = true;
    chmodSync(tmp, mode);
    renameSync(tmp, filePath);
  } catch (error) {
    if (created) {
      try {
        unlinkSync(tmp);
      } catch (unlinkError) {
        if (unlinkError?.code !== "ENOENT") {
          logGate({ hook: "hook-io", decision: "tmp-unlink-failed", error: unlinkError.message });
        }
      }
    }
    throw error;
  }
}

export function splitAgyModelThinking(rawModel, explicitThinking = "") {
  const full = String(rawModel ?? "").trim() || "agy-unknown";
  const explicit = String(explicitThinking ?? "").trim().toLowerCase();
  const match = /^(gemini-[a-z0-9._-]+?)-(minimal|low|medium|high|xhigh)$/i.exec(full);
  if (match) {
    return {
      model: full,
      baseModel: match[1].toLowerCase(),
      thinkingLevel: explicit || match[2].toLowerCase(),
    };
  }
  return {
    model: full,
    baseModel: full.toLowerCase(),
    thinkingLevel: explicit || null,
  };
}

export function isT3Host(env = process.env) {
  if (!env || typeof env !== "object") return false;
  const entry = String(env.CLAUDE_CODE_ENTRYPOINT ?? "").toLowerCase();
  if (entry === "t3-code") return true;
  if (
    env.T3_CODE ||
    env.T3_ENVIRONMENT_ID ||
    env.T3_THREAD_ID ||
    env.T3_PROVIDER ||
    env.T3CODE_THREAD_ID ||
    env.T3_ACP_MCP_ENDPOINT ||
    env.T3_ACP_MCP_NODE
  ) {
    return true;
  }
  if (entry) return false;
  if (env.T3CODE_HOME) return true;
  return [
    env.ANTIGRAVITY_CONFIG_DIR,
    env.ANTIGRAVITY_APP_DATA_DIR,
    env.GEMINI_CLI_HOME,
    env.GEMINI_HOME,
    env.TEDY_T3_PROVIDERS_DIR,
    env.HOME,
  ]
    .filter((v) => typeof v === "string")
    .some((v) => /[\\/]\.t3[\\/]userdata[\\/]providers[\\/]/i.test(v));
}

export function detectRuntimeHost(env = process.env, { defaultSurface = "claude-cli" } = {}) {
  const e = env && typeof env === "object" ? env : {};
  const nestedChild = Boolean(String(e.TEDY_TURN_LINEAGE ?? "").trim() || e.CLAUDE_CODE_SUBAGENT || e.ANTIGRAVITY_SUBAGENT);
  const entry = String(e.CLAUDE_CODE_ENTRYPOINT ?? "").toLowerCase();
  if (
    entry === "t3-code" ||
    Boolean(
      e.T3_CODE ||
        e.T3_ENVIRONMENT_ID ||
        e.T3_THREAD_ID ||
        e.T3_PROVIDER ||
        e.T3CODE_THREAD_ID ||
        e.T3_ACP_MCP_ENDPOINT ||
        e.T3_ACP_MCP_NODE,
    )
  ) {
    return { surface: "t3-code", nestedChild };
  }
  if (defaultSurface !== "antigravity" && entry) {
    if (entry.includes("desktop") || e.CLAUDE_DESKTOP) return { surface: "claude-desktop", nestedChild };
    if (entry.includes("vscode") || e.VSCODE_PID || e.TERM_PROGRAM === "vscode") return { surface: "claude-vscode", nestedChild };
    return { surface: "claude-cli", nestedChild };
  }
  if (isT3Host(e)) return { surface: "t3-code", nestedChild };
  if (e.ANTIGRAVITY_IDE || String(e.ANTIGRAVITY_SURFACE ?? "").toLowerCase() === "ide") {
    return { surface: "antigravity-ide", nestedChild };
  }
  if (e.ANTIGRAVITY_CONFIG_DIR || e.ANTIGRAVITY_APP_DATA_DIR || e.ANTIGRAVITY_CLI || e.GEMINI_CLI_HOME || e.GEMINI_HOME) {
    return { surface: "antigravity-cli", nestedChild };
  }
  if (defaultSurface === "antigravity") return { surface: "antigravity", nestedChild };
  if (e.CLAUDE_DESKTOP) return { surface: "claude-desktop", nestedChild };
  if (e.VSCODE_PID || e.TERM_PROGRAM === "vscode") return { surface: "claude-vscode", nestedChild };
  return { surface: defaultSurface, nestedChild };
}

export function renderWithinBudget(rawText, { maxChars = MAX_HOOK_OUTPUT_CHARS, levels = [] } = {}) {
  const raw = String(rawText ?? "");
  const limit = Math.max(1, Math.floor(Number(maxChars) || MAX_HOOK_OUTPUT_CHARS));
  if (raw.length <= limit) return { text: raw, level: "full", trimmed: false };
  for (const entry of Array.isArray(levels) ? levels : []) {
    if (!entry || typeof entry.render !== "function") continue;
    const candidate = String(entry.render(raw, limit) ?? "");
    if (!candidate || candidate.length > raw.length) continue;
    if (candidate.length <= limit) {
      return { text: candidate, level: String(entry.name ?? "fallback"), trimmed: candidate !== raw };
    }
  }
  const effectiveCap = Math.min(limit, raw.length);
  if (effectiveCap <= 32) {
    return { text: safeSliceUtf16(raw, effectiveCap), level: "slice", trimmed: true };
  }
  const marker = "\n... [trimmed] ...\n";
  const room = Math.max(8, effectiveCap - marker.length);
  const headLen = Math.floor(room * 0.7);
  const tailLen = room - headLen;
  const sliced = `${safeSliceUtf16(raw, headLen)}${marker}${safeTailUtf16(raw, tailLen)}`;
  if (sliced.length >= raw.length) {
    return { text: safeSliceUtf16(raw, effectiveCap), level: "slice", trimmed: true };
  }
  return { text: sliced, level: "slice", trimmed: true };
}

function spillPrefixOf(fileName) {
  const m = /^(.*)-\d{10,}-[0-9a-f]{8}\.txt$/i.exec(fileName);
  return m ? m[1] : "_default";
}

export function pruneStaleHookSpills(spillDir, { now = Date.now(), ttlMs = HOOK_SPILL_TTL_MS, maxPerPrefix = MAX_SPILLS_PER_PREFIX } = {}) {
  if (!existsSync(spillDir)) return 0;
  let removed = 0;
  const byPrefix = new Map();
  try {
    for (const name of readdirSync(spillDir)) {
      if (!name.endsWith(".txt")) continue;
      const full = join(spillDir, name);
      try {
        const st = statSync(full);
        if (now - st.mtimeMs > ttlMs) {
          rmSync(full, { force: true });
          removed += 1;
        } else {
          const prefix = spillPrefixOf(name);
          if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
          byPrefix.get(prefix).push({ full, mtimeMs: st.mtimeMs, name });
        }
      } catch (error) {
        if (error?.code !== "ENOENT") process.stderr.write(`tedy hook spill prune failed: ${error.message}\n`);
      }
    }
    const cap = Number.isInteger(maxPerPrefix) && maxPerPrefix > 0 ? maxPerPrefix : 0;
    if (cap > 0) {
      for (const items of byPrefix.values()) {
        if (items.length <= cap) continue;
        items.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name));
        for (const extra of items.slice(0, items.length - cap)) {
          try {
            rmSync(extra.full, { force: true });
            removed += 1;
          } catch (error) {
            if (error?.code !== "ENOENT") process.stderr.write(`tedy hook spill prune failed: ${error.message}\n`);
          }
        }
      }
    }
  } catch (error) {
    if (error?.code !== "ENOENT") process.stderr.write(`tedy hook spill prune failed: ${error.message}\n`);
  }
  return removed;
}

export function spillHookOutput(text, { stateDir = STATE_DIR, maxChars = MAX_HOOK_OUTPUT_CHARS, prefix = "hook-out", now = Date.now() } = {}) {
  const str = String(text ?? "");
  if (str.length <= maxChars) return { text: str, spilled: false, path: null };
  const safe = redact(str);
  if (safe.length <= maxChars) return { text: safe, spilled: false, path: null };
  const spillDir = join(stateDir, "hook-spill");
  let preStat = null;
  try {
    preStat = lstatSync(spillDir);
  } catch (statError) {
    if (statError?.code !== "ENOENT") throw statError;
  }
  if (preStat && (!preStat.isDirectory() || preStat.isSymbolicLink())) {
    throw new Error(`refused unsafe hook spill directory: ${spillDir}`);
  }
  if (!preStat) mkdirSync(spillDir, { recursive: true, mode: 0o700 });
  const spillStat = lstatSync(spillDir);
  if (!spillStat.isDirectory() || spillStat.isSymbolicLink()) {
    throw new Error(`refused unsafe hook spill directory: ${spillDir}`);
  }
  pruneStaleHookSpills(spillDir, { now });
  let filePath = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = join(spillDir, `${prefix}-${Date.now()}-${randomBytes(4).toString("hex")}.txt`);
    let fd;
    try {
      fd = openSync(candidate, "wx", 0o600);
      writeSync(fd, safe, null, "utf8");
      filePath = candidate;
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  if (!filePath) throw new Error("could not allocate exclusive hook spill file");
  const note = `\n... [truncated ${safe.length} chars; full output saved to ${filePath}] ...\n`;
  if (maxChars <= note.length + 16 || note.length >= safe.length) {
    const fitted = renderWithinBudget(safe, { maxChars });
    return { text: fitted.text, spilled: true, path: filePath };
  }
  const room = maxChars - note.length;
  const headLen = Math.floor(room * 0.7);
  const tailLen = room - headLen;
  const combined = `${safeSliceUtf16(safe, headLen)}${note}${safeTailUtf16(safe, tailLen)}`;
  const finalText = combined.length >= safe.length ? renderWithinBudget(safe, { maxChars }).text : combined;
  return { text: finalText, spilled: true, path: filePath };
}

export function redactValue(value, keyHint = "", depth = 0, seen = new WeakSet()) {
  if (typeof value === "string") {
    if (keyHint && SHA_FIELD_KEY.test(keyHint) && GIT_SHA_RE.test(value)) return value;
    if (keyHint && SECRET_FIELD_KEY.test(keyHint) && !APPROVAL_TOKEN_RE.test(value.trim())) {
      return value.trim() ? "***" : value;
    }
    return redact(value);
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= 12 || seen.has(value)) return "[REDACTED_DEPTH_OR_CYCLE]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, keyHint, depth + 1, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = redactValue(v, k, depth + 1, seen);
  return out;
}

export async function withHookCapture(input, fn) {
  const prevCapture = activeCapture;
  const prevCall = call;
  const decisions = [];
  activeCapture = { input, decisions };
  call = Object.fromEntries(Object.entries({ session: input?.session_id, tool: input?.tool_name, cwd: input?.cwd }).filter(([, value]) => typeof value === "string"));
  try {
    await fn();
    return decisions;
  } finally {
    activeCapture = prevCapture;
    call = prevCall;
  }
}

export function readHookInput({ askOnFailure = false, denyOnFailure = false } = {}) {
  if (activeCapture) {
    const input = activeCapture.input;
    call = Object.fromEntries(Object.entries({ session: input?.session_id, tool: input?.tool_name, cwd: input?.cwd }).filter(([, value]) => typeof value === "string"));
    return input;
  }
  try {
    const input = JSON.parse(readStdinBounded(0, MAX_HOOK_STDIN_BYTES).replace(/^\uFEFF/, ""));
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("hook input must be a JSON object");
    call = Object.fromEntries(Object.entries({ session: input?.session_id, tool: input?.tool_name, cwd: input?.cwd }).filter(([, value]) => typeof value === "string"));
    return input;
  } catch {
    logGate({ hook: basename(process.argv[1] ?? "", ".mjs"), decision: "hook-input-unreadable" });
    if (denyOnFailure) {
      deny("tedy gate: could not read this tool call, so it is refused.");
      process.exit(0);
    }
    if (askOnFailure) {
      ask("tedy gate: could not read this tool call, so it was not checked. Allow it only if the user asked for it.");
      process.exit(0);
    }
    return {};
  }
}

function clearStaleGuard(guard) {
  try {
    if (Date.now() - statSync(guard).mtimeMs > STALE_GUARD_MS) rmSync(guard, { force: true });
  } catch (error) {
    if (error.code !== "ENOENT") process.stderr.write(`tedy gate log rotation failed: ${error.message}\n`);
  }
}

function rotate(file) {
  const guard = `${file}.rotating`;
  try {
    if (statSync(file).size < MAX_GATE_LOG_BYTES) return;
    closeSync(openSync(guard, "wx", 0o600));
  } catch (error) {
    if (error.code === "EEXIST") clearStaleGuard(guard);
    else if (error.code !== "ENOENT") process.stderr.write(`tedy gate log rotation failed: ${error.message}\n`);
    return;
  }
  try {
    if (statSync(file).size >= MAX_GATE_LOG_BYTES) renameSync(file, join(STATE_DIR, "gate-log.1.jsonl"));
  } catch (error) {
    process.stderr.write(`tedy gate log rotation failed: ${error.message}\n`);
  } finally {
    rmSync(guard, { force: true });
  }
}

export function logGate(entry) {
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    const fields = redactValue({ ...call, ...entry });
    const file = join(STATE_DIR, "gate-log.jsonl");
    rotate(file);
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), root: process.env.CLAUDE_PLUGIN_ROOT ?? process.env.PLUGIN_ROOT, ...fields }) + "\n", { mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  } catch (error) {
    process.stderr.write(`tedy gate log failed: ${error.message}\n`);
  }
}

export const refusedLine = (layer) => `refused by ${layer}: nothing was written`;

export function logRefusal(layer, reason, fields = {}) {
  logGate({ hook: layer, decision: "refused", ...fields, reason });
}

export const ALL_GATES_ON = Object.freeze({ noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true, pushExempt: Object.freeze([]), approvals: "strict", reviewRuns: "ask" });

export function gateSwitches(dir = profileDir()) {
  try {
    if (!existsSync(join(dir, "config.json")) && existsSync(join(dir, "rules.md"))) return ALL_GATES_ON;
    return loadConfig(dir).gates;
  } catch (error) {
    logGate({ hook: "profile-config", decision: "invalid-gates-on", error: error.message });
    return ALL_GATES_ON;
  }
}

export function allow() {
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "allow" });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }));
}

export function fillPluginPath(text) {
  return String(text ?? "").replaceAll("<plugin>", () => PLUGIN_ROOT);
}

export function deny(reason) {
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "deny", reason });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: fillPluginPath(reason) } }));
}

export function addContext(text) {
  const bounded = spillHookOutput(text).text;
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "context", reason: bounded });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: bounded } }));
}

export function ask(reason) {
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "ask", reason });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } }));
}

export function normalizeAgyMcpName(rawName) {
  const name = String(rawName ?? "");
  if (name.startsWith("mcp__") || !name.startsWith("mcp_")) return name;
  const special = /^mcp_(.+)_(ctx_(?:execute_file|execute|batch_execute|batch|fetch_and_index|index)|tool_call|send_to_user|delegate_task|schedule_task|create_threads|t3_thread_(?:launch|handoff|send|send_attachments)|t3_worktree_handoff|t3_project_clone|t3_mcp_server_update|t3_pending_request|t3_queue)$/.exec(name);
  if (special) return `mcp__${special[1]}__${special[2]}`;
  const unambiguousWrite = /^mcp_(.+?)_((?:create|update|delete|edit|add|submit|close|reopen|resolve|dismiss|approve|assign|lock|unlock|reply|respond|set|push)_[a-z0-9_]*(?:pull_?requests?|issues?|reviews?|comments?)[a-z0-9_]*)$/.exec(name);
  if (unambiguousWrite) return `mcp__${unambiguousWrite[1]}__${unambiguousWrite[2]}`;
  const readSubject = /^mcp_(.+?)_((?:get|list|read|view|show|find|fetch|describe|inspect|check)_[a-z0-9_]*(?:pull_?requests?|issues?|reviews?|comments?)[a-z0-9_]*)$/.exec(name);
  if (readSubject) return `mcp__${readSubject[1]}__${readSubject[2]}`;
  const ambiguousOrSubjectWrite = /^mcp_(.+?)_((?:(?:merge|post|review|comment|request|label)_[a-z0-9_]*(?:pull_?requests?|issues?|reviews?|comments?)[a-z0-9_]*|(?:pull_?requests?|issues?|reviews?|comments?)_(?:[a-z0-9_]*_)?(?:create|update|delete|edit|add|submit|close|reopen|resolve|dismiss|approve|assign|lock|unlock|reply|respond|set|push|merge|post|review|comment|request|label)(?:_[a-z0-9_]*)?))$/.exec(name);
  if (ambiguousOrSubjectWrite) return `mcp__${ambiguousOrSubjectWrite[1]}__${ambiguousOrSubjectWrite[2]}`;
  const generic = /^mcp_([^_]+)_(.+)$/.exec(name);
  return generic ? `mcp__${generic[1]}__${generic[2]}` : name;
}

export function resolveTranscriptPath(path) {
  if (typeof path !== "string" || !path) return path;
  if (basename(path) === "transcript.jsonl") {
    const full = join(dirname(path), "transcript_full.jsonl");
    if (existsSync(full)) return full;
  }
  return path;
}

const AGY_RESULT_TYPES = new Set(["GENERIC", "ASK_QUESTION", "RUN_COMMAND", "VIEW_FILE", "CODE_ACTION", "LIST_DIRECTORY", "COMMAND_STATUS", "GREP_SEARCH", "FIND_BY_NAME"]);

function unwrapCompactValue(value, depth = 0) {
  if (depth > 2) return value;
  if (typeof value === "string" && (/^"(?:\\.|[^"\\])*"$/.test(value) || /^[\[{]/.test(value))) {
    try {
      return unwrapCompactValue(JSON.parse(value), depth + 1);
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map((item) => unwrapCompactValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unwrapCompactValue(v, depth + 1)]));
  }
  return value;
}

function parseMcpArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) return rawArgs;
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
}

function normalizeAgyTranscriptCall(callItem, stepIndex, index, compact = false) {
  const rawName = String(callItem?.name ?? "");
  const rawArgs = callItem?.args && typeof callItem.args === "object" ? callItem.args : {};
  const args = compact ? unwrapCompactValue(rawArgs) : rawArgs;
  const id = `agy_${stepIndex ?? 0}_${index}`;
  if (rawName === "ask_question") return { type: "tool_use", id, name: "AskUserQuestion", input: args };
  if (rawName === "run_command") return { type: "tool_use", id, name: "Bash", input: { command: String(args.CommandLine ?? "") } };
  if (rawName === "read_file" || rawName === "view_file") {
    return { type: "tool_use", id, name: "Read", input: { file_path: String(args.Path ?? args.AbsolutePath ?? args.TargetFile ?? "") } };
  }
  if (rawName === "call_mcp_tool") {
    return {
      type: "tool_use",
      id,
      name: `mcp__${String(args.ServerName ?? "")}__${String(args.ToolName ?? "")}`,
      input: parseMcpArgs(args.Arguments ?? args.arguments),
    };
  }
  return { type: "tool_use", id, name: normalizeAgyMcpName(rawName), input: args };
}

export function normalizeTranscriptEntries(rawEntries, { compact = false } = {}) {
  const out = [];
  for (let index = 0; index < rawEntries.length; index += 1) {
    const entry = rawEntries[index];
    if (!entry || typeof entry !== "object") continue;
    if (entry.type === "user" || entry.type === "assistant" || typeof entry.created_at !== "string") {
      out.push(entry);
      continue;
    }
    if (entry.type === "USER_INPUT") {
      out.push({ type: "user", timestamp: entry.created_at, entrypoint: "t3-code", message: { content: [{ type: "text", text: String(entry.content ?? "") }] } });
      continue;
    }
    if (entry.source === "MODEL" && entry.type === "PLANNER_RESPONSE") {
      const content = [];
      const text = typeof entry.content === "string" ? entry.content : "";
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      if (!text.trim() && calls.length === 0) continue;
      if (text) content.push({ type: "text", text });
      const uses = calls.map((callItem, callIndex) => normalizeAgyTranscriptCall(callItem, entry.step_index ?? index, callIndex, compact));
      content.push(...uses);
      const prev = out.at(-1);
      if (
        uses.length === 0 &&
        prev?.type === "assistant" &&
        prev.message?.content?.length === 1 &&
        prev.message.content[0]?.type === "text" &&
        prev.message.content[0].text === text
      ) {
        continue;
      }
      out.push({ type: "assistant", timestamp: entry.created_at, entrypoint: "t3-code", message: { content } });
      for (let offset = 0; offset < uses.length; offset += 1) {
        const next = rawEntries[index + 1 + offset];
        if (!next || !AGY_RESULT_TYPES.has(next.type)) break;
        const rawResultOut = next.toolCallResult?.output ?? next.output ?? next.result ?? (typeof next.content === "string" ? next.content : undefined);
        const resultContent = typeof rawResultOut === "string" ? rawResultOut : rawResultOut !== undefined ? JSON.stringify(rawResultOut) : "";
        out.push({
          type: "user",
          timestamp: next.created_at ?? entry.created_at,
          message: { content: [{ type: "tool_result", tool_use_id: uses[offset].id, is_error: next.status !== "DONE", ...(resultContent ? { content: resultContent } : {}) }] },
        });
      }
    }
  }
  return out;
}

export function readTranscriptTail(path, bytes = 1_500_000) {
  const resolved = resolveTranscriptPath(path);
  if (!resolved) return [];
  const compact = basename(resolved) === "transcript.jsonl";
  let descriptor;
  try {
    const opened = openRegularFileReadOnly(resolved);
    descriptor = opened.fd;
    const size = opened.stat.size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(descriptor, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n");
    if (length < size) lines.shift();
    const raw = lines.flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
    return normalizeTranscriptEntries(raw, { compact });
  } catch {
    return [];
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function isUserPrompt(entry) {
  if (entry?.type !== "user" || entry.isMeta) return false;
  const content = entry.message?.content;
  if (typeof content === "string") return true;
  return Array.isArray(content) && content.some((block) => block?.type === "text") && !content.some((block) => block?.type === "tool_result");
}

export function currentTurn(entries) {
  let start = entries.length;
  while (start > 0 && !isUserPrompt(entries[start - 1])) start -= 1;
  return entries.slice(start);
}

export function toolUses(entries) {
  return entries.flatMap((entry) => (entry.type === "assistant" ? entry.message?.content ?? [] : []).filter((block) => block.type === "tool_use"));
}
