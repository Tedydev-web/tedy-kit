import { pathToFileURL } from "node:url";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";

export async function run() {
  const input = readHookInput({ askOnFailure: true });
  if (input?.tool_name !== "AskUserQuestion") return;
  try {
    const { unusableApproval } = await import("../lib/approval-question.mjs");
    const reason = unusableApproval(input);
    if (!reason) return;
    logGate({ hook: "approval-question-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, reason });
    deny(reason);
  } catch (error) {
    logGate({ hook: "approval-question-gate", decision: "allow-on-error", tool: input.tool_name, error: error.message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
