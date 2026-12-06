import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CTX_TOOL, bashInputs } from "../gates/git-gate.mjs";
import { recordActionGrants } from "./action-grant.mjs";
import { dispatchPreToolUse } from "./gate-dispatch.mjs";
import { commandHead } from "./gate-log-call.mjs";
import { STATE_DIR, gateSwitches, logGate, normalizeAgyMcpName, readTranscriptTail, resolveTranscriptPath } from "./hook-io.mjs";
import { loadConfig } from "./profile-config.mjs";
import { resolveMap } from "./project-map.mjs";
import { pushFailed, pushFindings, pushTargets, reportText } from "./push-report.mjs";
import { recordRunApprovals } from "./review-run-approval.mjs";
import { BLOCK_CAP, activeRole, agendaNotice, approvalNotice, buildCompactionCarryover, configWarning, decideNudge, languageReminder, sessionStartBodyRoom, waitingNotice } from "./session-hooks.mjs";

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
  "mcp_t3-code_t3_mcp_server_update",
]);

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
  } catch {
    return value;
  }
}

function parseMcpArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) return rawArgs;
  if (typeof rawArgs === "string") {
    try {
      const parsed = JSON.parse(rawArgs);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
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

function saveSubagentRole(subId, agentType, rootConversationId, state = STATE_DIR) {
  if (!subId || !agentType || /[/\\]/.test(subId)) return;
  const dir = subagentsDir(state);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, `${subId}.json`);
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ agent_type: agentType, rootConversationId: rootConversationId ?? null, at: Date.now() })}\n`, { mode: 0o600 });
  renameSync(tmp, file);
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
    try {
      const desc = JSON.parse(readFileSync(descPath, "utf8"));
      const typeName = desc?.subagentDescriptor?.typeName ?? desc?.typeName ?? desc?.spec?.typeName ?? "";
      const mapped = ROLE_MAP.get(String(typeName));
      if (mapped) return mapped;
    } catch {}
  }
  return null;
}

function readTailLines(path, maxBytes = 2_000_000) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split("\n");
    if (len < size) lines.shift();
    return lines.filter(Boolean);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function lookupSubagentInParentTranscript(raw) {
  const path = raw?.transcriptPath;
  const subId = raw?.conversationId;
  if (typeof path !== "string" || !path || !subId) return null;
  const brainDir = dirname(dirname(dirname(dirname(path))));
  const parentIds = [...new Set([raw?.parentConversationId, raw?.rootConversationId].filter((id) => typeof id === "string" && id && !/[/\\]/.test(id)))];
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
      } catch {
        continue;
      }
      if (row?.type !== "PLANNER_RESPONSE" || !Array.isArray(row.tool_calls)) continue;
      const spawns = row.tool_calls.filter((call) => call?.name === "invoke_subagent");
      if (!spawns.length) continue;
      for (let offset = 1; offset <= row.tool_calls.length + 2 && index + offset < lines.length; offset += 1) {
        let next;
        try {
          next = JSON.parse(lines[index + offset]);
        } catch {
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
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (typeof saved?.agent_type === "string") return saved.agent_type;
    } catch {}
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
  const args = raw?.toolCall?.args && typeof raw.toolCall.args === "object" ? raw.toolCall.args : {};
  const agentType = resolveSubagentType(raw);
  if (agentType === "tedy:reviewer" && !reviewerAllowsTool(rawName, args)) {
    const reason = rewriteForAgy(`tedy reviewer gate: the reviewer is read-only, so tool "${rawName}" is refused. Use read_file, run_command with read-only commands, or Figma read tools, and send your report with send_message.`);
    logGate({ hook: "reviewer-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  if (agentType === "tedy:test-runner" && SPAWN_TOOLS.has(rawName)) {
    const reason = rewriteForAgy(`tedy tester gate: "${rawName}" is refused because the test-runner runs in one isolated context and never spawns subagents.`);
    logGate({ hook: "tester-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  const input = normalizePreToolInput(raw, agentType);
  if (input.invalidMcpArguments) {
    return { decision: "deny", reason: "tedy gate: call_mcp_tool Arguments could not be parsed as JSON, so the call is refused." };
  }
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
  return { decision: "allow" };
}

function tryGitCheck(dir) {
  try {
    return (
      execFileSync(
        "git",
        ["-C", dir, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "rev-parse", "--is-inside-work-tree"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
      ).trim() === "true"
    );
  } catch {
    return false;
  }
}

function readFileHead(path, maxBytes = 512) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, 0);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function recoverAgyStepOutput(raw) {
  const resText = typeof raw?.result === "string" ? raw.result : "";
  if (resText.trim() && !resText.includes(".system_generated/steps/")) return { text: "", failed: false };
  const artDir = cleanFilePath(raw?.artifactDirectoryPath ?? "");
  const rawIdx = raw?.stepIdx ?? raw?.stepIndex ?? resText.match(/\.system_generated\/steps\/(\d+)\/output\.txt/)?.[1];
  if (!artDir || rawIdx === undefined || rawIdx === null || !/^\d+$/.test(String(rawIdx))) return { text: "", failed: false };
  const stepFile = join(artDir, ".system_generated", "steps", String(rawIdx), "output.txt");
  if (!existsSync(stepFile)) return { text: "", failed: false };
  const headChunk = readFileHead(stepFile, 512);
  const firstLine = headChunk.split("\n")[0] ?? "";
  const tailLines = readTailLines(stepFile, 16_384);
  const tailText = tailLines ? tailLines.join("\n") : "";
  return {
    text: `${headChunk}\n${tailText}`,
    failed: /^Command exited with code [1-9]\d*\b/.test(firstLine.trim()),
  };
}

function handlePostToolUse(raw) {
  const rawName = String(raw?.toolCall?.name ?? "");
  if (rawName === "invoke_subagent") {
    recordSpawnedSubagents(raw);
    return {};
  }
  if (rawName === "ask_question") {
    try {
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
  const { inputs = [] } = bashInputs(normalized);
  const command = inputs.map((item) => item.tool_input?.command ?? "").join("\n");
  const targets = [...new Set(inputs.flatMap((item) => pushTargets(item.tool_input?.command ?? "", item.cwd ?? process.cwd())))];
  if (!targets.length) return {};
  const stepOut = recoverAgyStepOutput(raw);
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
    return { overwriteResult: `${base}${reports.join("\n\n")}` };
  } catch (error) {
    logGate({ hook: "push-report", decision: "error", session: raw.conversationId, command: commandHead(command, normalized.cwd), error: error.message });
    const fallback = `tedy report could not check this push (${error.message}). Tell the user, and check \`git status\` and the pushed diff by hand.`;
    const base = typeof raw.result === "string" && raw.result ? `${raw.result}\n\n` : "";
    return { overwriteResult: `${base}${fallback}` };
  }
}

