import { closeSync, existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { githubWriteDryRun, parseFlags } from "../lib/cli-flags.mjs";
import { parseDraft } from "../lib/draft-lint.mjs";
import { openRegularFileReadOnly, readTranscriptTail, resolveTranscriptPath } from "../lib/hook-io.mjs";
import { itemCommand, parseArgs, readBatch, shownSummary } from "../lib/publish-batch.mjs";
import { expandHome, splitSegments, tokenize } from "../lib/shell-segments.mjs";
import { commandTokens, dataOnlyCommand, kitScriptCall } from "../lib/shell-unreadable.mjs";

const SCRIPT = /github-write\.mjs$/;
const PUBLISH_COMMANDS = new Set(["post", "reply", "edit"]);

const normalise = (text) =>
  text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:>\s?)+/, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

export function publishes(command, cwd, read) {
  const found = [];
  let dir = cwd;
  const data = dataOnlyCommand(command);
  for (const segment of splitSegments(command)) {
    const [program, ...progArgs] = commandTokens(segment);
    if (program === "cd") {
      const target = progArgs.filter((arg) => arg !== "--").find((arg) => !/^-[LPe@]+$/.test(arg));
      dir = resolve(dir, expandHome(target ?? "~"));
      continue;
    }
    const tokens = tokenize(segment);
    const at = tokens.findIndex((token) => SCRIPT.test(token));
    const words = kitScriptCall(segment)?.words ?? (!data && at !== -1 ? tokens.slice(at) : null);
    if (words?.[0] === "publish-batch.mjs") {
      const [file] = parseArgs(words.slice(1)).positional;
      if (file && shownSummary(words) !== null) for (const item of readBatch(resolve(dir, file))) found.push(...publishes(itemCommand(item), dir, read));
      continue;
    }
    if (!words || !SCRIPT.test(words[0])) continue;
    const { positional, flags } = parseFlags(words.slice(1));
    const [name] = positional;
    if (!PUBLISH_COMMANDS.has(name) || words.includes("--help") || words.includes("-h") || githubWriteDryRun(name, flags)) continue;
    if (name === "post") {
      const file = resolve(dir, positional[1]);
      found.push({ file, bodies: parseDraft(read(file)).comments.map((comment) => ({ label: `comment ${comment.index}`, text: comment.body })) });
      continue;
    }
    const bodyFile = flags["body-file"];
    if (bodyFile) {
      const file = resolve(dir, bodyFile);
      found.push({ file, bodies: [{ label: `${name} body`, text: read(file) }] });
      continue;
    }
    const body = flags.body;
    if (body !== undefined) found.push({ file: null, bodies: [{ label: `${name} body`, text: body }] });
  }
  return found;
}

const SHOW_TOOL = "mcp__t3-code__send_to_user";
const DEFERRED_SHOW_TOOL = "mcp__t3-code__tool_call";

const shownMessage = (block) => {
  if (block.type === "text") return [block.text];
  if (block.type !== "tool_use") return [];
  if (block.name === SHOW_TOOL && typeof block.input?.message === "string") return [block.input.message];
  if (block.name === DEFERRED_SHOW_TOOL && block.input?.name === "send_to_user" && typeof block.input?.arguments?.message === "string") return [block.input.arguments.message];
  return [];
};

export function shownSince(entries, sinceMs) {
  const recent = entries.filter((entry) => Date.parse(entry.timestamp ?? "") >= sinceMs);
  const results = recent.flatMap((entry) => (entry.type === "user" && Array.isArray(entry.message?.content) ? entry.message.content : [])).filter((block) => block?.type === "tool_result");
  const returned = new Set(results.filter((block) => !block.is_error).map((block) => block.tool_use_id));
  return normalise(
    recent
      .filter((entry) => entry.type === "assistant")
      .flatMap((entry) => entry.message?.content ?? [])
      .flatMap((block) => (block.type === "tool_use" && !returned.has(block.id) ? [] : shownMessage(block)))
      .join("\n"),
  );
}

const excerpt = (text, from) => [...text.slice(from, from + 120)].slice(0, 60).join("");

function divergence(body, shown) {
  let low = 0;
  let high = body.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (shown.includes(body.slice(0, mid))) low = mid;
    else high = mid - 1;
  }
  return { expected: excerpt(body, low), chat: low ? excerpt(shown, shown.indexOf(body.slice(0, low)) + low) : null };
}

