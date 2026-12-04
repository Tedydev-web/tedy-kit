import { pathToFileURL } from "node:url";
import { head } from "../lib/gate-log-call.mjs";
import { ask, deny, logGate, readHookInput } from "../lib/hook-io.mjs";

const SUBJECT = /pull_?requests?|issues?|reviews?|comments?/;
const READS = new Set(["read", "list", "get", "search", "view", "show", "find", "guide"]);
const WRITES = new Set(["create", "merge", "update", "review", "respond", "comment", "set", "add", "close", "reopen", "delete", "edit", "submit", "request", "resolve", "dismiss", "lock", "unlock", "assign", "label", "push", "reply", "approve", "post"]);

export const REASON =
  "tedy gate: this host tool writes a pull request, an issue, a review or a comment outside the kit's gates (a draft PR only, a PR that points at its work item, the user's approval of the quoted text). Use the command the skill names, which the gates check: `gh pr create --draft` for a new PR, `github-write.mjs` for a comment, a reply or a review, `gh pr merge` for a merge the user asked for, and the tracker reference's script for a work item. Reading tools pass.";

const UNREADABLE_DEFERRED =
  "tedy gate: could not read the tool name inside this deferred MCP tool_call, so it was not checked. Allow it only if the user asked for it.";

export function evaluate(toolName, toolInput) {
  const match = /^(mcp__.+?)__(\w+)$/.exec(String(toolName ?? ""));
  if (!match) return null;
  let inner = match[2];
  if (inner === "tool_call") {
    if (typeof toolInput?.name !== "string" || !toolInput.name.trim()) return { ask: true, target: match[0], reason: UNREADABLE_DEFERRED };
    inner = toolInput.name.trim();
  }
  if (!SUBJECT.test(inner)) return null;
  const words = inner.toLowerCase().replace(/pull_?requests?/g, "").split("_").filter(Boolean);
  if (words.some((word) => READS.has(word))) return null;
  return words.some((word) => WRITES.has(word)) ? { deny: true, target: `${match[1]}__${inner}`, reason: REASON } : null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const tool = String(input.tool_name ?? "");
  try {
    const verdict = evaluate(tool, input.tool_input);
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
