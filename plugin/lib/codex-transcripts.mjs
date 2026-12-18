import { closeSync, existsSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { logGate, openRegularFileReadOnly } from "./hook-io.mjs";

const ROLLOUT_ID_RE = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)\.jsonl$/i;
const SHELL_SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/;
const EXIT_CODE_LINE_RE = /^(?:Command|Process) exited with code (\d+)\b/m;
const CONTEXTUAL_USER_RE =
  /^(?:#\s+AGENTS\.md instructions\b|<environment_context\b|<skill\b|<subagent_notification\b|<turn_aborted\b|<codex_internal_context\b|<recommended_plugins\b|<goal_context\b|<user_shell_command\b|<hook_prompt\b|<permissions instructions\b)/i;

export const CODEX_SHELL_TOOL_RE = /^(?:exec|exec_command|shell|shell_command|Bash)$/;
export const CODEX_ASK_TOOL_RE = /^(?:request_user_input|request_user_input_async|AskUserQuestion)$/;

function safeReal(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function expandForHome(rawPath, homeDir) {
  const s = String(rawPath ?? "").trim();
  if (!s) return "";
  if (s === "~") return homeDir;
  if (s.startsWith("~/") || s.startsWith("~\\")) return join(homeDir, s.slice(2));
  if (s === "$HOME") return homeDir;
  if (s.startsWith("$HOME/") || s.startsWith("$HOME\\")) return join(homeDir, s.slice(6));
  if (s.startsWith("${HOME}/") || s.startsWith("${HOME}\\")) return join(homeDir, s.slice(8));
  return s;
}

function shellQuoteArg(value) {
  const text = String(value ?? "");
  if (!text) return "''";
  if (SHELL_SAFE.test(text)) return text;
  return `'${text.replace(/'/g, "'\\''")}'`;
}

export function formatCodexShellCommand(rawInput) {
  if (Array.isArray(rawInput)) return rawInput.map(shellQuoteArg).join(" ");
  if (typeof rawInput === "string") return rawInput;
  if (!rawInput || typeof rawInput !== "object") return "";
  const raw = rawInput.command ?? rawInput.cmd ?? "";
  if (Array.isArray(raw)) return raw.map(shellQuoteArg).join(" ");
  return typeof raw === "string" ? raw : "";
}

export function normalizeCodexToolName(name) {
  const raw = String(name ?? "").trim();
  if (CODEX_SHELL_TOOL_RE.test(raw)) return "Bash";
  if (raw === "apply_patch" || raw === "Edit") return "Edit";
  if (raw === "Write") return "Write";
  if (raw === "spawn_agent" || raw === "Agent") return "Agent";
  return raw;
}

export function isContextualCodexUserText(text) {
  const trimmed = String(text ?? "").trimStart();
  if (!trimmed) return false;
  if (CONTEXTUAL_USER_RE.test(trimmed)) return true;
  if (trimmed.includes("</INSTRUCTIONS>") && /^#\s+AGENTS\.md\b/i.test(trimmed)) return true;
  return false;
}

export function readT3CodexHomes(settingsFile, home = homedir()) {
  if (!settingsFile || !existsSync(settingsFile)) return [];
  const resolvedHome = resolve(home);
  try {
    const parsed = JSON.parse(readFileSync(settingsFile, "utf8"));
    const out = [];
    for (const map of [parsed?.providerInstances, parsed?.providers]) {
      if (!map || typeof map !== "object") continue;
      for (const provider of Object.values(map)) {
        if (provider?.driver !== "codex") continue;
        const hp = provider?.config?.homePath;
        if (typeof hp === "string" && hp.trim()) {
          out.push(resolve(expandForHome(hp.trim(), resolvedHome)));
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function defaultCodexSessionDirs({ home = homedir(), env = process.env } = {}) {
  const resolvedHome = resolve(home);
  const defaultHome = resolve(homedir());
  const useEnvDefaults = resolvedHome === defaultHome;
  const allowEnv = (key) => Boolean(env?.[key]) && (useEnvDefaults || env[key] !== process.env[key]);
  const homes = [];
  if (allowEnv("TEDY_CODEX_DIR")) {
    homes.push(resolve(expandForHome(env.TEDY_CODEX_DIR, resolvedHome)));
  } else {
    if (allowEnv("CODEX_HOME")) {
      homes.push(resolve(expandForHome(env.CODEX_HOME, resolvedHome)));
    }
    homes.push(join(resolvedHome, ".codex"));
    homes.push(join(resolvedHome, ".codex-cliproxy"));
    const settingsFile = allowEnv("TEDY_T3_SETTINGS")
      ? resolve(expandForHome(env.TEDY_T3_SETTINGS, resolvedHome))
      : allowEnv("T3CODE_HOME")
        ? join(resolve(expandForHome(env.T3CODE_HOME, resolvedHome)), "userdata", "settings.json")
        : join(resolvedHome, ".t3", "userdata", "settings.json");
    homes.push(...readT3CodexHomes(settingsFile, resolvedHome));
  }
  const seen = new Set();
  const out = [];
  for (const h of homes) {
    const sessDir = join(h, "sessions");
    if (!existsSync(sessDir)) continue;
    const key = safeReal(sessDir);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(sessDir);
  }
  return out;
}

export function extractCodexSessionIdFromName(filename) {
  const name = basename(String(filename ?? ""));
  const m = ROLLOUT_ID_RE.exec(name);
  if (m && m[1]) return m[1];
  return name.endsWith(".jsonl") ? name.slice(0, -6) : name;
}

export function listCodexTranscriptFiles(sessionDirs, sinceMs = 0, readErrors = []) {
  const out = [];
  const walk = (dir, depth = 0) => {
    if (depth > 4 || !existsSync(dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      readErrors.push(`${dir}: ${err?.code || err?.message || "readdir-error"}`);
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        const st = statSync(full, { throwIfNoEntry: false });
        const mtimeMs = st?.mtimeMs ?? 0;
        if (mtimeMs >= sinceMs) {
          out.push({
            file: full,
            sessionId: extractCodexSessionIdFromName(entry.name),
            mtimeMs,
            size: st?.size ?? 0,
          });
        }
      }
    }
  };
  for (const dir of sessionDirs ?? []) walk(dir, 0);
  return out;
}

export function extractCodexMessageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "encrypted_content") continue;
    if (typeof item.text === "string" && item.text) parts.push(item.text);
  }
  return parts.join("\n");
}

function readNumericExit(obj) {
  if (!obj || typeof obj !== "object") return null;
  for (const candidate of [obj.exitCode, obj.exit_code, obj.metadata?.exitCode, obj.metadata?.exit_code]) {
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
  }
  return null;
}

export function inspectCodexToolOutput(rawOutput) {
  if (rawOutput == null) return { text: "", exitCode: null, interrupted: false, isError: false };
  let parsedObj = null;
  let text = "";
  if (typeof rawOutput === "string") {
    text = rawOutput;
    const trimmed = rawOutput.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedObj = parsed;
          if (parsed.answers && typeof parsed.answers === "object") {
            text = rawOutput;
          } else if (typeof parsed.output === "string") {
            text = parsed.output;
          } else if (typeof parsed.stdout === "string" || typeof parsed.stderr === "string") {
            text = [parsed.stdout ?? "", parsed.stderr ?? ""].filter(Boolean).join("\n");
          }
        } else if (Array.isArray(parsed)) {
          const texts = parsed.map((p) => (p && typeof p.text === "string" ? p.text : "")).filter(Boolean);
          if (texts.length) text = texts.join("\n");
        }
      } catch {
        text = rawOutput;
      }
    }
  } else if (Array.isArray(rawOutput)) {
    text = rawOutput
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && typeof item.text === "string") return item.text;
        return "";
      })
      .filter(Boolean)
      .join("\n");
  } else if (typeof rawOutput === "object") {
    parsedObj = rawOutput;
    if (rawOutput.answers && typeof rawOutput.answers === "object") text = JSON.stringify(rawOutput);
    else if (typeof rawOutput.output === "string") text = rawOutput.output;
    else if (typeof rawOutput.text === "string") text = rawOutput.text;
    else if (typeof rawOutput.stdout === "string" || typeof rawOutput.stderr === "string") {
      text = [rawOutput.stdout ?? "", rawOutput.stderr ?? ""].filter(Boolean).join("\n");
    } else {
      text = JSON.stringify(rawOutput);
    }
  } else {
    text = String(rawOutput);
  }
  let exitCode = readNumericExit(parsedObj);
  if (exitCode === null) {
    const m = EXIT_CODE_LINE_RE.exec(text);
    if (m) exitCode = Number(m[1]);
  }
  const interrupted = Boolean(parsedObj?.interrupted === true || parsedObj?.metadata?.interrupted === true);
  const explicitFail = parsedObj?.success === false || parsedObj?.is_error === true;
  const isError = interrupted || explicitFail || (typeof exitCode === "number" && exitCode !== 0);
  return { text, exitCode, interrupted, isError };
}

