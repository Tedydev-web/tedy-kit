import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

const ROLLOUT_ID_RE = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)\.jsonl$/i;
const SHELL_SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/;
const CONTEXTUAL_USER_RE =
  /^(?:#\s+AGENTS\.md instructions\b|<environment_context\b|<skill\b|<subagent_notification\b|<turn_aborted\b|<codex_internal_context\b|<recommended_plugins\b|<goal_context\b|<user_shell_command\b|<hook_prompt\b|<permissions instructions\b)/i;

const CODEX_SHELL_TOOL_RE = /^(?:exec|exec_command|shell|shell_command|Bash)$/;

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

export function normalizeCodexRow(row) {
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
      return { kind: "user", text };
    }
    return { kind: "assistant", text };
  }
  if (p.type === "custom_tool_call" || p.type === "function_call") {
    const rawName = String(p.name ?? "").trim();
    if (!rawName) return null;
    return { kind: "tool_use", rawName, input: parseCodexToolArgs(rawName, p.type === "function_call" ? p.arguments : p.input) };
  }
  return null;
}
