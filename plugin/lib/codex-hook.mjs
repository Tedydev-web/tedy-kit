import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { recordActionGrants } from "./action-grant.mjs";
import {
  CODEX_ASK_TOOL_RE,
  formatCodexShellCommand,
  inspectCodexToolOutput,
  normalizeCodexToolName,
  readCodexTranscriptTail,
} from "./codex-transcripts.mjs";
import { MAX_HOOK_STDIN_BYTES, fillPluginPath, gateSwitches, logGate, readStdinBounded, spillHookOutput } from "./hook-io.mjs";
import { loadConfig, profileDir } from "./profile-config.mjs";
import { recordRunApprovals, runApprovalsDir } from "./review-run-approval.mjs";
import {
  activeRole,
  buildCodexPreCompactContext,
  buildCompactionCarryover,
  buildSessionStartContext,
  captureGitAnchors,
  decideNudge,
  readCompactAnchor,
  resolveCompactRecovery,
  writeCompactAnchor,
} from "./session-hooks.mjs";
import { stateDir } from "./state-dir.mjs";

export { normalizeCodexToolName };

function rewriteCodexReason(reason) {
  return fillPluginPath(reason)
    .replaceAll("AskUserQuestion", "request_user_input")
    .replaceAll("ask_question", "request_user_input")
    .replace(/\/tedy:([a-z][a-z0-9-]*)\b/g, "$$tedy-$1");
}

function resolveChatLang(env) {
  try {
    return loadConfig(profileDir(env)).language.chat;
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "lang-config-fallback", error: error.message });
    return undefined;
  }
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
    return [{ ...base, tool_name: "Bash", tool_input: { command: formatCodexShellCommand(rawInputObj) } }];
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
        additionalContext: rewriteCodexReason(verdict.context),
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

function handleSessionStart(payload, { cwd, env, resolvedState }) {
  const source = String(payload?.source ?? "").trim().toLowerCase();
  if (source === "compact") {
    const lines = [];
    let role = null;
    let reusedFreshAnchor = false;
    try {
      const recovered = resolveCompactRecovery(payload, { readTail: readCodexTranscriptTail, state: resolvedState });
      const { saved, carry } = recovered;
      role = recovered.role;
      reusedFreshAnchor = recovered.reusedFreshAnchor;
      const codexRole = role && role.startsWith("tedy:") ? `$tedy-${role.slice(5)}` : null;
      const gitLine = saved?.branch
        ? `Active git state before compaction: branch=${saved.branch}${saved.head ? ` head=${saved.head}` : ""}${typeof saved.dirtyCount === "number" ? ` dirty=${saved.dirtyCount}` : ""}`
        : "";
      lines.push(
        codexRole
          ? `Active role before compaction: ${codexRole}. Its iron laws sit at the top of that skill; invoke ${codexRole} again before the next request of the same kind.`
          : "",
        gitLine,
        carry ? rewriteCodexReason(carry) : "",
      );
    } catch (error) {
      logGate({ hook: "codex-hook", decision: "compact-recovery-error", error: error.message, session: payload?.session_id });
    }
    const baseNotice = rewriteCodexReason(buildCodexPreCompactContext(cwd, { env }));
    if (baseNotice) lines.push(baseNotice);
    const text = lines.filter(Boolean).join("\n");
    logGate({
      hook: "codex-hook",
      decision: text ? "compact-recovered" : "compact-empty",
      role: role ?? null,
      fastPath: reusedFreshAnchor,
      session: payload?.session_id,
    });
    if (!text) return null;
    const bounded = spillHookOutput(text, { prefix: "codex-compact-recovery", stateDir: resolvedState }).text;
    return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: bounded } };
  }
  const notice = rewriteCodexReason(buildSessionStartContext(cwd, { host: "codex", env }));
  if (!notice) return null;
  const bounded = spillHookOutput(notice, { prefix: "codex-session-start", stateDir: resolvedState }).text;
  return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: bounded } };
}

function handlePreCompact(payload, { cwd, env, resolvedState }) {
  const stateOpts = { state: resolvedState };
  let tail = [];
  let role = null;
  try {
    tail = readCodexTranscriptTail(payload?.transcript_path, 4_000_000);
    role = activeRole(tail);
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "pre-compact-transcript-error", error: error.message, session: payload?.session_id });
  }
  try {
    const prevSaved = readCompactAnchor(payload?.session_id, stateOpts);
    const effectiveRole = role ?? prevSaved?.role ?? null;
    const gitState = captureGitAnchors(cwd);
    const carryover = buildCompactionCarryover(tail) || prevSaved?.carryover || "";
    if (payload?.session_id && (effectiveRole || gitState || carryover)) {
      writeCompactAnchor(payload.session_id, { role: effectiveRole, ...(gitState ?? {}), carryover }, stateOpts);
    }
    logGate({
      hook: "codex-hook",
      decision: "pre-compact-anchor",
      trigger: payload?.trigger,
      role: effectiveRole,
      session: payload?.session_id,
    });
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "pre-compact-anchor-error", error: error.message, session: payload?.session_id });
  }
  const notice = rewriteCodexReason(buildCodexPreCompactContext(cwd, { env }));
  if (!notice) return null;
  const bounded = spillHookOutput(notice, { prefix: "codex-pre-compact", stateDir: resolvedState }).text;
  return { systemMessage: bounded };
}

