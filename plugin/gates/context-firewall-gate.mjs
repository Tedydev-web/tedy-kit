import { statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { callFields, head } from "../lib/gate-log-call.mjs";
import { deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { expandHome, tokenize, walkCommands } from "../lib/shell-segments.mjs";

export const MAX_UNBOUNDED_BYTES = 2 * 1024 * 1024;
const BOUND_FLAGS = /^(?:-[nc]\d*|-\d+|--(?:lines|bytes)(?:=|$))/;
const MEDIA_BINARY_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|pdf|mp4|webm|mov|wav|mp3|zip|tar|gz|sqlite3?|db|wasm)$/i;
const STDOUT_FILE_REDIRECT = /^(?:1?>>?\|?|&>>?)/;

function formatMegabytes(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileSize(path) {
  try {
    const st = statSync(path);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

export function evaluate(input, { maxBytes = MAX_UNBOUNDED_BYTES } = {}) {
  const tool = String(input?.tool_name ?? "");
  const cwd = input?.cwd ?? process.cwd();
  const toolInput = input?.tool_input ?? {};
  if (tool === "Read") {
    if (typeof toolInput.limit === "number" && toolInput.limit > 0) return null;
    const rawPath = toolInput.file_path;
    if (typeof rawPath !== "string" || !rawPath) return null;
    const resolved = resolve(cwd, expandHome(rawPath));
    const size = fileSize(resolved);
    if (size <= maxBytes) return null;
    if (MEDIA_BINARY_EXT.test(rawPath)) {
      return `tedy context-firewall: ${rawPath} (${formatMegabytes(size)}) exceeds the context size ceiling for binary or media assets. Inspect metadata, extract text, or downscale the asset instead of reading raw bytes into context.`;
    }
    return `tedy context-firewall: reading all of ${rawPath} (${formatMegabytes(size)}) without a line bound would flood the session context. Narrow it first with Grep (-n) to locate lines, then call Read with explicit offset and limit.`;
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
      if (size > maxBytes) {
        return `tedy context-firewall: \`${prog} ${arg}\` dumps ${formatMegabytes(size)} with no output bound, which bloats the transcript. Use \`grep -n <pattern> ${arg}\`, \`tail -n 200 ${arg}\`, or \`sed -n '<start>,<end>p' ${arg}\`.`;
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
