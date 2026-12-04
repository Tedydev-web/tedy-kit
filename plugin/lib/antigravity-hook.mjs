import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CTX_TOOL, bashInputs, run as gitGateRun } from "../gates/git-gate.mjs";
import { run as hostWriteGateRun } from "../gates/host-write-gate.mjs";
import { run as infraGateRun } from "../gates/infra-gate.mjs";
import { run as infraSecretsRun } from "../gates/infra-secrets-gate.mjs";
import { run as noCommentsRun } from "../gates/no-comments-gate.mjs";
import { run as profileGuardRun } from "../gates/profile-guard-gate.mjs";
import { run as reviewRunGateRun } from "../gates/review-run-gate.mjs";
import { run as reviewerRun } from "../gates/reviewer-gate.mjs";
import { run as testerRun } from "../gates/tester-gate.mjs";
import { run as trackerTokenRun } from "../gates/tracker-token-gate.mjs";
import { commandHead } from "./gate-log-call.mjs";
import { STATE_DIR, gateSwitches, logGate, normalizeAgyMcpName, readTranscriptTail, resolveTranscriptPath, withHookCapture } from "./hook-io.mjs";
import { loadConfig } from "./profile-config.mjs";
import { resolveMap } from "./project-map.mjs";
import { pushFailed, pushFindings, pushTargets, reportText } from "./push-report.mjs";
import { recordRunApprovals } from "./review-run-approval.mjs";
import { BLOCK_CAP, agendaNotice, approvalNotice, configWarning, decideNudge, languageReminder, waitingNotice } from "./session-hooks.mjs";

const ROLE_MAP = new Map([
  ["reviewer", "tedy:reviewer"],
  ["tedy-reviewer", "tedy:reviewer"],
  ["tedy:reviewer", "tedy:reviewer"],
  ["test-runner", "tedy:test-runner"],
  ["tedy-test-runner", "tedy:test-runner"],
  ["tedy:test-runner", "tedy:test-runner"],
]);

const REVIEWER_NATIVE_TOOLS = new Set(["read_file", "grep_search", "find_by_name", "list_dir", "run_command", "manage_task", "send_message"]);
const FIGMA_READ_TOOLS = new Set(["get_metadata", "get_screenshot", "get_design_context"]);
const SPAWN_TOOLS = new Set(["invoke_subagent", "define_subagent", "swarm", "run_workflow"]);
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const READ_TOOLS = new Set(["Read", "Grep"]);
const CTX_INDEX_TOOL = /^mcp__.+__ctx_(?:execute|execute_file|batch_execute|batch|index|fetch_and_index)$/;

const subagentsDir = (state = STATE_DIR) => join(state, "agy-subagents");
const isSubagent = (raw) => Boolean(raw?.conversationId && raw?.rootConversationId && raw.conversationId !== raw.rootConversationId);

