import { pathToFileURL } from "node:url";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";

const SUBJECT = /pull_?requests?|issues?|reviews?|comments?/;
const READS = new Set(["read", "list", "get", "search", "view", "show", "find", "guide"]);
const WRITES = new Set(["create", "merge", "update", "review", "respond", "comment", "set", "add", "close", "reopen", "delete", "edit", "submit", "request", "resolve", "dismiss", "lock", "unlock", "assign", "label", "push", "reply", "approve", "post"]);

export const REASON =
  "tedy gate: this host tool writes a pull request, an issue, a review or a comment outside the kit's gates (a draft PR only, a PR that points at its work item, the user's approval of the quoted text). Use the command the skill names, which the gates check: `gh pr create --draft` for a new PR, `github-write.mjs` for a comment, a reply or a review, `gh pr merge` for a merge the user asked for, and the tracker reference's script for a work item. Reading tools pass.";

export function evaluate(toolName) {
  const match = /^mcp__.+?__(\w+)$/.exec(String(toolName ?? ""));
  if (!match || !SUBJECT.test(match[1])) return null;
  const words = match[1].toLowerCase().replace(/pull_?requests?/g, "").split("_").filter(Boolean);
  if (words.some((word) => READS.has(word))) return null;
  return words.some((word) => WRITES.has(word)) ? { deny: true, reason: REASON } : null;
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  const tool = String(input.tool_name ?? "");
  const verdict = evaluate(tool);
  if (!verdict) return;
  logGate({ hook: "host-write-gate", decision: "deny", tool });
  deny(verdict.reason);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
