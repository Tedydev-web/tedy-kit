import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, readFileSync, readSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CTX_TOOL } from "./ctx-tool-patterns.mjs";
import { plannerCrossing, pressureNote } from "./context-pressure.mjs";
import { MAX_HOOK_STDIN_BYTES, STATE_DIR, atomicWriteSync, detectRuntimeHost, gateSwitches, isT3Host, logGate, normalizeAgyMcpName, openRegularFileReadOnly, readStdinBounded, readTranscriptTail, resolveTranscriptPath, spillHookOutput, splitAgyModelThinking } from "./hook-io.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

export const HOOK_TIMEOUT_MS = 3000;
export { isT3Host };

const ROLE_MAP = new Map([
  ["reviewer", "tedy:reviewer"],
  ["tedy-reviewer", "tedy:reviewer"],
  ["tedy:reviewer", "tedy:reviewer"],
  ["test-runner", "tedy:test-runner"],
  ["tedy-test-runner", "tedy:test-runner"],
  ["tedy:test-runner", "tedy:test-runner"],
]);

const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const REVIEWER_NATIVE_TOOLS = new Set(["read_file", "view_file", "read_many_files", "grep_search", "find_by_name", "list_dir", "run_command", "send_message"]);
const FIGMA_READ_TOOLS = new Set(["get_metadata", "get_screenshot", "get_design_context"]);
const INERT_MAIN_TOOLS = new Set(["update_steps", "ask_question", "send_message"]);
const TESTER_BLOCKED_RESOURCE_TOOLS = new Set(["list_resources", "read_resource"]);
const CHECKPOINT_TAIL_BYTES = 131_072;
const SPAWN_TOOLS = new Set([
  "invoke_subagent",
  "define_subagent",
  "swarm",
  "run_workflow",
  "mcp_t3-code_delegate_task",
  "mcp_t3-code_schedule_task",
  "mcp_t3-code_create_threads",
  "mcp_t3-code_t3_thread_launch",
  "mcp_t3-code_t3_thread_handoff",
  "mcp_t3-code_t3_thread_send",
  "mcp_t3-code_t3_thread_send_attachments",
  "mcp_t3-code_t3_worktree_handoff",
  "mcp_t3-code_t3_project_clone",
  "mcp_t3-code_t3_mcp_server_update",
]);
const WARM_SWITCH_MIN_TOKENS = 50_000;

const subagentsDir = (state = STATE_DIR) => join(state, "agy-subagents");
const compactionsDir = (state = STATE_DIR) => join(state, "agy-compactions");
const isSubagent = (raw) =>
  Boolean(
    raw?.conversationId &&
      ((raw?.rootConversationId && raw.conversationId !== raw.rootConversationId) || (raw?.parentConversationId && raw.conversationId !== raw.parentConversationId)),
  );

function cleanFilePath(value) {
  if (typeof value !== "string" || !value) return "";
  if (!/^file:\/\//i.test(value)) return value;
  try {
    return fileURLToPath(value);
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "invalid-file-uri", error: error.message });
    return value;
  }
}

function parseMcpArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) return rawArgs;
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch (error) {
      logGate({ hook: "antigravity-hook", decision: "invalid-mcp-args", error: error.message });
      return null;
    }
  }
  return {};
}

function resolveHookCwd(raw, args = {}, rawName = "") {
  if (rawName === "run_command") {
    const cmdCwd = cleanFilePath(args.Cwd ?? args.cwd ?? "");
    if (cmdCwd) return cmdCwd;
  }
  const home = homedir();
  const rawCwd = cleanFilePath(raw?.cwd ?? "");
  if (rawCwd && rawCwd !== home) return rawCwd;
  const workspaces = [...(Array.isArray(raw?.workspacePaths) ? raw.workspacePaths : []), ...(Array.isArray(raw?.workspaceUris) ? raw.workspaceUris : [])]
    .map(cleanFilePath)
    .filter(Boolean);
  const gitWs = workspaces.find((ws) => existsSync(join(ws, ".git")));
  return gitWs ?? workspaces[0] ?? (rawCwd || process.cwd());
}

function reviewerAllowsTool(rawName, args) {
  if (REVIEWER_NATIVE_TOOLS.has(rawName)) return true;
  if (rawName === "manage_task") {
    const action = String(args?.Action ?? args?.action ?? "").trim().toLowerCase();
    return action === "list" || action === "status";
  }
  if (rawName === "call_mcp_tool") {
    return /figma/i.test(String(args?.ServerName ?? "")) && FIGMA_READ_TOOLS.has(String(args?.ToolName ?? ""));
  }
  const mcp = /^mcp_(.+)_(get_metadata|get_screenshot|get_design_context)$/.exec(rawName);
  return Boolean(mcp && /figma/i.test(mcp[1]));
}

const TESTER_T3_ALLOWED_TOOL_RE = /^(?:request_secret|preview_[a-z0-9_]+|device_[a-z0-9_]+)$/;

function testerAllowsTool(rawName, args) {
  if (SPAWN_TOOLS.has(rawName) || TESTER_BLOCKED_RESOURCE_TOOLS.has(rawName)) return false;
  if (rawName === "call_mcp_tool") {
    const server = String(args?.ServerName ?? "");
    const tool = String(args?.ToolName ?? "");
    if (/figma/i.test(server) && FIGMA_READ_TOOLS.has(tool)) return true;
    if (/t3-code/i.test(server)) {
      if (TESTER_T3_ALLOWED_TOOL_RE.test(tool)) return true;
      if (tool === "tool_call") {
        const inner = parseMcpArguments(args?.Arguments ?? args?.arguments);
        return Boolean(inner && TESTER_T3_ALLOWED_TOOL_RE.test(String(inner.name ?? "").trim()));
      }
    }
    return false;
  }
  if (rawName.startsWith("mcp_")) {
    const figma = /^mcp_(.+)_(get_metadata|get_screenshot|get_design_context)$/.exec(rawName);
    if (figma && /figma/i.test(figma[1])) return true;
    const t3Direct = /^mcp_(.+)_(request_secret|preview_[a-z0-9_]+|device_[a-z0-9_]+)$/.exec(rawName);
    if (t3Direct && /t3-code/i.test(t3Direct[1])) return true;
    const deferred = /^mcp_(.+)_tool_call$/.exec(rawName);
    if (deferred && /t3-code/i.test(deferred[1])) {
      return TESTER_T3_ALLOWED_TOOL_RE.test(String(args?.name ?? "").trim());
    }
    return false;
  }
  return true;
}

