import { realpathSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { callFields, head } from "../lib/gate-log-call.mjs";
import { adviseRead, adviseReadBurst } from "../lib/context-pressure.mjs";
import { addContext, deny, logGate, readHookInput } from "../lib/hook-io.mjs";
import { expandHome, tokenize, walkCommands } from "../lib/shell-segments.mjs";

export const MAX_UNBOUNDED_BYTES = 2 * 1024 * 1024;
export const MAX_UNBOUNDED_DATA_BYTES = 512 * 1024;
export const MAX_VISUAL_MEDIA_BYTES = 25 * 1024 * 1024;
const BOUND_FLAGS = /^(?:-[nc]\d*|-\d+|--(?:lines|bytes)(?:=|$))/;
const BOUND_VALUE_FLAGS = new Set(["-n", "-c", "--lines", "--bytes"]);
const INPUT_REDIRECT = /^(?:0?<|<>)(?!<|&|\()(.*)$/;
const NON_VISUAL_BINARY_EXT = /\.(?:sqlite3?|db|wal|shm|wasm|zip|tar|tgz|gz|bz2|xz|7z|rar|jar|exe|dll|so|dylib|bin|pyc|class|o|a)$/i;
const VISUAL_MEDIA_EXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|pdf|mp4|webm|mov|wav|mp3)$/i;
const DATA_INDEX_EXT = /\.(?:md|json|jsonl|log|txt)$/i;
const STDOUT_FILE_REDIRECT = /^(?:1?>>?\|?|&>>?)/;
const VIRTUAL_FS_PREFIX = /^\/(?:dev(?!\/shm\/)|proc(?!\/(?:cpuinfo|loadavg|meminfo|partitions|stat|swaps|uptime|version|sys\/[\w.\/-]+|(?:self|\d+|\$\$|\$\{?\w+\}?)\/(?:cgroup|cmdline|comm|limits|mounts|stat|statm|status))$)|sys)(?:\/|$)/;
const matchesExt = (re, a, b) => re.test(a) || (typeof b === "string" && re.test(b));

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function inspectPath(resolved) {
  let real = resolved;
  try {
    real = realpathSync(resolved);
  } catch (error) {
    if (error?.code && error.code !== "ENOENT" && error.code !== "ENOTDIR") {
      logGate({ hook: "context-firewall-gate", decision: "realpath-warn", path: resolved, error: error.message });
    }
  }
  for (const candidate of [resolved, real]) {
    if (VIRTUAL_FS_PREFIX.test(candidate) && candidate !== "/dev/null") {
      return { kind: "virtual", size: 0, target: candidate };
    }
  }
  try {
    const st = statSync(resolved);
    if (st.isFIFO() || st.isCharacterDevice() || st.isBlockDevice() || st.isSocket()) {
      return resolved === "/dev/null" || real === "/dev/null"
        ? { kind: "file", size: 0, target: real }
        : { kind: "special", size: 0, target: real };
    }
    return st.isFile() ? { kind: "file", size: st.size, target: real } : { kind: "other", size: 0, target: real };
  } catch {
    return { kind: "missing", size: 0, target: real };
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
    const info = inspectPath(resolved);
    if (info.kind === "virtual" || info.kind === "special") {
      return `tedy context-firewall: ${rawPath} resolves to a virtual kernel path or special device/pipe (${info.target}); reading it can block indefinitely or leak process environment into context.`;
    }
    const size = info.size;
    if (size === 0) return null;
    if (matchesExt(NON_VISUAL_BINARY_EXT, rawPath, info.target)) {
      return `tedy context-firewall: ${rawPath} is a non-visual binary or database archive (${formatSize(size)}). Query metadata, schema, or archive entries via CLI instead of reading raw binary bytes into context.`;
    }
    if (matchesExt(VISUAL_MEDIA_EXT, rawPath, info.target)) {
      if (size <= maxMediaBytes) return null;
      return `tedy context-firewall: ${rawPath} (${formatSize(size)}) exceeds the ${formatSize(maxMediaBytes)} visual media ceiling. Downscale or extract specific pages instead of reading raw bytes into context.`;
    }
    if (typeof toolInput.limit === "number" && toolInput.limit > 0) return null;
    const limitBytes = matchesExt(DATA_INDEX_EXT, rawPath, info.target) ? maxDataBytes : maxBytes;
    if (size <= limitBytes) return null;
    return `tedy context-firewall: reading all of ${rawPath} (${formatSize(size)} > ${formatSize(limitBytes)} limit) without a line bound would flood the session context. Narrow it first with \`grep -n\` to locate lines, then call Read with explicit offset and limit.`;
  }
  if (tool !== "Bash" && tool !== "Monitor") return null;
  const command = toolInput.command;
  if (typeof command !== "string" || !command.trim()) return null;
  const { parts } = walkCommands(command, cwd);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part.changesDir || part.comment) continue;
    const tokens = tokenize(part.text);
    const prog = basename(tokens[0] ?? "");
    const inputRedirectPaths = [];
    const operands = [];
    for (let idx = 1; idx < tokens.length; idx += 1) {
      const tok = tokens[idx];
      const inMatch = INPUT_REDIRECT.exec(tok);
      if (inMatch) {
        const dest = inMatch[1] || tokens[(idx += 1)] || "";
        if (dest) inputRedirectPaths.push(dest);
        continue;
      }
      if (/^[0-9]*[<>]|^&>>?/.test(tok)) {
        if (/^(?:[0-9]*>>?\|?|&>>?)$/.test(tok)) idx += 1;
        continue;
      }
      if ((prog === "head" || prog === "tail") && BOUND_VALUE_FLAGS.has(tok)) {
        idx += 1;
        continue;
      }
      if (tok.startsWith("-")) continue;
      operands.push(tok);
    }
    for (const inPath of inputRedirectPaths) {
      const info = inspectPath(resolve(part.dir, expandHome(inPath)));
      if (info.kind === "virtual" || info.kind === "special") {
        return `tedy context-firewall: \`${prog || "command"} < ${inPath}\` targets a virtual path or special device/pipe (${info.target}); refused to prevent hang or environment dump.`;
      }
    }
    if (prog !== "cat" && prog !== "head" && prog !== "tail") continue;
    const inspectedOperands = operands.map((arg) => ({ arg, info: inspectPath(resolve(part.dir, expandHome(arg))) }));
    for (const { arg, info } of inspectedOperands) {
      if (info.kind === "virtual" || info.kind === "special") {
        return `tedy context-firewall: \`${prog} ${arg}\` targets a virtual path or special device/pipe (${info.target}); refused to prevent hang or environment dump.`;
      }
    }
    const pipedIntoNext = parts[index + 1]?.piped === true;
    if (pipedIntoNext) continue;
    const hasStdoutFileRedirect = tokens.some((tok, idx) => {
      if (!STDOUT_FILE_REDIRECT.test(tok) || /^1?>&[12]$/.test(tok)) return false;
      const dest = tok.replace(STDOUT_FILE_REDIRECT, "") || tokens[idx + 1] || "";
      return Boolean(dest) && dest !== "/dev/stdout";
    });
    if (hasStdoutFileRedirect) continue;
    if ((prog === "head" || prog === "tail") && tokens.slice(1).some((token) => BOUND_FLAGS.test(token))) continue;
    for (const { arg, info } of inspectedOperands) {
      const size = info.size;
      const limitBytes = matchesExt(DATA_INDEX_EXT, arg, info.target) ? maxDataBytes : maxBytes;
      if (size > limitBytes) {
        return `tedy context-firewall: \`${prog} ${arg}\` dumps ${formatSize(size)} (limit ${formatSize(limitBytes)}) with no output bound, which bloats the transcript. Use \`grep -n <pattern> ${arg}\`, \`tail -n 200 ${arg}\`, or \`sed -n '<start>,<end>p' ${arg}\`.`;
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
    } else if (input.tool_name === "Read") {
      const notes = [];
      const pressure = adviseRead(input);
      if (pressure) notes.push(pressure);
      const rawPath = input?.tool_input?.file_path;
      if (typeof rawPath === "string" && rawPath) {
        const info = inspectPath(resolve(input?.cwd ?? process.cwd(), expandHome(rawPath)));
        if (info.kind === "file" && !matchesExt(VISUAL_MEDIA_EXT, rawPath, info.target)) {
          const burst = adviseReadBurst(input, info.size);
          if (burst) {
            logGate({ hook: "context-firewall-gate", decision: "read-burst", tool: input.tool_name, cwd: input.cwd, session: input.session_id, fileBytes: info.size });
            notes.push(burst);
          }
        }
      }
      if (notes.length) addContext(notes.join("\n"));
    }
  } catch (error) {
    logGate({ hook: "context-firewall-gate", decision: "deny-on-error", error: error.message });
    deny(`tedy context-firewall: internal error (${error.message}), refused.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