function missingBodies(found, entries, mtime) {
  return found.flatMap(({ file, bodies }) => {
    const shown = shownSince(entries, file ? mtime(file) : 0);
    return bodies.flatMap((body) => {
      const text = normalise(body.text);
      return text && !shown.includes(text) ? [{ label: `${body.label}${file ? ` of ${file}` : ""}`, ...divergence(text, shown) }] : [];
    });
  });
}

export const unshown = (found, entries, mtime) => missingBodies(found, entries, mtime).map((body) => body.label);

const differs = ({ label, expected, chat }) =>
  chat === null
    ? `${label} starts ${JSON.stringify(expected)}, and no part of it is in the chat`
    : `${label} goes on ${JSON.stringify(expected)} ${chat ? `where the chat has ${JSON.stringify(chat)}` : "where the chat ends"}`;

export const reasonFor = (missing, details = []) =>
  `tedy gate (publishQuote): refused, nothing was written. The user has not seen the exact text being published under their name since its last change; missing from the chat: ${missing.join(", ")}. Only a text block of the reply, or the message of a send_to_user call that returned without an error, counts as shown; thinking, AskUserQuestion and every other tool's input do not. Show where it goes and the whole body verbatim, with the lint's warning: lines, in the reply or through send_to_user (keeping each call <= 4,000 characters by splitting multi-item batches or >4,000-character bodies on line boundaries across consecutive calls without inserted headers) where the host shows text before a tool call only as a summary, then obtain one-way approval through the kit's [AP-<8hex>] question card before retrying.${details.length ? ` First difference: ${details.map(differs).join("; ")}.` : ""}`;

export function transcriptSince(path, sinceMs) {
  const resolved = resolveTranscriptPath(path);
  let size = 0;
  try {
    const { fd, stat } = openRegularFileReadOnly(resolved);
    size = stat.size;
    closeSync(fd);
  } catch {
    return [];
  }
  for (let bytes = 2_000_000; ; bytes *= 4) {
    const entries = readTranscriptTail(resolved, bytes);
    const oldest = Date.parse(entries.find((entry) => entry.timestamp)?.timestamp ?? "");
    if (bytes >= size || bytes >= 256_000_000 || oldest < sinceMs) return entries;
  }
}

export function mainTranscript({ transcript_path: path, agent_id: agent, agy }) {
  if (agy) {
    const { conversationId, rootConversationId } = agy;
    if (!conversationId || !rootConversationId || typeof path !== "string" || !path) return null;
    if (conversationId === rootConversationId) return resolveTranscriptPath(path);
    const brainDir = dirname(dirname(dirname(dirname(path))));
    const rootLogs = join(brainDir, rootConversationId, ".system_generated", "logs");
    const full = join(rootLogs, "transcript_full.jsonl");
    if (existsSync(full)) return full;
    const compact = join(rootLogs, "transcript.jsonl");
    return existsSync(compact) ? compact : null;
  }
  if (!agent || typeof path !== "string") return path;
  if (!/^agent-.*\.jsonl$/.test(basename(path))) return path;
  const subagents = dirname(path);
  if (basename(subagents) !== "subagents") return null;
  const session = dirname(subagents);
  return join(dirname(session), `${basename(session)}.jsonl`);
}

export function check(input) {
  const command = input.tool_input?.command ?? "";
  if (!/github-write\.mjs|publish-batch\.mjs/.test(command)) return null;
  const read = (file) => readFileSync(file, "utf8");
  const found = publishes(command, input.cwd ?? process.cwd(), read);
  if (!found.length) return null;
  const transcript = mainTranscript(input);
  if (!transcript) return { ask: false, reason: "tedy gate (publishQuote): refused, nothing was written, because this session's transcript could not be read to confirm the user saw the exact draft." };
  const mtime = (file) => statSync(file).mtimeMs;
  const since = Math.min(...found.map(({ file }) => (file ? mtime(file) : 0)));
  let missing = missingBodies(found, transcriptSince(transcript, since), mtime);
  if (missing.length) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80);
    missing = missingBodies(found, transcriptSince(transcript, since), mtime);
  }
  return missing.length ? { ask: false, reason: reasonFor(missing.map((body) => body.label), missing) } : null;
}