function saveSubagentRole(subId, agentType, rootConversationId, state = STATE_DIR) {
  if (!subId || !agentType || /[/\\]/.test(subId)) return;
  const dir = subagentsDir(state);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, `${subId}.json`);
  atomicWriteSync(file, `${JSON.stringify({ agent_type: agentType, rootConversationId: rootConversationId ?? null, at: Date.now() })}\n`, { mode: 0o600 });
}

export function recordSpawnedSubagents(raw, state = STATE_DIR) {
  if (raw?.toolCall?.name !== "invoke_subagent" || raw?.error) return [];
  const args = raw.toolCall.args ?? {};
  const specs = Array.isArray(args.Subagents) ? args.Subagents : [args];
  const ids = [...String(raw.result ?? "").matchAll(/"conversationId"\s*:\s*"([^"]+)"/g)].map((match) => match[1]);
  const recorded = [];
  for (let index = 0; index < ids.length; index += 1) {
    const spec = specs[index] ?? specs[0];
    const mapped = ROLE_MAP.get(String(spec?.TypeName ?? ""));
    if (!mapped) continue;
    saveSubagentRole(ids[index], mapped, raw.rootConversationId ?? raw.conversationId, state);
    recorded.push({ id: ids[index], role: mapped });
  }
  return recorded;
}

function lookupNativeSubagentDescriptor(raw) {
  const path = raw?.transcriptPath;
  const subId = raw?.conversationId;
  if (typeof path !== "string" || !path || typeof subId !== "string" || !subId || /[/\\]/.test(subId)) return null;
  const brainDir = dirname(dirname(dirname(dirname(path))));
  const parentIds = [...new Set([raw?.parentConversationId, raw?.rootConversationId].filter((id) => typeof id === "string" && id && !/[/\\]/.test(id)))];
  for (const parentId of parentIds) {
    const descPath = join(brainDir, parentId, ".system_generated", "subagents", `${subId}.json`);
    if (!existsSync(descPath)) continue;
    let desc;
    try {
      desc = JSON.parse(readFileSync(descPath, "utf8"));
    } catch (error) {
      logGate({ hook: "antigravity-hook", decision: "corrupt-subagent-descriptor", path: descPath, error: error.message });
      throw new Error(`corrupt subagent descriptor ${descPath}: ${error.message}`);
    }
    const typeName = desc?.subagentDescriptor?.typeName ?? desc?.typeName ?? desc?.spec?.typeName ?? "";
    const mapped = ROLE_MAP.get(String(typeName));
    if (mapped) return mapped;
  }
  return null;
}

function readTailChunk(path, maxBytes) {
  let fd;
  try {
    const opened = openRegularFileReadOnly(path);
    fd = opened.fd;
    const size = opened.stat.size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return { text: buf.toString("utf8"), truncated: len < size };
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "tail-read-failed", path, error: error.message });
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readTailLines(path, maxBytes = 2_000_000) {
  const chunk = readTailChunk(path, maxBytes);
  if (!chunk) return null;
  const lines = chunk.text.split("\n");
  if (chunk.truncated) lines.shift();
  return lines.filter(Boolean);
}

function compactTranscriptPath(transcriptPath) {
  if (typeof transcriptPath !== "string" || !transcriptPath) return "";
  if (basename(transcriptPath) === "transcript_full.jsonl") {
    const compact = join(dirname(transcriptPath), "transcript.jsonl");
    if (existsSync(compact)) return compact;
  }
  return transcriptPath;
}

function findLatestCheckpointDigestFromChunk(chunk) {
  if (!chunk || !chunk.text.includes('"CHECKPOINT"')) return null;
  const lines = chunk.text.split("\n");
  if (chunk.truncated) lines.shift();
  let loggedError = false;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line || !line.includes('"CHECKPOINT"')) continue;
    try {
      const row = JSON.parse(line);
      if (row?.type === "CHECKPOINT") {
        return `checkpoint:${row.step_index ?? ""}:${row.created_at ?? ""}`;
      }
    } catch (error) {
      if (!loggedError) {
        logGate({ hook: "role-reminder", decision: "checkpoint-parse-skip", error: error.message });
        loggedError = true;
      }
    }
  }
  return null;
}

const AGY_WARM_WINDOW_MS = 12 * 3_600_000;

