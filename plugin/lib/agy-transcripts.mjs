import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { geminiDir, t3ProvidersDir } from "../gates/profile-guard-gate.mjs";
import { splitAgyModelThinking } from "./hook-io.mjs";

export { splitAgyModelThinking };

export function defaultAgyBrainDirs({ gemini = geminiDir(), t3Providers = t3ProvidersDir() } = {}) {
  const dirs = [
    join(gemini, "antigravity", "brain"),
    join(gemini, "antigravity-cli", "brain"),
    join(gemini, "antigravity-ide", "brain"),
  ];
  if (existsSync(t3Providers)) {
    try {
      for (const entry of readdirSync(t3Providers, { withFileTypes: true })) {
        if (entry.isDirectory()) dirs.push(join(t3Providers, entry.name, "antigravity-acp", "brain"));
      }
    } catch {}
  }
  return dirs.filter((dir) => existsSync(dir));
}

export function listAgyTranscriptFiles(brainDirs, sinceMs = 0) {
  const out = [];
  for (const brainDir of brainDirs ?? []) {
    if (!existsSync(brainDir)) continue;
    let convs;
    try {
      convs = readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const subagentIds = new Set();
    for (const entry of convs) {
      if (!entry.isDirectory()) continue;
      const subDir = join(brainDir, entry.name, ".system_generated", "subagents");
      if (!existsSync(subDir)) continue;
      try {
        for (const subFile of readdirSync(subDir)) {
          if (subFile.endsWith(".json")) subagentIds.add(subFile.slice(0, -5));
        }
      } catch {}
    }
    for (const entry of convs) {
      if (!entry.isDirectory()) continue;
      const logsDir = join(brainDir, entry.name, ".system_generated", "logs");
      const compact = join(logsDir, "transcript.jsonl");
      const full = join(logsDir, "transcript_full.jsonl");
      const chosen = existsSync(compact) ? compact : existsSync(full) ? full : null;
      if (!chosen) continue;
      const mtime = statSync(chosen, { throwIfNoEntry: false })?.mtimeMs ?? 0;
      if (mtime >= sinceMs) {
        out.push({
          file: chosen,
          convId: entry.name,
          compact: chosen === compact,
          isSubagent: subagentIds.has(entry.name),
        });
      }
    }
  }
  return out;
}

export function unwrapAgyArg(value, depth = 0) {
  if (depth > 2) return value;
  if (typeof value === "string" && (/^"(?:\\.|[^"\\])*"$/.test(value) || /^[\[{]/.test(value))) {
    try {
      return unwrapAgyArg(JSON.parse(value), depth + 1);
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) return value.map((item) => unwrapAgyArg(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unwrapAgyArg(v, depth + 1)]));
  }
  return value;
}

function cleanAgyPath(raw) {
  if (typeof raw !== "string" || !raw) return "";
  if (/^file:\/\//i.test(raw)) {
    try {
      return fileURLToPath(raw);
    } catch {
      return "";
    }
  }
  return raw.startsWith("/") ? raw : "";
}

const AUTOMATED_PROBE = /^(?:# Reference anchors: topic\b|You check one label of a repository\b|Act as the |Context handoff|You are the new |Weekly agenda run|DUAL_HOST_SMOKE_)/;

export function extractAgyUserPrompt(rawContent) {
  const text = String(rawContent ?? "");
  if (!text || text.includes("<CONTEXT_SUMMARY>")) return null;
  const innerUserReq = /<user_request>\s*([\s\S]*?)\s*<\/user_request>/.exec(text);
  let body = innerUserReq ? innerUserReq[1] : text;
  if (!innerUserReq) {
    const outerReq = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(body);
    if (outerReq) body = outerReq[1];
  }
  body = body
    .replace(/<t3_code_instructions>[\s\S]*?<\/t3_code_instructions>/g, "")
    .replace(/<t3_context[\s\S]*?<\/t3_context>/g, "")
    .replace(/<runtime_info>[\s\S]*?<\/runtime_info>/g, "")
    .replace(/<workspace_folders>[\s\S]*?<\/workspace_folders>/g, "")
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g, "")
    .trim();
  if (!body || body === "Continue where you left off." || body.startsWith("<") || AUTOMATED_PROBE.test(body)) return null;
  return body;
}

const EPHEMERAL_AGY_CWD_RE = /(?:^\/(?:private\/)?(?:tmp|var\/tmp|var\/folders)(?:\/|$)|\/(?:antigravity(?:-acp|-cli|-ide)?)\/brain(?:\/|$)|\/\.t3\/userdata(?:\/|$))/;

export function isEphemeralAgyCwd(dir) {
  return typeof dir === "string" && EPHEMERAL_AGY_CWD_RE.test(dir);
}

export function inferAgyCwdFromEntry(entry, compact = false) {
  if (entry?.type === "USER_INPUT") {
    const match = /Command Working Directory:\s*(\/[^\s\n]+)/.exec(String(entry.content ?? ""));
    if (match) return match[1];
  }
  if (entry?.type === "PLANNER_RESPONSE" && Array.isArray(entry.tool_calls)) {
    let fallback = "";
    for (const call of entry.tool_calls) {
      const rawArgs = call?.args && typeof call.args === "object" ? call.args : {};
      const args = compact ? unwrapAgyArg(rawArgs) : rawArgs;
      for (const key of ["Cwd", "cwd", "SearchDirectory", "DirectoryPath", "SearchPath", "Path", "AbsolutePath", "TargetFile"]) {
        const candidate = cleanAgyPath(args?.[key]);
        if (!candidate) continue;
        const resolved = /\.[a-z0-9]{1,6}$/i.test(basename(candidate)) ? dirname(candidate) : candidate;
        if (!isEphemeralAgyCwd(resolved)) return resolved;
        if (!fallback) fallback = resolved;
      }
      const cmd = typeof args?.CommandLine === "string" ? args.CommandLine : "";
      const gitC = /\bgit\s+-C\s+(['"]?)(\/[^\s'"]+)\1/.exec(cmd) ?? /\bcd\s+(['"]?)(\/[^\s'"&;|]+)\1/.exec(cmd);
      if (gitC) {
        if (!isEphemeralAgyCwd(gitC[2])) return gitC[2];
        if (!fallback) fallback = gitC[2];
      }
    }
    if (fallback) return fallback;
  }
  return "";
}
