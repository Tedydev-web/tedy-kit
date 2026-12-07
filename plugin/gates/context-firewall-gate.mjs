import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { callFields, head } from "../lib/gate-log-call.mjs";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { expandHome, tokenize, walkCommands } from "../lib/shell-segments.mjs";

export const MAX_UNBOUNDED_BYTES = 2 * 1024 * 1024;
export const MAX_UNBOUNDED_DATA_BYTES = 512 * 1024;
export const MAX_VISUAL_MEDIA_BYTES = 25 * 1024 * 1024;
const BOUND_FLAGS = /^(?:-[nc]\d*|-\d+|--(?:lines|bytes)(?:=|$))/;
const NON_VISUAL_BINARY_EXT = /\.(?:sqlite3?|db|wal|shm|wasm|zip|tar|tgz|gz|bz2|xz|7z|rar|jar|exe|dll|so|dylib|bin|pyc|class|o|a)$/i;
const VISUAL_MEDIA_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|pdf|mp4|webm|mov|wav|mp3)$/i;
const DATA_INDEX_EXT = /\.(?:md|json|jsonl|log|txt)$/i;
const STDOUT_FILE_REDIRECT = /^(?:1?>>?\|?|&>>?)/;

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function fileSize(path) {
  try {
    const st = statSync(path);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

export function evaluate(input, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_UNBOUNDED_BYTES;
  const maxDataBytes = options.maxDataBytes ?? (options.maxBytes !== undefined ? options.maxBytes : MAX_UNBOUNDED_DATA_BYTES);
  const maxMediaBytes = options.maxMediaBytes ?? (options.maxBytes !== undefined ? options.maxBytes : MAX_VISUAL_MEDIA_BYTES);
  const tool = String(input?.tool_name ?? "");
  const cwd = input?.cwd ?? process.cwd();
  const toolInput = input?.tool_input ?? {};
  if (tool === "Read") {
    const rawPath = toolInput.file_path;
    if (typeof rawPath !== "string" || !rawPath) return null;
    const resolved = resolve(cwd, expandHome(rawPath));
    const size = fileSize(resolved);
    if (size === 0) return null;
    if (NON_VISUAL_BINARY_EXT.test(rawPath)) {
      return `tedy context-firewall: ${rawPath} is a non-visual binary or database archive (${formatSize(size)}). Query metadata, schema, or archive entries via CLI instead of reading raw binary bytes into context.`;
    }
    if (VISUAL_MEDIA_EXT.test(rawPath)) {
      if (size <= maxMediaBytes) return null;
      return `tedy context-firewall: ${rawPath} (${formatSize(size)}) exceeds the ${formatSize(maxMediaBytes)} visual media ceiling. Downscale or extract specific pages instead of reading raw bytes into context.`;
    }
    if (typeof toolInput.limit === "number" && toolInput.limit > 0) return null;
    const limitBytes = DATA_INDEX_EXT.test(rawPath) ? maxDataBytes : maxBytes;
    if (size <= limitBytes) return null;
    return `tedy context-firewall: reading all of ${rawPath} (${formatSize(size)}) without a line bound would flood the session context. Narrow it first with Grep (-n) to locate lines, then call Read with explicit offset and limit.`;
  }
  if (tool !== "Bash" && tool !== "Monitor") return null;
  const command = toolInput.command;
  if (typeof command !== "string" || !command.trim()) return null;
  const { parts } = walkCommands(command, cwd);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.changesDir || part.comment) continue;
    const pipedIntoNext = parts[index + 1]?.piped === true;
    if (pipedIntoNext) continue;
    const tokens = tokenize(part.text);
    const hasStdoutFileRedirect = tokens.some((tok, idx) => {
      if (!STDOUT_FILE_REDIRECT.test(tok) || /^1?>&[12]$/.test(tok)) return false;
      const dest = tok.replace(STDOUT_FILE_REDIRECT, "") || tokens[idx + 1] || "";
      return Boolean(dest) && dest !== "/dev/stdout";
    });
    if (hasStdoutFileRedirect) continue;
    const prog = basename(tokens[0] ?? "");
    if (prog !== "cat" && prog !== "head" && prog !== "tail") continue;
    if ((prog === "head" || prog === "tail") && tokens.slice(1).some((token) => BOUND_FLAGS.test(token))) continue;
    for (const arg of tokens.slice(1)) {
      if (arg.startsWith("-") || /^[0-9]*[<>]/.test(arg)) continue;
      const target = resolve(part.dir, expandHome(arg));
      const size = fileSize(target);
      const limitBytes = DATA_INDEX_EXT.test(arg) ? maxDataBytes : maxBytes;
      if (size > limitBytes) {
        return `tedy context-firewall: \`${prog} ${arg}\` dumps ${formatSize(size)} with no output bound, which bloats the transcript. Use \`grep -n <pattern> ${arg}\`, \`tail -n 200 ${arg}\`, or \`sed -n '<start>,<end>p' ${arg}\`.`;
      }
    }
  }
  return null;
}

export function run() {
  const input = readHookInput({ denyOnFailure: true });
  try {
    const reason = evaluate(input);
    if (reason) {
      logGate({ hook: "context-firewall-gate", decision: "deny", tool: input.tool_name, cwd: input.cwd, ...callFields(input), reason: head(reason) });
      deny(reason);
    }
  } catch (error) {
    logGate({ hook: "context-firewall-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy context-firewall: internal error (${error.message}), refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
