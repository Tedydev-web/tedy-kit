import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { redact } from "./api-request.mjs";
import { loadConfig, profileDir } from "./profile-config.mjs";
import { STATE_DIR } from "./state-dir.mjs";

export { STATE_DIR };

export const MAX_GATE_LOG_BYTES = 5_000_000;
const STALE_GUARD_MS = 60_000;
let call = {};

export function readHookInput({ askOnFailure = false } = {}) {
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    call = Object.fromEntries(Object.entries({ session: input?.session_id, tool: input?.tool_name, cwd: input?.cwd }).filter(([, value]) => typeof value === "string"));
    return input;
  } catch {
    logGate({ hook: basename(process.argv[1] ?? "", ".mjs"), decision: "hook-input-unreadable" });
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
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), root: process.env.CLAUDE_PLUGIN_ROOT, ...fields }) + "\n", { mode: 0o600 });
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

export function deny(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
}

export function addContext(text) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: text } }));
}

export function ask(reason) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } }));
}

export function readTranscriptTail(path, bytes = 1_500_000) {
  if (!path) return [];
  let descriptor;
  try {
    descriptor = openSync(path, "r");
    const size = fstatSync(descriptor).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(descriptor, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n");
    if (length < size) lines.shift();
    return lines.flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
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