function detectAgyWarmSwitch(chunk, raw = {}) {
  if (!chunk || !chunk.text.includes('"PLANNER_RESPONSE"')) return null;
  const lines = chunk.text.split("\n");
  if (chunk.truncated) lines.shift();
  const events = [];
  let loggedParseError = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line || (!line.includes('"PLANNER_RESPONSE"') && !line.includes('"CHECKPOINT"'))) continue;
    try {
      const row = JSON.parse(line);
      const stepIdx = typeof row?.step_index === "number" && Number.isFinite(row.step_index) ? row.step_index : null;
      const ts = Date.parse(row?.created_at ?? "") || 0;
      if (row?.type === "CHECKPOINT") {
        events.push({ kind: "checkpoint", order: index, stepIdx, ts });
        continue;
      }
      if (row?.type !== "PLANNER_RESPONSE" || !row.model) continue;
      if (row.status && row.status !== "DONE") continue;
      const tokens = (Number(row.cache_read_tokens) || 0) + (Number(row.input_tokens) || 0);
      events.push({
        kind: "planner",
        order: index,
        stepIdx,
        ts,
        createdAt: String(row.created_at ?? ""),
        tokens,
        ...splitAgyModelThinking(row.model, row.thinking_level ?? row.thinkingLevel ?? ""),
      });
    } catch (error) {
      if (!loggedParseError) {
        logGate({ hook: "agy-cache-switch-guard", decision: "planner-parse-skip", error: error.message });
        loggedParseError = true;
      }
    }
  }
  const allHaveStep = events.every((e) => e.stepIdx !== null);
  events.sort((a, b) => (allHaveStep ? a.stepIdx - b.stepIdx : a.order - b.order) || a.order - b.order);
  const lastPlannerIdx = events.findLastIndex((e) => e.kind === "planner");
  if (lastPlannerIdx === -1) return null;
  const incomingModel = String(raw?.model ?? raw?.modelId ?? "").trim();
  const incomingThinking = String(raw?.thinkingLevel ?? raw?.thinking_level ?? "").trim();
  let prev = null;
  let curr = null;
  if (incomingModel) {
    if (events.slice(lastPlannerIdx + 1).some((e) => e.kind === "checkpoint")) return null;
    prev = events[lastPlannerIdx];
    const parsedIncoming = splitAgyModelThinking(incomingModel, incomingThinking);
    curr = {
      stepIdx: prev.stepIdx,
      ts: Date.now(),
      createdAt: "incoming",
      tokens: prev.tokens,
      ...parsedIncoming,
    };
  } else {
    const prevPlannerIdx = events.slice(0, lastPlannerIdx).findLastIndex((e) => e.kind === "planner");
    if (prevPlannerIdx === -1) return null;
    if (events.slice(prevPlannerIdx + 1, lastPlannerIdx).some((e) => e.kind === "checkpoint")) return null;
    prev = events[prevPlannerIdx];
    curr = events[lastPlannerIdx];
  }
  if (!prev || !curr || prev.tokens < WARM_SWITCH_MIN_TOKENS) return null;
  if (prev.ts > 0 && curr.ts > prev.ts && curr.ts - prev.ts > AGY_WARM_WINDOW_MS) return null;
  const modelChanged = prev.baseModel !== curr.baseModel;
  const thinkingChanged = Boolean(prev.thinkingLevel && curr.thinkingLevel && prev.thinkingLevel !== curr.thinkingLevel);
  if (!modelChanged && !thinkingChanged) return null;
  const kind = modelChanged ? "model" : "thinking_level";
  const fromLabel = prev.model === curr.model && thinkingChanged ? `${prev.model} (${prev.thinkingLevel})` : prev.model;
  const toLabel = prev.model === curr.model && thinkingChanged ? `${curr.model} (${curr.thinkingLevel})` : curr.model;
  const key = `switch:${kind}:${fromLabel}->${toLabel}:after:${prev.stepIdx ?? prev.createdAt}`;
  const approxK = Math.round(prev.tokens / 1000);
  const message =
    kind === "model"
      ? `tedy cache guard: mid-session model switch (${fromLabel} -> ${toLabel}) invalidates the warm ~${approxK}K-token prompt cache (Layer 1 prefix includes model). Keep one model per long session when possible.`
      : `tedy cache guard: mid-session thinking_level switch (${fromLabel} -> ${toLabel}) invalidates the warm ~${approxK}K-token Gemini 4 prompt cache (Layer 1 prefix includes thinking level). Keep thinking level fixed within a warm session.`;
  return { kind, key, from: fromLabel, to: toLabel, prevTokens: prev.tokens, message };
}

function lookupSubagentInParentTranscript(raw) {
  const path = raw?.transcriptPath;
  const subId = raw?.conversationId;
  if (typeof path !== "string" || !path || !subId) return null;
  const brainDir = dirname(dirname(dirname(dirname(path))));
  const parentIds = [...new Set([raw?.parentConversationId, raw?.rootConversationId].filter((id) => typeof id === "string" && id && !/[/\\]/.test(id)))];
  let loggedParseError = false;
  for (const parentId of parentIds) {
    const rootLogs = join(brainDir, parentId, ".system_generated", "logs");
    const candidate = resolveTranscriptPath(join(rootLogs, "transcript.jsonl"));
    if (!existsSync(candidate)) continue;
    const lines = readTailLines(candidate);
    if (!lines) continue;
    for (let index = 0; index < lines.length; index += 1) {
      let row;
      try {
        row = JSON.parse(lines[index]);
      } catch (error) {
        if (!loggedParseError) {
          logGate({ hook: "antigravity-hook", decision: "transcript-parse-skip", error: error.message });
          loggedParseError = true;
        }
        continue;
      }
      if (row?.type !== "PLANNER_RESPONSE" || !Array.isArray(row.tool_calls)) continue;
      const spawns = row.tool_calls.filter((call) => call?.name === "invoke_subagent");
      if (!spawns.length) continue;
      for (let offset = 1; offset <= row.tool_calls.length + 2 && index + offset < lines.length; offset += 1) {
        let next;
        try {
          next = JSON.parse(lines[index + offset]);
        } catch (error) {
          if (!loggedParseError) {
            logGate({ hook: "antigravity-hook", decision: "transcript-parse-skip", error: error.message });
            loggedParseError = true;
          }
          continue;
        }
        if (next?.type === "USER_INPUT" || next?.type === "PLANNER_RESPONSE") break;
        if (!String(next?.content ?? "").includes(subId)) continue;
        for (const spawnCall of spawns) {
          const specs = Array.isArray(spawnCall.args?.Subagents) ? spawnCall.args.Subagents : [spawnCall.args ?? {}];
          for (const spec of specs) {
            const mapped = ROLE_MAP.get(String(spec?.TypeName ?? ""));
            if (mapped) return mapped;
          }
        }
      }
    }
  }
  return null;
}

