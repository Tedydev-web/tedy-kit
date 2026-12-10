import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { CTX_TOOL } from "./ctx-tool-patterns.mjs";
import { addContext, allow, deny, logGate, readHookInput, withHookCapture } from "./hook-io.mjs";

const CODE_EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit"]);
const ALL_EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "Monitor"]);
const CTX_INDEX_TOOL = /^mcp__.*__ctx_(?:index|fetch_and_index)$/;
const HOST_WRITE_TOOL = /^mcp__.+__(?:tool_call|delegate_task|schedule_task|create_threads|t3_thread_(?:launch|handoff|send|send_attachments)|t3_worktree_handoff|t3_project_clone|t3_mcp_server_update|\w*(?:pull_?requests?|issues?|reviews?|comments?)\w*)$/;
const DESTRUCTIVE_MAP_OPS = new Set(["rm", "rmdir", "mv", "unlink", "shred", "trash", "trash-put", "git"]);

export const GATES_IN_DISPATCH = Object.freeze([
  "no-comments-gate",
  "context-firewall-gate",
  "git-gate",
  "infra-gate",
  "profile-guard-gate",
  "tracker-token-gate",
  "infra-secrets-gate",
  "reviewer-gate",
  "tester-gate",
  "review-run-gate",
  "host-write-gate",
]);

const runNoComments = async () => (await import("../gates/no-comments-gate.mjs")).run();
const runContextFirewall = async () => (await import("../gates/context-firewall-gate.mjs")).run();
const runGitGate = async () => (await import("../gates/git-gate.mjs")).run();
const runInfraGate = async () => (await import("../gates/infra-gate.mjs")).run();
const runProfileGuard = async () => (await import("../gates/profile-guard-gate.mjs")).run();
const runTrackerToken = async () => (await import("../gates/tracker-token-gate.mjs")).run();
const runInfraSecrets = async () => (await import("../gates/infra-secrets-gate.mjs")).run();
const runReviewer = async () => (await import("../gates/reviewer-gate.mjs")).run();
const runTester = async () => (await import("../gates/tester-gate.mjs")).run();
const runReviewRun = async () => (await import("../gates/review-run-gate.mjs")).run();
const runHostWrite = async () => (await import("../gates/host-write-gate.mjs")).run();

function gatesForTool(tool) {
  const gates = [];
  if (CODE_EDIT_TOOLS.has(tool)) gates.push(runNoComments);
  if (tool === "Read" || SHELL_TOOLS.has(tool) || CTX_TOOL.test(tool)) gates.push(runContextFirewall);
  if (SHELL_TOOLS.has(tool) || CTX_TOOL.test(tool)) gates.push(runGitGate, runInfraGate);
  if (ALL_EDIT_TOOLS.has(tool) || SHELL_TOOLS.has(tool) || tool === "Read" || tool === "Grep" || CTX_TOOL.test(tool)) gates.push(runProfileGuard);
  if (SHELL_TOOLS.has(tool) || tool === "Read" || tool === "Grep" || CTX_TOOL.test(tool) || CTX_INDEX_TOOL.test(tool)) gates.push(runTrackerToken);
  if (SHELL_TOOLS.has(tool) || tool === "Read" || tool === "Grep" || CTX_TOOL.test(tool) || /^mcp__.*__ctx_index$/.test(tool)) gates.push(runInfraSecrets);
  if (SHELL_TOOLS.has(tool)) gates.push(runReviewer);
  if (SHELL_TOOLS.has(tool) || ALL_EDIT_TOOLS.has(tool)) gates.push(runTester);
  if (SHELL_TOOLS.has(tool) || CTX_TOOL.test(tool)) gates.push(runReviewRun);
  if (HOST_WRITE_TOOL.test(tool)) gates.push(runHostWrite);
  return gates;
}

async function isIntentionalMapShellCommand(input) {
  const [{ bashInputs, commandTokens }, { tokenize, walkCommands }] = await Promise.all([
    import("../gates/git-gate.mjs"),
    import("./shell-segments.mjs"),
  ]);
  const cwd = input?.cwd ?? process.cwd();
  for (const item of bashInputs(input).inputs ?? []) {
    const cmd = item?.tool_input?.command;
    if (typeof cmd !== "string") continue;
    for (const { text, changesDir } of walkCommands(cmd, item.cwd ?? cwd).parts) {
      if (changesDir) continue;
      const tokens = tokenize(text);
      if (tokens.some((token, at) => /(?:^|\/)project-map\.mjs$/.test(token) && tokens[at + 1] === "set")) return true;
      if (tokens.some((token, at) => /(?:^|\/)(?:tedy(?:-cli)?\.mjs|tedy)$/.test(token) && tokens[at + 1] === "map" && tokens[at + 2] === "set")) return true;
      const name = basename(commandTokens(text)[0] ?? "");
      if (DESTRUCTIVE_MAP_OPS.has(name)) return true;
    }
  }
  return false;
}

