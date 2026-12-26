import { pathToFileURL } from "node:url";
import { head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";

const SUBJECT = /pull_?requests?|issues?|reviews?|comments?/;
const READS = new Set(["read", "list", "get", "search", "view", "show", "find", "guide"]);
const UNAMBIGUOUS_WRITES = new Set(["create", "update", "respond", "set", "add", "close", "reopen", "delete", "edit", "submit", "resolve", "dismiss", "lock", "unlock", "assign", "push", "reply", "approve"]);
const AMBIGUOUS_WRITES = new Set(["merge", "review", "comment", "request", "label", "post"]);

export const REASON =
  "tedy gate: this host tool writes a pull request, an issue, a review or a comment outside the kit's gates (a draft PR only, a PR that points at its work item, the user's approval of the quoted text). Use the command the skill names, which the gates check: `gh pr create --draft` for a new PR, `github-write.mjs` for a comment, a reply or a review, `gh pr merge` for a merge the user asked for, and the tracker reference's script for a work item. Reading tools pass.";

const UNREADABLE_DEFERRED =
  "tedy gate: could not read the tool name inside this deferred MCP tool_call, so it was not checked. Allow it only if the user asked for it.";

const DELEGATE_TOOLS = new Set([
  "delegate_task",
  "create_threads",
  "t3_thread_launch",
  "t3_thread_handoff",
  "t3_thread_send",
  "t3_thread_send_attachments",
  "t3_worktree_handoff",
  "t3_project_clone",
  "schedule_task",
  "t3_mcp_server_update",
]);
const ELEVATED_MODES = new Set(["full-access", "auto", "auto-accept-edits"]);
const HOOKED_PROVIDERS = /^(?:claude|anthropic|antigravity|gemini)/i;
const DANGEROUS_TASK_RE = /\b(?:git\s+push\b[^\n;&|]*(?:-f\b|--force(?:-with-lease|-if-includes)?\b)|gh\s+pr\s+(?:merge|ready)\b|release\.mjs|infra-run\.mjs)\b/;

const SUBAGENT_DELEGATE_REASON =
  "tedy gate: read-only reviewer and isolated test-runner subagents may not spawn delegated T3 tasks, launch or message threads, schedule tasks, or update MCP servers.";
const MCP_UPDATE_REASON =
  "tedy gate: this updates T3 Code's MCP server configuration. Allow it only if the user asked for this exact MCP server change in this turn.";
const THREAD_SEND_REASON =
  "tedy gate: this sends instructions into another T3 thread whose provider or runtime permissions are not bound to this session. Allow it only if the user asked to message that thread.";
const CARD_CODE = /\bAP-[0-9a-f]{8}\b/i;
const CARD_REASON =
  "tedy gate: only the user answers this card. An answer sent through this tool reaches the waiting agent exactly like the user's own click, so the kit would count it as the user's approval. Leave the card open and tell the user which thread waits; `list` and `read` pass.";
const ANSWER_REASON =
  "tedy gate: this answers a question that another T3 thread put to the user, and that thread takes the answer as the user's own. Allow it only if the user gave this answer for that question.";
const QUEUE_EDIT_REASON =
  "tedy gate: this rewrites a message that waits in a thread's queue, and the thread takes the new text as the user's own words. Allow it only if the user gave this text.";
const SCHEDULE_REASON =
  "tedy gate: this schedules a background T3 task or opens a webhook trigger. Allow it only if the user asked to create or update this schedule.";
const WORKTREE_HANDOFF_REASON =
  "tedy gate: this ends the live session and hands off into a new git worktree or clones a remote project onto disk. Allow it only if the user explicitly asked for this handoff or clone in this turn.";
const DELEGATE_ASK_REASON =
  "tedy gate: this delegates work to an external provider outside the kit's hooks, with elevated runtime permissions, or with a one-way push/merge/release instruction. Allow it only if the user asked for it.";

function speaksForUser(tool, input, isHelper) {
  if (tool === "t3_queue") return input?.action === "edit" ? { [isHelper ? "deny" : "ask"]: true, reason: QUEUE_EDIT_REASON } : null;
  if (tool !== "t3_pending_request" || input?.action === "list" || input?.action === "read") return null;
  const thread = String(input?.threadId ?? "").trim();
  const ownThread = !thread || thread === process.env.T3CODE_THREAD_ID;
  return isHelper || ownThread || CARD_CODE.test(JSON.stringify(input?.answers ?? null)) ? { deny: true, reason: CARD_REASON } : { ask: true, reason: ANSWER_REASON };
}

export function evaluate(toolName, toolInput, agentType = "") {
  const match = /^(mcp__.+?)__(\w+)$/.exec(String(toolName ?? ""));
  if (!match) return null;
  let inner = match[2];
  let innerInput = toolInput ?? {};
  if (inner === "tool_call") {
    if (typeof toolInput?.name !== "string" || !toolInput.name.trim()) return { ask: true, target: match[0], reason: UNREADABLE_DEFERRED };
    inner = toolInput.name.trim();
    if (typeof toolInput?.arguments === "string") {
      try {
        const parsed = JSON.parse(toolInput.arguments);
        innerInput = parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return { ask: true, target: `${match[1]}__${inner}`, reason: UNREADABLE_DEFERRED };
      }
    } else {
      innerInput = toolInput?.arguments && typeof toolInput.arguments === "object" ? toolInput.arguments : {};
    }
  }
  const targetName = `${match[1]}__${inner}`;
  const isHelper = agentType === "tedy:reviewer" || agentType === "tedy:test-runner";
  const spoken = speaksForUser(inner, innerInput, isHelper);
  if (spoken) return { target: targetName, ...spoken };
  if (DELEGATE_TOOLS.has(inner)) {
    if (isHelper) {
      return { deny: true, target: targetName, reason: SUBAGENT_DELEGATE_REASON };
    }
    if (inner === "t3_mcp_server_update") return { ask: true, target: targetName, reason: MCP_UPDATE_REASON };
    if (inner === "t3_thread_send" || inner === "t3_thread_send_attachments") {
      return { ask: true, target: targetName, reason: THREAD_SEND_REASON };
    }
    if (inner === "schedule_task") {
      return { ask: true, target: targetName, reason: SCHEDULE_REASON };
    }
    if (inner === "t3_worktree_handoff" || inner === "t3_project_clone") {
      return { ask: true, target: targetName, reason: WORKTREE_HANDOFF_REASON };
    }
    const specs = [innerInput, ...(Array.isArray(innerInput?.threads) ? innerInput.threads : [])].filter((item) => item && typeof item === "object");
    for (const spec of specs) {
      const mode = String(spec?.runtimeMode ?? "").trim();
      const driver = String(spec?.target?.driverKind ?? spec?.target?.providerInstanceId ?? "").trim();
      const taskText = String(spec?.task ?? spec?.prompt ?? spec?.message ?? "");
      if (ELEVATED_MODES.has(mode) || (driver && !HOOKED_PROVIDERS.test(driver)) || DANGEROUS_TASK_RE.test(taskText)) {
        return { ask: true, target: targetName, reason: DELEGATE_ASK_REASON };
      }
    }
    return null;
  }
  if (!SUBJECT.test(inner)) return null;
  const words = inner.toLowerCase().replace(/pull_?requests?/g, "").split("_").filter(Boolean);
  if (words.some((word) => UNAMBIGUOUS_WRITES.has(word))) return { deny: true, target: targetName, reason: REASON };
  if (words.some((word) => READS.has(word))) return null;
  return words.some((word) => AMBIGUOUS_WRITES.has(word)) ? { deny: true, target: targetName, reason: REASON } : null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const tool = String(input.tool_name ?? "");
  try {
    const verdict = evaluate(tool, input.tool_input, input.agent_type);
    if (!verdict) return;
    logGate({ hook: "host-write-gate", decision: verdict.ask ? "ask" : "deny", tool, command: head(verdict.target ?? tool), reason: head(verdict.reason) });
    if (verdict.ask) ask(verdict.reason);
    else deny(verdict.reason);
  } catch (error) {
    logGate({ hook: "host-write-gate", decision: "deny-on-error", tool, error: error.message });
    deny(`tedy gate: could not check this host tool call (${error.message}), so it is refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