function rewriteForAgy(text) {
  return String(text ?? "")
    .replaceAll("<plugin>", PLUGIN_ROOT)
    .replaceAll("AskUserQuestion", "ask_question")
    .replace(/\/tedy:([a-z0-9-]+)/g, "/tedy-$1");
}

function handleSessionStart(raw) {
  if (isSubagent(raw)) return {};
  try {
    const cwd = resolveHookCwd(raw);
    const resolved = resolveMap(cwd);
    const agenda = agendaNotice(cwd);
    let lang = "";
    try {
      lang = languageReminder(loadConfig().language.chat, "agy");
    } catch {}
    const cfgWarn = configWarning();
    const appNotice = approvalNotice();
    const waitingCap = sessionStartBodyRoom([cfgWarn, appNotice, agenda, lang], BLOCK_CAP);
    const parts = [cfgWarn, appNotice, agenda, resolved && waitingNotice(resolved.map, waitingCap), lang].filter(Boolean).map(rewriteForAgy);
    if (!parts.length) return {};
    return { injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n") } }] };
  } catch (error) {
    logGate({ hook: "pending-handoffs", decision: "skip-on-error", session: raw?.conversationId, error: error.message });
    return {};
  }
}

function handlePreInvocation(raw) {
  if (isSubagent(raw)) return {};
  const lastInput = String(raw?.lastUserInput ?? "");
  if (!lastInput.includes("<CONTEXT_SUMMARY>")) return {};
  const convId = String(raw?.conversationId ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 96);
  if (!convId) return {};
  try {
    const summarySlice = lastInput.slice(0, 2048);
    const digest = createHash("sha256").update(`${convId}:${summarySlice}`).digest("hex").slice(0, 16);
    const dir = compactionsDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const stateFile = join(dir, `${convId}.json`);
    if (existsSync(stateFile)) {
      try {
        const prev = JSON.parse(readFileSync(stateFile, "utf8"));
        if (prev?.digest === digest) return {};
      } catch {}
    }
    const tmp = `${stateFile}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify({ digest, at: Date.now() })}\n`, { mode: 0o600 });
    renameSync(tmp, stateFile);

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
    } catch {}
    const text = lines.filter(Boolean).map(rewriteForAgy).join("\n\n");
    logGate({ hook: "role-reminder", decision: text ? "injected-agy" : "empty", role: role ?? null, session: raw?.conversationId });
    if (!text) return {};
    return { injectSteps: [{ systemMessage: { systemMessage: text } }] };
  } catch (error) {
    logGate({ hook: "role-reminder", decision: "skip-on-error", session: raw?.conversationId, error: error.message });
    return {};
  }
}