async function agentShapeRefusal(input, askedReason) {
  const tool = String(input?.tool_name ?? "");
  if (SHELL_TOOLS.has(tool)) {
    const { hiddenPublish } = await import("../gates/git-gate.mjs");
    const command = String(input?.tool_input?.command ?? "");
    const hidden = hiddenPublish(command);
    if (hidden) {
      return `tedy gate: run kit publish scripts as a plain \`node <plugin>/scripts/<script>.mjs …\` command without shell wrappers or environment prefixes (\`${hidden.slice(0, 120)}\`).`;
    }
  }
  if (/^mcp__.+__tool_call$/.test(tool) && askedReason.includes("deferred MCP tool_call")) {
    return "tedy gate: pass a literal `name` string inside `tool_call` so the gate can check it.";
  }
  if (SHELL_TOOLS.has(tool) || CTX_TOOL.test(tool)) {
    const { UNDIFFABLE_TIER_REASON } = await import("../gates/profile-guard-gate.mjs");
    if (askedReason === UNDIFFABLE_TIER_REASON && !(await isIntentionalMapShellCommand(input))) {
      return "tedy gate: do not edit infra.json or a project map through Bash or context-mode, because shell writes cannot be diffed for lowered deploy tiers. Use Edit, MultiEdit or Write on the file (safe edits pass with no prompt), or `node <plugin>/scripts/project-map.mjs get|set`.";
    }
  }
  return null;
}

export async function dispatchPreToolUse(input, options = {}) {
  const tool = String(input?.tool_name ?? "");
  const gates = gatesForTool(tool);
  if (!gates.length) return { kind: "pass" };

  const decisions = await withHookCapture(input, async () => {
    for (const gate of gates) await gate();
  });

  const denied = decisions.find((item) => item.kind === "deny");
  if (denied) return { kind: "deny", reason: denied.reason };

  const asked = decisions.find((item) => item.kind === "ask");
  if (asked) {
    const [{ holdOrAllow }, { callFields, head }] = await Promise.all([import("./action-grant.mjs"), import("./gate-log-call.mjs")]);
    const shapeDeny = await agentShapeRefusal(input, asked.reason);
    if (shapeDeny) {
      logGate({ hook: "gate-dispatch", decision: "deny-shape", tool, cwd: input?.cwd, ...callFields(input), reason: head(shapeDeny) });
      return { kind: "deny", reason: shapeDeny };
    }
    const verdict = holdOrAllow(input, asked.reason, options);
    if (verdict.allow) {
      logGate({
        hook: "gate-dispatch",
        decision: "granted-one-way",
        via: verdict.via,
        ...(verdict.token ? { token: verdict.token } : {}),
        ...(verdict.scope ? { scope: verdict.scope } : {}),
        tool,
        cwd: input?.cwd,
        ...callFields(input),
      });
      const notes = decisions.filter((item) => item.kind === "context").map((item) => item.reason);
      return { kind: "allow", ...(notes.length ? { context: notes.join("\n") } : {}) };
    }
    logGate({ hook: "gate-dispatch", decision: "held-one-way", token: verdict.token, tool, cwd: input?.cwd, ...callFields(input), reason: head(verdict.reason) });
    return { kind: "deny", reason: verdict.reason, token: verdict.token };
  }

  const notes = decisions.filter((item) => item.kind === "context").map((item) => item.reason);
  if (tool === "Bash") {
    const { matchesScriptContract } = await import("./script-contracts.mjs");
    if (matchesScriptContract(String(input?.tool_input?.command ?? ""), input?.cwd ?? process.cwd())) {
      return { kind: "allow", ...(notes.length ? { context: notes.join("\n") } : {}) };
    }
  }
  if (notes.length) return { kind: "context", context: notes.join("\n") };
  return { kind: "pass" };
}

export async function run() {
  const input = readHookInput({ denyOnFailure: true });
  try {
    const verdict = await dispatchPreToolUse(input);
    if (verdict.kind === "deny") {
      deny(verdict.reason);
      return;
    }
    if (verdict.kind === "allow") {
      if (verdict.context) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", additionalContext: verdict.context } }));
      } else {
        allow();
      }
      return;
    }
    if (verdict.kind === "context") addContext(verdict.context);
  } catch (error) {
    logGate({ hook: "gate-dispatch", decision: "deny-on-error", tool: input?.tool_name, error: error.message });
    deny(`tedy gate: internal gate error (${error.message}), so this tool call is refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
