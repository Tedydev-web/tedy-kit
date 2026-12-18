import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { recordActionGrants } from "./action-grant.mjs";
import { MAX_HOOK_STDIN_BYTES, logGate, readStdinBounded, spillHookOutput } from "./hook-io.mjs";
import { buildCodexPreCompactContext, buildSessionStartContext } from "./session-hooks.mjs";

const SHELL_SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/;

function shellQuoteArg(value) {
  const text = String(value ?? "");
  if (!text) return "''";
  if (SHELL_SAFE.test(text)) return text;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

function formatShellCommand(rawInput) {
  const raw = rawInput?.command ?? rawInput?.cmd ?? "";
  if (Array.isArray(raw)) {
    return raw.map(shellQuoteArg).join(" ");
  }
  return typeof raw === "string" ? raw : "";
}

function rewriteCodexReason(reason) {
  return String(reason ?? "")
    .replaceAll("AskUserQuestion", "request_user_input")
    .replaceAll("ask_question", "request_user_input");
}

export function normalizeCodexToolName(name) {
  const raw = String(name ?? "").trim();
  if (raw === "exec_command" || raw === "shell" || raw === "shell_command" || raw === "Bash") return "Bash";
  if (raw === "apply_patch" || raw === "Edit") return "Edit";
  if (raw === "Write") return "Write";
  if (raw === "spawn_agent" || raw === "Agent") return "Agent";
  return raw;
}

export function parseApplyPatchEntries(patchText, cwd = process.cwd()) {
  const text = String(patchText ?? "");
  const entries = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const addMatch = /^\*\*\* Add File:\s+(.+)$/.exec(line);
    if (addMatch) {
      current = { tool: "Write", file_path: resolve(cwd, addMatch[1].trim()), added: [], deleted: false };
      entries.push(current);
      continue;
    }
    const updMatch = /^\*\*\* Update File:\s+(.+)$/.exec(line);
    if (updMatch) {
      current = { tool: "Edit", file_path: resolve(cwd, updMatch[1].trim()), added: [], deleted: false };
      entries.push(current);
      continue;
    }
    const delMatch = /^\*\*\* Delete File:\s+(.+)$/.exec(line);
    if (delMatch) {
      current = { tool: "Write", file_path: resolve(cwd, delMatch[1].trim()), added: [], deleted: true };
      entries.push(current);
      continue;
    }
    const moveMatch = /^\*\*\* Move to:\s+(.+)$/.exec(line);
    if (moveMatch && current) {
      entries.push({ tool: "Write", file_path: resolve(cwd, moveMatch[1].trim()), added: current.added, deleted: false });
      continue;
    }
    if (current && line.startsWith("+")) {
      current.added.push(line.slice(1));
    }
  }
  return entries;
}

export function normalizeCodexPreToolInputs(payload) {
  const rawName = String(payload?.tool_name ?? "").trim();
  if (!rawName) return [];
  const toolName = normalizeCodexToolName(rawName);
  const rawInputObj = payload?.tool_input && typeof payload.tool_input === "object" && !Array.isArray(payload.tool_input)
    ? payload.tool_input
    : {};
  const baseCwd = typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
  const workdir = typeof rawInputObj.workdir === "string" && rawInputObj.workdir ? resolve(baseCwd, rawInputObj.workdir) : baseCwd;
  const base = {
    session_id: payload?.session_id ?? "codex-default",
    transcript_path: payload?.transcript_path ?? null,
    cwd: workdir,
    hook_event_name: "PreToolUse",
    permission_mode: payload?.permission_mode,
    host: "codex",
  };
  if (toolName === "Bash") {
    return [{ ...base, tool_name: "Bash", tool_input: { command: formatShellCommand(rawInputObj) } }];
  }
  if (rawName === "apply_patch") {
    const patchBody =
      typeof payload?.tool_input === "string"
        ? payload.tool_input
        : String(rawInputObj.command ?? rawInputObj.patch ?? rawInputObj.input ?? "");
    const entries = parseApplyPatchEntries(patchBody, workdir);
    if (!entries.length) {
      return [{ ...base, tool_name: "apply_patch", unparseablePatch: true, tool_input: rawInputObj }];
    }
    return entries.map((entry) =>
      entry.tool === "Write"
        ? { ...base, tool_name: "Write", tool_input: { file_path: entry.file_path, content: entry.added.join("\n") } }
        : { ...base, tool_name: "Edit", tool_input: { file_path: entry.file_path, old_string: "", new_string: entry.added.join("\n") } },
    );
  }
  return [{ ...base, tool_name: toolName, tool_input: rawInputObj }];
}

export function formatCodexPreToolOutput(verdict) {
  if (!verdict || verdict.kind === "pass") return null;
  if (verdict.kind === "deny" || verdict.kind === "ask") {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: rewriteCodexReason(verdict.reason),
      },
    };
  }
  if ((verdict.kind === "allow" || verdict.kind === "context") && verdict.context) {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: verdict.context,
      },
    };
  }
  return null;
}

function normalizeCodexQuestionResponse(payload) {
  let response = payload?.tool_response;
  if (typeof response === "string") {
    try {
      response = JSON.parse(response);
    } catch (error) {
      logGate({ hook: "codex-hook", decision: "post-tool-parse-failed", error: error.message });
      return null;
    }
  }
  if (!response || typeof response !== "object") return null;
  if (response.answers && typeof response.answers === "object") {
    const questions = Array.isArray(payload?.tool_input?.questions) ? payload.tool_input.questions : [];
    const byId = new Map(questions.filter((q) => q?.id && q?.question).map((q) => [String(q.id), String(q.question)]));
    const mapped = {};
    for (const [k, v] of Object.entries(response.answers)) {
      const qKey = byId.get(k) ?? k;
      if (v && typeof v === "object" && !Array.isArray(v) && Array.isArray(v.answers)) {
        mapped[qKey] = v.answers.length === 1 ? String(v.answers[0]) : v.answers.map(String);
      } else {
        mapped[qKey] = v;
      }
    }
    return {
      session_id: payload?.session_id ?? "codex-default",
      tool_use_id: payload?.tool_use_id ?? null,
      tool_input: payload?.tool_input,
      tool_response: { ...response, answers: mapped },
    };
  }
  return null;
}