export function resolveSubagentType(raw, state = STATE_DIR) {
  const byAgentName = ROLE_MAP.get(String(raw?.agentName ?? ""));
  if (byAgentName) return byAgentName;
  if (!isSubagent(raw)) return null;
  const fromDescriptor = lookupNativeSubagentDescriptor(raw);
  if (fromDescriptor) return fromDescriptor;
  const file = join(subagentsDir(state), `${raw.conversationId}.json`);
  if (existsSync(file)) {
    let saved;
    try {
      saved = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      logGate({ hook: "antigravity-hook", decision: "corrupt-subagent-state", path: file, error: error.message });
      throw new Error(`corrupt subagent state ${file}: ${error.message}`);
    }
    if (typeof saved?.agent_type === "string") return saved.agent_type;
  }
  const fromParent = lookupSubagentInParentTranscript(raw);
  if (fromParent) saveSubagentRole(raw.conversationId, fromParent, raw.rootConversationId ?? raw.parentConversationId, state);
  return fromParent;
}

export function normalizePreToolInput(raw, agentType) {
  const rawName = String(raw?.toolCall?.name ?? "").trim();
  const args = raw?.toolCall?.args && typeof raw.toolCall.args === "object" ? raw.toolCall.args : {};
  const cwd = resolveHookCwd(raw, args, rawName);
  const base = {
    session_id: raw?.conversationId,
    transcript_path: raw?.transcriptPath,
    cwd,
    tool_use_id: raw?.toolCall?.id,
    ...(agentType ? { agent_id: raw?.conversationId, agent_type: agentType } : {}),
    agy: raw,
  };
  if (rawName === "run_command") return { ...base, tool_name: "Bash", tool_input: { command: String(args.CommandLine ?? "") } };
  if (rawName === "manage_task" && String(args.Action ?? args.action ?? "").trim().toLowerCase() === "send_input") {
    return { ...base, tool_name: "Bash", tool_input: { command: String(args.Input ?? args.input ?? "") } };
  }
  if (rawName === "read_file" || rawName === "view_file") {
    const start = typeof args.StartLine === "number" ? args.StartLine : undefined;
    const end = typeof args.EndLine === "number" ? args.EndLine : undefined;
    const byteOffset = typeof args.ByteOffset === "number" ? args.ByteOffset : undefined;
    return {
      ...base,
      tool_name: "Read",
      tool_input: {
        file_path: cleanFilePath(args.Path ?? args.AbsolutePath ?? args.TargetFile ?? ""),
        ...(start !== undefined ? { offset: start } : byteOffset !== undefined ? { offset: byteOffset } : {}),
        ...(end !== undefined ? { limit: Math.max(1, end - (start ?? 1) + 1) } : {}),
      },
    };
  }
  if (rawName === "read_many_files") {
    const first = Array.isArray(args.Paths ?? args.paths) ? (args.Paths ?? args.paths)[0] : args.Path;
    return { ...base, tool_name: "Read", tool_input: { file_path: cleanFilePath(first ?? "") } };
  }
  if (rawName === "grep_search") {
    const searchPath = cleanFilePath(args.SearchPath ?? args.Path ?? "");
    return { ...base, tool_name: "Grep", tool_input: { ...(searchPath ? { path: searchPath } : {}), pattern: String(args.Query ?? "") } };
  }
  if (rawName === "find_by_name" || rawName === "list_dir") {
    const folder = cleanFilePath(args.SearchDirectory ?? args.DirectoryPath ?? args.Path ?? "");
    return { ...base, tool_name: "Grep", tool_input: folder ? { path: folder } : {} };
  }
  if (rawName === "write_file" || rawName === "write_to_file") {
    const filePath = cleanFilePath(args.Path ?? args.TargetFile ?? args.AbsolutePath ?? "");
    const rawContent = String(args.Content ?? args.CodeContent ?? "");
    const existing = args.Append === true && filePath && existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
    return { ...base, tool_name: "Write", tool_input: { file_path: filePath, content: existing + rawContent } };
  }
  if (rawName === "edit_file" || rawName === "replace_file_content" || rawName === "multi_replace_file_content") {
    const filePath = cleanFilePath(args.Path ?? args.TargetFile ?? args.AbsolutePath ?? "");
    const chunks = Array.isArray(args.Edits) ? args.Edits : Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : null;
    if (chunks && chunks.length > 0) {
      return {
        ...base,
        tool_name: "MultiEdit",
        tool_input: {
          file_path: filePath,
          edits: chunks.map((item) => ({
            old_string: String(item?.Target ?? item?.TargetContent ?? item?.OldString ?? ""),
            new_string: String(item?.Replacement ?? item?.ReplacementContent ?? item?.NewString ?? ""),
          })),
        },
      };
    }
    return {
      ...base,
      tool_name: "Edit",
      tool_input: {
        file_path: filePath,
        old_string: String(args.Target ?? args.TargetContent ?? args.OldString ?? ""),
        new_string: String(args.Replacement ?? args.ReplacementContent ?? args.NewString ?? ""),
      },
    };
  }
  if (rawName === "call_mcp_tool") {
    const parsedMcpArgs = parseMcpArguments(args.Arguments ?? args.arguments);
    return {
      ...base,
      tool_name: `mcp__${String(args.ServerName ?? "")}__${String(args.ToolName ?? "")}`,
      tool_input: parsedMcpArgs ?? {},
      invalidMcpArguments: parsedMcpArgs === null,
    };
  }
  return { ...base, tool_name: normalizeAgyMcpName(rawName), tool_input: args };
}