function handleStop(raw) {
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
    const decision = decideNudge(readTranscriptTail(raw?.transcriptPath), false, raw?.finalModelOutput);
    logGate({ hook: "decision-nudge", decision: decision.nudge ? "nudge" : "pass", why: decision.why, tail: decision.tail, session: raw?.conversationId });
    return decision.nudge ? { decision: "continue", reason: rewriteForAgy(decision.text) } : { decision: "allow" };
  } catch (error) {
    logGate({ hook: "decision-nudge", decision: "pass-on-error", session: raw?.conversationId, error: error.message });
    return { decision: "allow" };
  }
}

export async function dispatchAntigravityHook(rawText, eventArg = "") {
  const cleanText = String(rawText ?? "").replace(/^\uFEFF/, "");
  let raw;
  try {
    raw = JSON.parse(cleanText);
  } catch {
    logGate({ hook: "antigravity-hook", decision: "hook-input-unreadable", event: eventArg || undefined });
    return { decision: "deny", reason: "tedy gate: could not read this Antigravity hook payload, so the call is refused." };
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
    if (event === "PostToolUse") return handlePostToolUse(raw);
    if (event === "SessionStart") return handleSessionStart(raw);
    if (event === "PreInvocation") return handlePreInvocation(raw);
    if (event === "Stop") return handleStop(raw);
    return {};
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "deny-on-error", event, session: raw.conversationId, error: error.message });
    if (event === "PreToolUse") return { decision: "deny", reason: `tedy gate: internal hook error (${error.message}), so this tool call is refused.` };
    if (event === "Stop") return { decision: "allow" };
    return {};
  }
}

export async function run(argv = process.argv.slice(2)) {
  const eventArg = String(argv[0] ?? "");
  const failClosed = (error) => {
    try {
      logGate({ hook: "antigravity-hook", decision: "fatal-exception", event: eventArg || undefined, error: error?.message ?? String(error) });
    } catch {}
    if (!eventArg || eventArg === "PreToolUse") {
      process.stdout.write(JSON.stringify({ decision: "deny", reason: "tedy gate: unexpected internal hook exception, so this tool call is refused." }));
    } else if (eventArg === "Stop") {
      process.stdout.write(JSON.stringify({ decision: "allow" }));
    } else {
      process.stdout.write("{}");
    }
    process.exit(0);
  };
  process.once("uncaughtException", failClosed);
  process.once("unhandledRejection", failClosed);
  let rawText = "";
  try {
    rawText = readFileSync(0, "utf8");
  } catch {
    process.stdout.write(JSON.stringify({ decision: "deny", reason: "tedy gate: could not read hook stdin, so this tool call is refused." }));
    return;
  }
  const response = await dispatchAntigravityHook(rawText, eventArg);
  process.stdout.write(JSON.stringify(response));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