function reviewerAllowsTool(rawName, args) {
  if (REVIEWER_NATIVE_TOOLS.has(rawName)) return true;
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

function lookupSubagentInParentTranscript(raw) {
  const path = raw?.transcriptPath;
  const rootId = raw?.rootConversationId;
  const subId = raw?.conversationId;
  if (typeof path !== "string" || !path || !rootId || !subId) return null;
  const brainDir = dirname(dirname(dirname(dirname(path))));
  const rootLogs = join(brainDir, rootId, ".system_generated", "logs");
  const candidate = resolveTranscriptPath(join(rootLogs, "transcript.jsonl"));
  if (!existsSync(candidate)) return null;
  let lines;
  try {
    lines = readFileSync(candidate, "utf8").trim().split("\n");
  } catch {
    return null;
  }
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
      if (next?.type !== "GENERIC") break;
      if (!String(next.content ?? "").includes(subId)) continue;
      for (const spawnCall of spawns) {
        const specs = Array.isArray(spawnCall.args?.Subagents) ? spawnCall.args.Subagents : [spawnCall.args ?? {}];
        for (const spec of specs) {
          const mapped = ROLE_MAP.get(String(spec?.TypeName ?? ""));
          if (mapped) return mapped;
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
  const file = join(subagentsDir(state), `${raw.conversationId}.json`);
  if (existsSync(file)) {
    try {
      const saved = JSON.parse(readFileSync(file, "utf8"));
      if (typeof saved?.agent_type === "string") return saved.agent_type;
    } catch {}
  }
  const fromParent = lookupSubagentInParentTranscript(raw);
  if (fromParent) saveSubagentRole(raw.conversationId, fromParent, raw.rootConversationId, state);
  return fromParent;
}

export function normalizePreToolInput(raw, agentType) {
  const rawName = String(raw?.toolCall?.name ?? "");
  const args = raw?.toolCall?.args && typeof raw.toolCall.args === "object" ? raw.toolCall.args : {};
  const cwd = typeof raw?.cwd === "string" && raw.cwd ? raw.cwd : raw?.workspacePaths?.[0] ?? process.cwd();
  const base = {
    session_id: raw?.conversationId,
    transcript_path: raw?.transcriptPath,
    cwd,
    tool_use_id: raw?.toolCall?.id,
    ...(agentType ? { agent_id: raw?.conversationId, agent_type: agentType } : {}),
    agy: raw,
  };
  if (rawName === "run_command") return { ...base, tool_name: "Bash", tool_input: { command: String(args.CommandLine ?? "") } };
  if (rawName === "read_file") return { ...base, tool_name: "Read", tool_input: { file_path: String(args.Path ?? args.AbsolutePath ?? args.TargetFile ?? "") } };
  if (rawName === "grep_search") return { ...base, tool_name: "Grep", tool_input: { ...(args.SearchPath ?? args.Path ? { path: String(args.SearchPath ?? args.Path) } : {}), pattern: String(args.Query ?? "") } };
  if (rawName === "find_by_name" || rawName === "list_dir") {
    const folder = args.SearchDirectory ?? args.DirectoryPath ?? args.Path;
    return { ...base, tool_name: "Grep", tool_input: folder ? { path: String(folder) } : {} };
  }
  if (rawName === "write_file") {
    const filePath = String(args.Path ?? args.TargetFile ?? args.AbsolutePath ?? "");
    const rawContent = String(args.Content ?? args.CodeContent ?? "");
    const existing = args.Append === true && filePath && existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
    return { ...base, tool_name: "Write", tool_input: { file_path: filePath, content: existing + rawContent } };
  }
  if (rawName === "edit_file") {
    const filePath = String(args.Path ?? args.TargetFile ?? "");
    if (Array.isArray(args.Edits) && args.Edits.length > 0) {
      return {
        ...base,
        tool_name: "MultiEdit",
        tool_input: {
          file_path: filePath,
          edits: args.Edits.map((item) => ({ old_string: String(item?.Target ?? item?.OldString ?? ""), new_string: String(item?.Replacement ?? item?.NewString ?? "") })),
        },
      };
    }
    return {
      ...base,
      tool_name: "Edit",
      tool_input: { file_path: filePath, old_string: String(args.Target ?? args.OldString ?? ""), new_string: String(args.Replacement ?? args.NewString ?? "") },
    };
  }
  if (rawName === "call_mcp_tool") {
    return {
      ...base,
      tool_name: `mcp__${String(args.ServerName ?? "")}__${String(args.ToolName ?? "")}`,
      tool_input: args.Arguments && typeof args.Arguments === "object" ? args.Arguments : {},
    };
  }
  return { ...base, tool_name: normalizeAgyMcpName(rawName), tool_input: args };
}

async function handlePreToolUse(raw) {
  const rawName = String(raw?.toolCall?.name ?? "");
  const args = raw?.toolCall?.args && typeof raw.toolCall.args === "object" ? raw.toolCall.args : {};
  const agentType = resolveSubagentType(raw);
  if (agentType === "tedy:reviewer" && !reviewerAllowsTool(rawName, args)) {
    const reason = `tedy reviewer gate: the reviewer is read-only, so tool "${rawName}" is refused. Use read_file, run_command with read-only commands, or Figma read tools, and send your report with send_message.`;
    logGate({ hook: "reviewer-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  if (agentType === "tedy:test-runner" && SPAWN_TOOLS.has(rawName)) {
    const reason = `tedy tester gate: "${rawName}" is refused because the test-runner runs in one isolated context and never spawns subagents.`;
    logGate({ hook: "tester-gate", decision: "deny", agent: raw?.conversationId, tool: rawName, cwd: raw?.cwd, reason });
    return { decision: "deny", reason };
  }
  const input = normalizePreToolInput(raw, agentType);
  const tool = input.tool_name;
  const gates = [];
  if (EDIT_TOOLS.has(tool)) gates.push(noCommentsRun, profileGuardRun, testerRun);
  if (READ_TOOLS.has(tool)) gates.push(trackerTokenRun, infraSecretsRun);
  if (tool === "Bash" || CTX_TOOL.test(tool)) {
    gates.push(gitGateRun, infraGateRun, profileGuardRun, trackerTokenRun, infraSecretsRun);
    if (tool === "Bash") gates.push(reviewerRun, testerRun);
    gates.push(reviewRunGateRun);
  } else if (CTX_INDEX_TOOL.test(tool)) {
    gates.push(trackerTokenRun, infraSecretsRun);
  }
  if (/^mcp__.+__/.test(tool)) gates.push(hostWriteGateRun);
  if (!gates.length) return { decision: "allow" };

  const decisions = await withHookCapture(input, async () => {
    for (const gate of gates) await gate();
  });
  const denied = decisions.find((item) => item.kind === "deny");
  if (denied) return { decision: "deny", reason: denied.reason };
  const asked = decisions.find((item) => item.kind === "ask");
  if (asked) return { decision: "force_ask", reason: asked.reason };
  return { decision: "allow" };
}

function tryGitCheck(dir) {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "true";
  } catch {
    return false;
  }
}

function handlePostToolUse(raw) {
  const rawName = String(raw?.toolCall?.name ?? "");
  if (rawName === "invoke_subagent") {
    recordSpawnedSubagents(raw);
    return {};
  }
  if (rawName === "ask_question") {
    try {
      const heads = recordRunApprovals({
        session_id: raw.conversationId,
        tool_use_id: raw.toolCall?.id,
        tool_input: raw.toolCall?.args,
        agy_result: raw.result,
        agy_error: raw.error,
      });
      if (heads.length) logGate({ hook: "review-run-approval", decision: "approved", heads, session: raw.conversationId, tool_use_id: raw.toolCall?.id });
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
  const output = `${String(raw.error ?? "")}\n${String(raw.result ?? "")}`;
  if (raw.error || pushFailed(output)) {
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
    .replaceAll("AskUserQuestion", "ask_question")
    .replace(/\/tedy:([a-z0-9-]+)/g, "/tedy-$1");
}

function handleSessionStart(raw) {
  if (isSubagent(raw)) return {};
  try {
    const cwd = typeof raw?.cwd === "string" && raw.cwd ? raw.cwd : raw?.workspacePaths?.[0] ?? process.cwd();
    const resolved = resolveMap(cwd);
    const agenda = agendaNotice(cwd);
    let lang = "";
    try {
      lang = languageReminder(loadConfig().language.chat);
    } catch {}
    const parts = [configWarning(), approvalNotice(), agenda, resolved && waitingNotice(resolved.map, BLOCK_CAP - agenda.length), lang].filter(Boolean).map(rewriteForAgy);
    if (!parts.length) return {};
    return { injectSteps: [{ systemMessage: { systemMessage: parts.join("\n\n") } }] };
  } catch (error) {
    logGate({ hook: "pending-handoffs", decision: "skip-on-error", session: raw?.conversationId, error: error.message });
    return {};
  }
}

function handleStop(raw) {
  if (isSubagent(raw) || raw?.fullyIdle === false || raw?.continuationActive === true || (raw?.terminationReason && raw.terminationReason !== "NO_TOOL_CALL")) {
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

export async function dispatchAntigravityHook(rawText) {
  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch {
    logGate({ hook: "antigravity-hook", decision: "hook-input-unreadable" });
    return { decision: "deny", reason: "tedy gate: could not read this Antigravity hook payload, so the call is refused." };
  }
  if (!raw || typeof raw !== "object" || !raw.hookEventName) return {};
  const event = String(raw.hookEventName);
  try {
    if (event === "PreToolUse") return await handlePreToolUse(raw);
    if (event === "PostToolUse") return handlePostToolUse(raw);
    if (event === "SessionStart") return handleSessionStart(raw);
    if (event === "Stop") return handleStop(raw);
    return {};
  } catch (error) {
    logGate({ hook: "antigravity-hook", decision: "deny-on-error", event, session: raw.conversationId, error: error.message });
    if (event === "PreToolUse") return { decision: "deny", reason: `tedy gate: internal hook error (${error.message}), so this tool call is refused.` };
    if (event === "Stop") return { decision: "allow" };
    return {};
  }
}

export async function run() {
  let rawText = "";
  try {
    rawText = readFileSync(0, "utf8");
  } catch {
    process.stdout.write(JSON.stringify({ decision: "deny", reason: "tedy gate: could not read hook stdin, so this tool call is refused." }));
    return;
  }
  const response = await dispatchAntigravityHook(rawText);
  process.stdout.write(JSON.stringify(response));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