export function extractCodexToolOutputText(rawOutput) {
  return inspectCodexToolOutput(rawOutput).text;
}

function normalizeToolNameForEntry(rawName) {
  if (CODEX_SHELL_TOOL_RE.test(rawName)) return "Bash";
  if (rawName === "request_user_input" || rawName === "AskUserQuestion") return "AskUserQuestion";
  if (rawName === "request_user_input_async") return "request_user_input_async";
  return normalizeCodexToolName(rawName);
}

function parseCodexToolArgs(rawName, rawInput) {
  const isShell = CODEX_SHELL_TOOL_RE.test(rawName);
  const normalizeShellObj = (obj) => {
    const out = { ...obj };
    if (isShell) {
      const cmdStr = formatCodexShellCommand(out);
      if (cmdStr) out.command = cmdStr;
    }
    return out;
  };
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    return normalizeShellObj(rawInput);
  }
  if (Array.isArray(rawInput)) {
    return isShell ? { command: formatCodexShellCommand(rawInput) } : { raw: JSON.stringify(rawInput) };
  }
  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return normalizeShellObj(parsed);
        }
      } catch {
        return isShell || rawName === "apply_patch" ? { command: rawInput } : { raw: rawInput };
      }
    }
    if (isShell || rawName === "apply_patch") return { command: rawInput };
    return { raw: rawInput };
  }
  return {};
}

