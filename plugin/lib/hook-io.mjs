import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { redact } from "./api-request.mjs";
import { loadConfig, profileDir } from "./profile-config.mjs";
import { STATE_DIR } from "./state-dir.mjs";

export { STATE_DIR };

export const MAX_GATE_LOG_BYTES = 5_000_000;
const STALE_GUARD_MS = 60_000;
let call = {};
let activeCapture = null;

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
    const input = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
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
    const fields = Object.fromEntries(Object.entries({ ...call, ...entry }).map(([key, value]) => [key, typeof value === "string" ? redact(value) : value]));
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

export const ALL_GATES_ON = Object.freeze({ noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: true, pushExempt: Object.freeze([]), approvals: "strict" });

export function gateSwitches() {
  try {
    const dir = profileDir();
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

export function deny(reason) {
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "deny", reason });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

export function addContext(text) {
  if (activeCapture) {
    activeCapture.decisions.push({ kind: "context", reason: text });
    return;
  }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } }));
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
  const special = /^mcp_(.+)_(ctx_(?:execute_file|execute|batch_execute|batch|fetch_and_index|index)|tool_call|send_to_user|delegate_task|schedule_task|create_threads|t3_thread_(?:launch|handoff|send|send_attachments)|t3_mcp_server_update)$/.exec(name);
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
    } catch {}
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
      if (typeof entry.content === "string" && entry.content) content.push({ type: "text", text: entry.content });
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      const uses = calls.map((callItem, callIndex) => normalizeAgyTranscriptCall(callItem, entry.step_index ?? index, callIndex, compact));
      content.push(...uses);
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
    descriptor = openSync(resolved, "r");
    const size = fstatSync(descriptor).size;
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
