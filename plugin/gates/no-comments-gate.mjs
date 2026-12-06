import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isScannedFile, newComments } from "../lib/comment-scan.mjs";
import { deny, gateSwitches, logGate, readHookInput } from "../lib/hook-io.mjs";

export function checkEdit(toolName, toolInput) {
  const path = toolInput?.file_path ?? "";
  if (!isScannedFile(path)) return { allow: true };
  const pairs =
    toolName === "Write"
      ? [[existsSync(path) ? readFileSync(path, "utf8") : "", toolInput.content ?? ""]]
      : toolName === "MultiEdit"
        ? (toolInput.edits ?? []).map((item) => [item.old_string ?? "", item.new_string ?? ""])
        : [[toolInput.old_string ?? "", toolInput.new_string ?? ""]];
  const added = pairs.flatMap(([before, after]) => newComments(before, after, path));
  if (!added.length) return { allow: true };
  const shown = added.slice(0, 5).map((comment) => `- ${comment.text.split("\n")[0].slice(0, 100)}`).join("\n");
  return {
    allow: false,
    reason: `tedy gate: this edit adds comments to ${path}:\n${shown}\nWrite the change without them and put the explanation in the commit message or PR description. Writing the file through Bash does not help: the report after each push flags the same rule to the user.`,
  };
}

export function run() {
  const input = readHookInput({ askOnFailure: true });
  try {
    const mode = gateSwitches().noComments;
    const result = mode ? checkEdit(input.tool_name, input.tool_input) : { allow: true };
    if (!result.allow && mode === "observe") logGate({ hook: "no-comments-edit", decision: "observe", file: input.tool_input?.file_path, reason: result.reason });
    else if (!result.allow) {
      logGate({ hook: "no-comments-edit", decision: "deny", file: input.tool_input?.file_path, reason: result.reason });
      deny(result.reason);
    }
  } catch (error) {
    logGate({ hook: "no-comments-edit", decision: "allow-on-error", error: error.message });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