export async function dispatchCodexHook(eventName, payload = {}, options = {}) {
  const event = String(eventName || payload?.hook_event_name || "").trim();
  const cwd = typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
  const env = options.env ?? process.env;
  if (event === "SessionStart") {
    const notice = buildSessionStartContext(cwd, { host: "codex", env });
    if (!notice) return null;
    const bounded = spillHookOutput(notice, { prefix: "codex-session-start" }).text;
    return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: bounded } };
  }
  if (event === "PreCompact") {
    const notice = buildCodexPreCompactContext(cwd, { env });
    if (!notice) return null;
    const bounded = spillHookOutput(notice, { prefix: "codex-pre-compact" }).text;
    return { systemMessage: bounded };
  }
  if (event === "PostToolUse") {
    const rawName = String(payload?.tool_name ?? "").trim();
    if (rawName === "request_user_input" || rawName === "AskUserQuestion") {
      const normalized = normalizeCodexQuestionResponse(payload);
      if (!normalized) return null;
      const grants = recordActionGrants(normalized, options.state ? { state: options.state } : {});
      if (grants.length) {
        logGate({ hook: "codex-hook", decision: "minted", tokens: grants, session: normalized.session_id, tool_use_id: normalized.tool_use_id });
      }
    }
    return null;
  }
  if (event === "PreToolUse") {
    const rawName = String(payload?.tool_name ?? "").trim();
    if (!rawName) {
      logGate({ hook: "codex-hook", decision: "deny-empty-tool", cwd });
      return formatCodexPreToolOutput({
        kind: "deny",
        reason: "tedy gate: Codex PreToolUse payload is missing tool_name, so this tool call is refused.",
      });
    }
    const normalized = normalizeCodexPreToolInputs(payload);
    if (!normalized.length) {
      return formatCodexPreToolOutput({
        kind: "deny",
        reason: "tedy gate: Codex PreToolUse payload could not be normalized, so this tool call is refused.",
      });
    }
    const dispatch = options.dispatch ?? (async (item) => {
      const { dispatchPreToolUse } = await import("./gate-dispatch.mjs");
      return dispatchPreToolUse(item, options.state ? { state: options.state } : {});
    });
    const contexts = [];
    for (const item of normalized) {
      if (item.unparseablePatch) {
        logGate({ hook: "codex-hook", decision: "deny-unparseable-patch", cwd: item.cwd });
        return formatCodexPreToolOutput({
          kind: "deny",
          reason: "tedy gate: Codex apply_patch payload had no recognizable file headers, so this edit is refused.",
        });
      }
      const verdict = await dispatch(item);
      if (verdict.kind === "deny" || verdict.kind === "ask") {
        return formatCodexPreToolOutput(verdict);
      }
      if (verdict.context) contexts.push(verdict.context);
    }
    if (contexts.length) {
      return formatCodexPreToolOutput({ kind: "context", context: contexts.join("\n") });
    }
    return null;
  }
  return null;
}

export async function runCodexHookCli(args = [], env = process.env) {
  const event = args[0] ?? "";
  let raw = "";
  try {
    raw = readStdinBounded(0, MAX_HOOK_STDIN_BYTES).replace(/^\uFEFF/, "");
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "hook-input-unreadable", event, error: error.message });
    if (event === "PreToolUse") {
      process.stdout.write(
        JSON.stringify(
          formatCodexPreToolOutput({
            kind: "deny",
            reason: `tedy gate: could not read Codex hook stdin (${error.message}), so this tool call is refused.`,
          }),
        ),
      );
    }
    return 0;
  }
  let payload = {};
  if (!raw.trim()) {
    if (event === "PreToolUse") {
      logGate({ hook: "codex-hook", decision: "hook-input-empty", event });
      process.stdout.write(
        JSON.stringify(
          formatCodexPreToolOutput({
            kind: "deny",
            reason: "tedy gate: Codex PreToolUse received empty stdin, so this tool call is refused.",
          }),
        ),
      );
      return 0;
    }
  } else {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Codex hook payload must be a JSON object");
      }
      payload = parsed;
    } catch (error) {
      logGate({ hook: "codex-hook", decision: "hook-input-unreadable", event, error: error.message });
      if (event === "PreToolUse") {
        process.stdout.write(
          JSON.stringify(
            formatCodexPreToolOutput({
              kind: "deny",
              reason: `tedy gate: could not read Codex hook JSON (${error.message}), so this tool call is refused.`,
            }),
          ),
        );
      }
      return 0;
    }
  }
  try {
    const out = await dispatchCodexHook(event || payload.hook_event_name, payload, { env });
    if (out) process.stdout.write(JSON.stringify(out));
    return 0;
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "deny-on-error", event, error: error.message });
    if (event === "PreToolUse") {
      process.stdout.write(
        JSON.stringify(
          formatCodexPreToolOutput({
            kind: "deny",
            reason: `tedy gate: internal Codex hook error (${error.message}), so this tool call is refused.`,
          }),
        ),
      );
    }
    return 0;
  }
}

export async function run() {
  process.exitCode = await runCodexHookCli(process.argv.slice(2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