async function handlePostToolUse(payload, { cwd, env, resolvedState }) {
  const stateOpts = { state: resolvedState };
  const rawName = String(payload?.tool_name ?? "").trim();
  if (CODEX_ASK_TOOL_RE.test(rawName)) {
    const normalized = normalizeCodexQuestionResponse(payload);
    if (!normalized) return null;
    try {
      const heads = recordRunApprovals(normalized, { dir: runApprovalsDir(resolvedState), lang: resolveChatLang(env) });
      if (heads.length) {
        logGate({ hook: "codex-hook", decision: "run-approved", heads, session: normalized.session_id, tool_use_id: normalized.tool_use_id });
      }
    } catch (error) {
      logGate({ hook: "codex-hook", decision: "run-approval-error", error: error.message, session: normalized.session_id });
    }
    const grants = recordActionGrants(normalized, stateOpts);
    if (grants.length) {
      logGate({ hook: "codex-hook", decision: "minted", tokens: grants, session: normalized.session_id, tool_use_id: normalized.tool_use_id });
    }
    return null;
  }
  if (normalizeCodexToolName(rawName) !== "Bash") return null;
  const rawInputObj = payload?.tool_input && typeof payload.tool_input === "object" && !Array.isArray(payload.tool_input)
    ? payload.tool_input
    : {};
  const command = formatCodexShellCommand(rawInputObj);
  if (!command || !/\b(?:publish-batch\.mjs|git|gh)\b/.test(command)) return null;
  const workdir = typeof rawInputObj.workdir === "string" && rawInputObj.workdir ? resolve(cwd, rawInputObj.workdir) : cwd;
  const outInfo = inspectCodexToolOutput(payload?.tool_response);
  const rawRespObj = payload?.tool_response && typeof payload.tool_response === "object" && !Array.isArray(payload.tool_response)
    ? payload.tool_response
    : {};
  const normalizedResp = {
    ...rawRespObj,
    ...(outInfo.exitCode !== null ? { exit_code: outInfo.exitCode } : {}),
    ...(outInfo.interrupted ? { interrupted: true } : {}),
  };
  const postInput = {
    session_id: payload?.session_id ?? "codex-default",
    cwd: workdir,
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_response: normalizedResp,
    ...(payload?.error !== undefined ? { error: payload.error } : {}),
    ...(payload?.is_interrupt === true ? { is_interrupt: true } : {}),
  };
  try {
    const { pushFailed, pushFindings, pushTargets, reportText, revokeOnBatchFailure } = await import("./push-report.mjs");
    const revoked = revokeOnBatchFailure(postInput, command, outInfo.text, stateOpts);
    if (revoked > 0) {
      logGate({ hook: "codex-hook", decision: "post-tool-revoked", revoked, session: postInput.session_id });
    }
    const targets = pushTargets(command, workdir);
    if (!targets.length) return null;
    if (outInfo.isError || pushFailed(outInfo.text)) {
      logGate({ hook: "codex-hook", decision: "skipped-failed-push", cwd: workdir, session: postInput.session_id });
      return null;
    }
    const checkComments = gateSwitches(profileDir(env)).noComments !== false;
    const reports = targets
      .filter((dir) => Boolean(captureGitAnchors(dir)))
      .map((dir) => reportText(dir, pushFindings(dir, { comments: checkComments })))
      .filter(Boolean);
    logGate({ hook: "codex-hook", decision: reports.length ? "push-reported" : "push-clean", cwd: workdir, session: postInput.session_id });
    if (reports.length) {
      return {
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: spillHookOutput(reports.join("\n\n"), { prefix: "codex-push-report", stateDir: resolvedState }).text,
        },
      };
    }
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "post-tool-error", cwd: workdir, error: error.message, session: postInput.session_id });
    return {
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: spillHookOutput(
          `tedy report could not check this push (${error.message}). Tell the user, and check \`git status\` and the pushed diff by hand.`,
          { prefix: "codex-push-report", stateDir: resolvedState },
        ).text,
      },
    };
  }
  return null;
}

function handleStop(payload, { resolvedState }) {
  if (payload?.stop_hook_active === true) return null;
  try {
    const tail = readCodexTranscriptTail(payload?.transcript_path);
    const decision = decideNudge(tail, false, payload?.last_assistant_message ?? undefined);
    logGate({
      hook: "codex-hook",
      decision: decision.nudge ? "stop-nudge" : "stop-pass",
      why: decision.why,
      tail: decision.tail,
      session: payload?.session_id,
    });
    if (decision.nudge) {
      const bounded = spillHookOutput(rewriteCodexReason(decision.text), { prefix: "codex-stop-nudge", stateDir: resolvedState }).text;
      return { decision: "block", reason: bounded };
    }
  } catch (error) {
    logGate({ hook: "codex-hook", decision: "stop-pass-on-error", error: error.message, session: payload?.session_id });
  }
  return null;
}

async function handlePreToolUse(payload, { cwd, options }) {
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

export async function dispatchCodexHook(eventName, payload = {}, options = {}) {
  const event = String(eventName || payload?.hook_event_name || "").trim();
  const cwd = typeof payload?.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
  const env = options.env ?? process.env;
  const resolvedState = options.state ?? stateDir(env);
  const ctx = { cwd, env, resolvedState, options };
  if (event === "SessionStart") return handleSessionStart(payload, ctx);
  if (event === "PreCompact") return handlePreCompact(payload, ctx);
  if (event === "PostToolUse") return handlePostToolUse(payload, ctx);
  if (event === "Stop") return handleStop(payload, ctx);
  if (event === "PreToolUse") return handlePreToolUse(payload, ctx);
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