async function handlePreToolUse(raw) {
  const rawName = String(raw?.toolCall?.name ?? "").trim();
  if (!rawName) {
    logGate({ hook: "antigravity-hook", decision: "deny-empty-tool", session: raw?.conversationId });
    return { decision: "deny", reason: "tedy gate: missing tool name in Antigravity PreToolUse payload, so the call is refused." };
  }
  if (!isSubagent(raw) && !raw?.agentName && INERT_MAIN_TOOLS.has(rawName)) {
    return { decision: "allow" };
  }
  const args = raw?.toolCall?.args && typeof raw.toolCall.args === "object" ? raw.toolCall.args : {};
  const agentType = resolveSubagentType(raw);
  if (agentType === "tedy:reviewer" && !reviewerAllowsTool(rawName, args)) {
    const reason = rewriteForAgy(`tedy reviewer gate: the reviewer is read-only, so tool "${rawName}" is refused. Use read_file, run_command with read-only commands, or Figma read tools, and send your report with send_message.`);
    logGate({ hook: "reviewer-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  if (agentType === "tedy:test-runner" && !testerAllowsTool(rawName, args)) {
    const reason = SPAWN_TOOLS.has(rawName)
      ? rewriteForAgy(`tedy tester gate: "${rawName}" is refused because the test-runner runs in one isolated context and never spawns subagents.`)
      : rewriteForAgy(`tedy tester gate: MCP tool "${rawName}" is refused for test-runner. Only Figma read tools and t3-code request_secret, preview_*, or device_* tools are allowed.`);
    logGate({ hook: "tester-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  const input = normalizePreToolInput(raw, agentType);
  if (input.invalidMcpArguments) {
    return { decision: "deny", reason: "tedy gate: call_mcp_tool Arguments could not be parsed as JSON, so the call is refused." };
  }
  const { dispatchPreToolUse } = await import("./gate-dispatch.mjs");
  if (rawName === "read_many_files") {
    const rawList = Array.isArray(args.Paths ?? args.paths) ? (args.Paths ?? args.paths) : [args.Path ?? ""];
    const paths = rawList.length ? rawList.map(cleanFilePath) : [""];
    for (const filePath of paths) {
      const verdict = await dispatchPreToolUse({ ...input, tool_name: "Read", tool_input: { file_path: filePath } });
      if (verdict.kind === "deny") return { decision: "deny", reason: rewriteForAgy(verdict.reason) };
    }
    return { decision: "allow" };
  }
  const verdict = await dispatchPreToolUse(input);
  if (verdict.kind === "deny") return { decision: "deny", reason: rewriteForAgy(verdict.reason) };
  if (verdict.kind === "allow" && !agentType && !isSubagent(raw) && !raw?.agentName) return { decision: "auto_approve" };
  return { decision: "allow" };
}

function tryGitCheck(dir) {
  try {
    return (
      execFileSync(
        "git",
        [...SAFE_GIT_FLAGS, "-C", dir, "rev-parse", "--is-inside-work-tree"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: scrubGitEnv(process.env) },
      ).trim() === "true"
    );
  } catch (error) {
    logGate({ hook: "push-report", decision: "git-check-skipped", dir, error: error.message });
    return false;
  }
}

function readFileHead(path, maxBytes = 512) {
  let fd;
  try {
    const opened = openRegularFileReadOnly(path);
    fd = opened.fd;
    const size = opened.stat.size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, 0);
    return buf.toString("utf8");
  } catch (error) {
    logGate({ hook: "push-report", decision: "step-head-read-failed", path, error: error.message });
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function recoverAgyStepOutput(raw) {
  const resText = typeof raw?.result === "string" ? raw.result : "";
  const inlineFailed = /^Command exited with code [1-9]\d*\b|publish-batch: item \d+ of \d+ failed|refused by publish-batch/m.test(resText);
  if (resText.trim() && !resText.includes(".system_generated/steps/")) return { text: resText, failed: inlineFailed };
  const artDir = cleanFilePath(raw?.artifactDirectoryPath ?? "");
  const rawIdx = raw?.stepIdx ?? raw?.stepIndex ?? resText.match(/\.system_generated\/steps\/(\d+)\/output\.txt/)?.[1];
  if (!artDir || rawIdx === undefined || rawIdx === null || !/^\d+$/.test(String(rawIdx))) return { text: resText, failed: inlineFailed };
  const stepFile = join(artDir, ".system_generated", "steps", String(rawIdx), "output.txt");
  if (!existsSync(stepFile)) return { text: resText, failed: inlineFailed };
  const headChunk = readFileHead(stepFile, 512);
  const firstLine = headChunk.split("\n")[0] ?? "";
  const tailLines = readTailLines(stepFile, 16_384);
  const tailText = tailLines ? tailLines.join("\n") : "";
  const combined = `${headChunk}\n${tailText}`;
  return {
    text: combined,
    failed: inlineFailed || /^Command exited with code [1-9]\d*\b/.test(firstLine.trim()) || /publish-batch: item \d+ of \d+ failed|refused by publish-batch/m.test(combined),
  };
}

async function handlePostToolUse(raw) {
  const rawName = String(raw?.toolCall?.name ?? "");
  if (rawName === "invoke_subagent") {
    recordSpawnedSubagents(raw);
    return {};
  }
  if (rawName === "ask_question") {
    try {
      const [{ recordRunApprovals }, { recordActionGrants }] = await Promise.all([
        import("./review-run-approval.mjs"),
        import("./action-grant.mjs"),
      ]);
      const payload = {
        session_id: raw.conversationId,
        agy: raw,
        tool_use_id: raw.toolCall?.id,
        tool_input: raw.toolCall?.args,
        agy_result: raw.result,
        agy_error: raw.error,
      };
      const heads = recordRunApprovals(payload);
      if (heads.length) logGate({ hook: "review-run-approval", decision: "approved", heads, session: raw.conversationId, tool_use_id: raw.toolCall?.id });
      const grants = recordActionGrants(payload);
      if (grants.length) logGate({ hook: "action-grant", decision: "minted", tokens: grants, session: raw.rootConversationId ?? raw.conversationId, tool_use_id: raw.toolCall?.id });
    } catch (error) {
      logGate({ hook: "review-run-approval", decision: "record-failed", session: raw.conversationId, error: error.message });
    }
    return {};
  }
  const normalized = normalizePreToolInput(raw, null);
  if (normalized.tool_name !== "Bash" && !CTX_TOOL.test(normalized.tool_name)) return {};
  const [{ bashInputs }, { commandHead }, { pushFailed, pushFindings, pushTargets, reportText }] = await Promise.all([
    import("./shell-unreadable.mjs"),
    import("./gate-log-call.mjs"),
    import("./push-report.mjs"),
  ]);
  const { inputs = [] } = bashInputs(normalized);
  const command = inputs.map((item) => item.tool_input?.command ?? "").join("\n");
  const stepOut = recoverAgyStepOutput(raw);
  if ((raw.error || stepOut.failed) && /\bpublish-batch\.mjs\b/.test(command)) {
    try {
      const { revokeSessionGrants, rootSession } = await import("./action-grant.mjs");
      revokeSessionGrants(rootSession({ session_id: raw.conversationId, agy: raw }), { reason: "post-tool-batch-failure" });
    } catch (error) {
      logGate({ hook: "action-grant", decision: "revoke-on-failure-error", session: raw?.conversationId, error: error.message });
    }
  }
  const targets = [...new Set(inputs.flatMap((item) => pushTargets(item.tool_input?.command ?? "", item.cwd ?? process.cwd())))];
  if (!targets.length) return {};
  const output = `${String(raw.error ?? "")}\n${String(raw.result ?? "")}\n${stepOut.text}`;
  if (raw.error || stepOut.failed || pushFailed(output)) {
    logGate({ hook: "push-report", decision: "skipped-failed-push", session: raw.conversationId, command: commandHead(command, normalized.cwd), cwd: normalized.cwd });
    return {};
  }
  try {
    const reports = targets
      .filter(tryGitCheck)
      .map((dir) => reportText(dir, pushFindings(dir, { comments: gateSwitches().noComments !== false })))
      .filter(Boolean);
    logGate({ hook: "push-report", decision: reports.length ? "reported" : "clean", session: raw.conversationId, command: commandHead(command, normalized.cwd), cwd: normalized.cwd });
    if (!reports.length) return {};
    const base = typeof raw.result === "string" && raw.result ? `${raw.result}\n\n` : "";
    return { overwriteResult: spillHookOutput(`${base}${reports.join("\n\n")}`, { prefix: "agy-push-report" }).text };
  } catch (error) {
    logGate({ hook: "push-report", decision: "error", session: raw.conversationId, command: commandHead(command, normalized.cwd), error: error.message });
    const fallback = `tedy report could not check this push (${error.message}). Tell the user, and check \`git status\` and the pushed diff by hand.`;
    const base = typeof raw.result === "string" && raw.result ? `${raw.result}\n\n` : "";
    return { overwriteResult: spillHookOutput(`${base}${fallback}`, { prefix: "agy-push-report" }).text };
  }
}

function rewriteForAgy(text) {
  return String(text ?? "")
    .replaceAll("<plugin>", PLUGIN_ROOT)
    .replaceAll("AskUserQuestion", "ask_question")
    .replaceAll("as a plain Bash command", "as a plain `run_command` call")
    .replace(/\bRead with offset\/limit\b/g, "read_file with StartLine/EndLine")
    .replace(/, or Read instead\b/g, ", or read_file instead")
    .replace(/\/tedy:([a-z0-9-]+)/g, "/tedy-$1");
}

async function handleSessionStart(raw) {
  if (isSubagent(raw)) return {};
  try {
    const [{ loadConfig }, { resolveMap }, sessionHooks] = await Promise.all([
      import("./profile-config.mjs"),
      import("./project-map.mjs"),
      import("./session-hooks.mjs"),
    ]);
    const cwd = resolveHookCwd(raw);
    const resolved = resolveMap(cwd);
    const agenda = sessionHooks.agendaNotice(cwd);
    let lang = "";
    try {
      lang = sessionHooks.languageReminder(loadConfig().language.chat, "agy");
    } catch (error) {
      logGate({ hook: "session-start", decision: "config-read-error", session: raw?.conversationId, error: error.message });
    }
    const hostSurface = detectRuntimeHost(process.env, { defaultSurface: "antigravity" }).surface;
    const useUserMarkdown = hostSurface === "antigravity";
    const cfgWarn = sessionHooks.configWarning();
    const appNotice = sessionHooks.approvalNotice();
    const rtNotice = sessionHooks.runtimeNotice();
    const staleWarn = sessionHooks.staleCheckoutNotice(cwd);
    const waitingCap = sessionHooks.sessionStartBodyRoom([useUserMarkdown ? "" : cfgWarn, appNotice, agenda, rtNotice, staleWarn, lang], sessionHooks.BLOCK_CAP);
    const parts = [useUserMarkdown ? "" : cfgWarn, appNotice, agenda, rtNotice, staleWarn, resolved && sessionHooks.waitingNotice(resolved.map, waitingCap), lang].filter(Boolean).map(rewriteForAgy);
    const steps = [];
    if (parts.length) {
      const bounded = spillHookOutput(parts.join("\n\n"), { prefix: "agy-session-start" }).text;
      steps.push({ systemMessage: { systemMessage: bounded } });
    }
    if (cfgWarn && useUserMarkdown) {
      const cleanHumanWarn = rewriteForAgy(cfgWarn)
        .replace(/,\s*and tell the user in this reply\./i, ".")
        .replace(/\s*Tell the user in this reply\./i, "")
        .trim();
      const boundedWarn = spillHookOutput(cleanHumanWarn, { prefix: "agy-config-warning" }).text;
      steps.push({ systemMessage: { systemMessage: "", metadata: { user_markdown: boundedWarn } } });
    }
    if (!steps.length) return {};
    logGate({ hook: "session-start", decision: "injected-agy", host: hostSurface, userMarkdown: Boolean(cfgWarn && useUserMarkdown), session: raw?.conversationId });
    return { injectSteps: steps };
  } catch (error) {
    logGate({ hook: "pending-handoffs", decision: "skip-on-error", session: raw?.conversationId, error: error.message });
    return {};
  }
}

function pairInvocation(raw, event, injected = false) {
  if (isSubagent(raw) || typeof raw.conversationId !== "string" || !raw.conversationId) return;
  const key = createHash("sha256").update(raw.conversationId).digest("hex");
  const file = join(STATE_DIR, "agy-invocations", key);
  try {
    if (event === "Stop") {
      unlinkSync(file);
      return;
    }
    const { invocationNum, initialNumSteps } = raw;
    if (![invocationNum, initialNumSteps].every(v => Number.isSafeInteger(v) && v >= 0)) return;
    const marker = JSON.stringify([initialNumSteps, invocationNum]);
    if (event === "PreInvocation") {
      if (injected || (process.env.TEDY_SMOKE_PAIR === "1" && invocationNum === 0)) {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        atomicWriteSync(file, marker);
      }
      return;
    }
    const { fd, stat } = openRegularFileReadOnly(file);
    try {
      if (stat.size !== marker.length || readFileSync(fd, "utf8") !== marker) return;
    } finally {
      closeSync(fd);
    }
    unlinkSync(file);
    logGate({ hook: "agy-invocation", decision: "paired", session: raw.conversationId, invocationNum, initialNumSteps });
  } catch (error) {
    if (error.code !== "ENOENT") logGate({ hook: "agy-invocation", decision: "unavailable", error: error.code });
  }
}

async function handlePreInvocation(raw) {
  if (isSubagent(raw)) return {};
  const lastInput = String(raw?.lastUserInput ?? "");
  const targetTranscript = compactTranscriptPath(raw?.transcriptPath);
  const tailChunk = targetTranscript && existsSync(targetTranscript) ? readTailChunk(targetTranscript, CHECKPOINT_TAIL_BYTES) : null;
  const checkpointKey = findLatestCheckpointDigestFromChunk(tailChunk);
  const warmSwitch = detectAgyWarmSwitch(tailChunk, raw);
  const hasSummaryTag = lastInput.includes("<CONTEXT_SUMMARY>");
  const pressure = hasSummaryTag ? null : plannerCrossing(tailChunk);
  if (!checkpointKey && !hasSummaryTag && !warmSwitch && !pressure) return {};
  const convId = String(raw?.conversationId ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 96);
  if (!convId) return {};
  try {
    const dir = compactionsDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const stateFile = join(dir, `${convId}.json`);
    let prevState = {};
    if (existsSync(stateFile)) {
      try {
        prevState = JSON.parse(readFileSync(stateFile, "utf8")) ?? {};
      } catch (error) {
        logGate({ hook: "role-reminder", decision: "state-read-error", session: raw?.conversationId, error: error.message });
      }
    }
    const steps = [];
    let stateDirty = false;
    const nextState = { ...prevState };
    if (pressure && Number.isSafeInteger(pressure.id) && prevState.pressureStep !== pressure.id) {
      nextState.pressureStep = pressure.id;
      stateDirty = true;
      steps.push({ systemMessage: { systemMessage: pressureNote } });
    }

    if (checkpointKey || hasSummaryTag) {
      const digestSource = checkpointKey ? `${convId}:${checkpointKey}` : `${convId}:${lastInput.slice(0, 2048)}`;
      const digest = createHash("sha256").update(digestSource).digest("hex").slice(0, 16);
      if (prevState.digest !== digest) {
        const [{ loadConfig }, { activeRole, buildCompactionCarryover, languageReminder }] = await Promise.all([
          import("./profile-config.mjs"),
          import("./session-hooks.mjs"),
        ]);
        const lines = [];
        const tail = readTranscriptTail(raw?.transcriptPath, 4_000_000);
        const role = activeRole(tail);
        if (role) {
          const agyRole = role.replace("tedy:", "tedy-");
          lines.push(`Active role before compaction: /${agyRole}. Read ${PLUGIN_ROOT}/skills/${agyRole}/SKILL.md again before the next step of the same kind so its iron laws stay loaded.`);
        }
        const carry = buildCompactionCarryover(tail);
        if (carry) lines.push(carry);
        try {
          lines.push(languageReminder(loadConfig().language.chat, "agy"));
        } catch (error) {
          logGate({ hook: "role-reminder", decision: "config-read-error", session: raw?.conversationId, error: error.message });
        }
        const text = lines.filter(Boolean).map(rewriteForAgy).join("\n\n");
        nextState.digest = digest;
        nextState.via = checkpointKey ? "checkpoint" : "summary-tag";
        nextState.at = Date.now();
        stateDirty = true;
        const hostSurface = detectRuntimeHost(process.env, { defaultSurface: "antigravity" }).surface;
        logGate({ hook: "role-reminder", decision: text ? "injected-agy" : "empty", host: hostSurface, via: nextState.via, role: role ?? null, session: raw?.conversationId });
        if (text) {
          const bounded = spillHookOutput(text, { prefix: "agy-role-reminder" }).text;
          steps.push({ systemMessage: { systemMessage: bounded } });
        }
      }
    }

    if (warmSwitch && prevState.lastSwitchKey !== warmSwitch.key) {
      const hostSurface = detectRuntimeHost(process.env, { defaultSurface: "antigravity" }).surface;
      const useUserMarkdown = hostSurface === "antigravity";
      nextState.lastSwitchKey = warmSwitch.key;
      nextState.lastSwitchAt = Date.now();
      stateDirty = true;
      logGate({
        hook: "agy-cache-switch-guard",
        decision: useUserMarkdown ? "warn-user-markdown" : "skipped-non-native-surface",
        host: hostSurface,
        kind: warmSwitch.kind,
        from: warmSwitch.from,
        to: warmSwitch.to,
        prevTokens: warmSwitch.prevTokens,
        session: raw?.conversationId,
      });
      if (useUserMarkdown) {
        steps.push({ systemMessage: { systemMessage: "", metadata: { user_markdown: warmSwitch.message } } });
      }
    }

    if (stateDirty) {
      atomicWriteSync(stateFile, `${JSON.stringify(nextState)}\n`, { mode: 0o600 });
    }
    return steps.length ? { injectSteps: steps } : {};
  } catch (error) {
    logGate({ hook: "role-reminder", decision: "skip-on-error", session: raw?.conversationId, error: error.message });
    return {};
  }
}

async function handleStop(raw) {
  if (
    isSubagent(raw) ||
    raw?.fullyIdle === false ||
    raw?.continuationActive === true ||
    Number(raw?.executionNum ?? 0) > 0 ||
    (raw?.terminationReason && raw.terminationReason !== "NO_TOOL_CALL")
  ) {
    return { decision: "allow" };
  }
  try {
    const { decideNudge } = await import("./session-hooks.mjs");
    const decision = decideNudge(readTranscriptTail(raw?.transcriptPath), false, raw?.finalModelOutput);
    logGate({ hook: "decision-nudge", decision: decision.nudge ? "nudge" : "pass", why: decision.why, tail: decision.tail, session: raw?.conversationId });
    return decision.nudge ? { decision: "continue", reason: rewriteForAgy(decision.text) } : { decision: "allow" };
  } catch (error) {
    logGate({ hook: "decision-nudge", decision: "pass-on-error", session: raw?.conversationId, error: error.message });
    return { decision: "allow" };
  }
}

function failClosedResponse(eventArg, reason) {
  if (!eventArg || eventArg === "PreToolUse") return { decision: "deny", reason };
  if (eventArg === "Stop") return { decision: "allow" };
  return {};
}

export async function dispatchAntigravityHook(rawText, eventArg = "") {
  const cleanText = String(rawText ?? "").replace(/^\uFEFF/, "");
  let raw;
  try {
    raw = JSON.parse(cleanText);
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "hook-input-unreadable", event: eventArg || undefined, error: error.message });
    return failClosedResponse(eventArg, "tedy gate: could not read this Antigravity hook payload, so the call is refused.");
  }
  const event = String(eventArg || raw?.hookEventName || (raw?.toolCall ? "PreToolUse" : ""));
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !event) {
    if (event === "PreToolUse") {
      return { decision: "deny", reason: "tedy gate: malformed Antigravity PreToolUse payload, so the call is refused." };
    }
    return {};
  }
  try {
    if (event === "PreToolUse") return await handlePreToolUse(raw);
    if (event === "PostToolUse") return await handlePostToolUse(raw);
    if (event === "SessionStart") return await handleSessionStart(raw);
    if (event === "PreInvocation") {
      const output = await handlePreInvocation(raw);
      pairInvocation(raw, event, Boolean(output.injectSteps?.length));
      return output;
    }
    if (event === "PostInvocation" || event === "Stop") pairInvocation(raw, event);
    if (event === "Stop") return await handleStop(raw);
    return {};
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "deny-on-error", event, session: raw.conversationId, error: error.message });
    return failClosedResponse(event, `tedy gate: internal hook error (${error.message}), so this tool call is refused.`);
  }
}

export async function dispatchWithTimeout(rawText, eventArg = "", { timeoutMs = HOOK_TIMEOUT_MS, dispatch = dispatchAntigravityHook, onTimeout } = {}) {
  let timer;
  const timeoutPromise = new Promise((resolveTimeout) => {
    timer = setTimeout(() => {
      if (typeof onTimeout === "function") onTimeout();
      logGate({ hook: "antigravity-hook", decision: "timeout-fail-closed", event: eventArg || undefined, timeoutMs });
      resolveTimeout(failClosedResponse(eventArg, `tedy gate: Antigravity hook timed out after ${timeoutMs}ms, so this tool call is refused.`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([dispatch(rawText, eventArg), timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

export async function run(argv = process.argv.slice(2), { exitOnTimeout = true } = {}) {
  const eventArg = String(argv[0] ?? "");
  const failClosed = (error) => {
    try {
      logGate({ hook: "antigravity-hook", decision: "fatal-exception", event: eventArg || undefined, error: error?.message ?? String(error) });
    } catch (logError) {
      try {
        process.stderr.write(`tedy antigravity-hook fatal log error: ${logError?.message ?? String(logError)}\n`);
      } catch (stderrError) {
        void stderrError;
      }
    }
    process.stdout.write(JSON.stringify(failClosedResponse(eventArg, "tedy gate: unexpected internal hook exception, so this tool call is refused.")));
    process.exit(0);
  };
  process.once("uncaughtException", failClosed);
  process.once("unhandledRejection", failClosed);
  let rawText = "";
  try {
    rawText = readStdinBounded(0, MAX_HOOK_STDIN_BYTES);
  } catch (error) {
    try {
      process.stderr.write(`tedy antigravity-hook stdin error: ${error?.message ?? String(error)}\n`);
    } catch (stderrError) {
      void stderrError;
    }
    logGate({ hook: "antigravity-hook", decision: "hook-stdin-failed", event: eventArg || undefined, error: error?.message ?? String(error) });
    process.stdout.write(JSON.stringify(failClosedResponse(eventArg, "tedy gate: could not read hook stdin (or exceeded 1 MiB cap), so this tool call is refused.")));
    return;
  }
  let timedOut = false;
  const response = await dispatchWithTimeout(rawText, eventArg, { onTimeout: () => { timedOut = true; } });
  process.stdout.write(JSON.stringify(response));
  if (timedOut && exitOnTimeout) process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