export function normalizeCodexRow(row, callIndex = new Map()) {
  if (!row || typeof row !== "object") return null;
  const p = row.payload && typeof row.payload === "object" ? row.payload : null;
  if (row.type === "session_meta" && p) {
    const src = p.source;
    const isSubagent = Boolean(src && typeof src === "object" && src.subagent);
    const parentFromSource = isSubagent ? String(src.subagent?.thread_spawn?.parent_thread_id ?? "") : "";
    const forkedFromId = String(p.forked_from_id ?? p.parent_thread_id ?? parentFromSource ?? "");
    return {
      kind: "meta",
      sessionId: typeof p.id === "string" && p.id ? p.id : typeof p.session_id === "string" ? p.session_id : "",
      cwd: typeof p.cwd === "string" ? p.cwd : "",
      forkedFromId,
      isSubagent,
    };
  }
  if (row.type === "turn_context" && p) {
    return {
      kind: "context",
      cwd: typeof p.cwd === "string" ? p.cwd : "",
    };
  }
  if (row.type !== "response_item" || !p) return null;
  if (p.type === "message") {
    const role = String(p.role ?? "").toLowerCase();
    if (role !== "user" && role !== "assistant") return null;
    const text = extractCodexMessageText(p.content);
    if (!text.trim()) return null;
    if (role === "user") {
      if (isContextualCodexUserText(text)) return null;
      return {
        kind: "user",
        text,
        entry: { type: "user", host: "codex", message: { role: "user", content: text } },
      };
    }
    return {
      kind: "assistant",
      text,
      entry: { type: "assistant", host: "codex", message: { role: "assistant", content: [{ type: "text", text }] } },
    };
  }
  if (p.type === "custom_tool_call" || p.type === "function_call") {
    const rawName = String(p.name ?? "").trim();
    if (!rawName) return null;
    const callId = String(p.call_id ?? p.id ?? "");
    const rawArgs = p.type === "function_call" ? p.arguments : p.input;
    const input = parseCodexToolArgs(rawName, rawArgs);
    const name = normalizeToolNameForEntry(rawName);
    if (callId) callIndex.set(callId, rawName);
    return {
      kind: "tool_use",
      rawName,
      name,
      callId,
      input,
      entry: {
        type: "assistant",
        host: "codex",
        message: { role: "assistant", content: [{ type: "tool_use", id: callId || undefined, name, input }] },
      },
    };
  }
  if (p.type === "custom_tool_call_output" || p.type === "function_call_output") {
    const callId = String(p.call_id ?? p.id ?? "");
    const info = inspectCodexToolOutput(p.output);
    return {
      kind: "tool_result",
      callId,
      rawName: callIndex.get(callId) ?? "",
      text: info.text,
      isError: info.isError,
      entry: {
        type: "user",
        host: "codex",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: callId || undefined,
              content: info.text,
              ...(info.isError ? { is_error: true } : {}),
            },
          ],
        },
      },
    };
  }
  return null;
}

export function readCodexTranscriptTail(transcriptPath, maxBytes = 4_000_000) {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  let fd;
  try {
    const opened = openRegularFileReadOnly(transcriptPath);
    fd = opened.fd;
    const size = opened.stat.size;
    if (size <= 0) return [];
    const len = Math.min(size, maxBytes);
    const buf = Buffer.allocUnsafe(len);
    const bytesRead = readSync(fd, buf, 0, len, size - len);
    let start = 0;
    if (len < size) {
      while (start < bytesRead && (buf[start] & 0xc0) === 0x80) start += 1;
    }
    let text = buf.subarray(start, bytesRead).toString("utf8");
    if (len < size) {
      const nl = text.indexOf("\n");
      text = nl === -1 ? "" : text.slice(nl + 1);
    }
    const callIndex = new Map();
    const entries = [];
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let row;
      try {
        row = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const norm = normalizeCodexRow(row, callIndex);
      if (norm?.entry) entries.push(norm.entry);
    }
    return entries;
  } catch (error) {
    logGate({ hook: "codex-transcripts", decision: "transcript-read-failed", error: error?.message || String(error) });
    return [];
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch (closeErr) {
        logGate({ hook: "codex-transcripts", decision: "fd-close-failed", error: closeErr?.message || String(closeErr) });
      }
    }
  }
}
