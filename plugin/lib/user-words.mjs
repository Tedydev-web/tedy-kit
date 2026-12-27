import { isUserPrompt, readTranscriptTail } from "./hook-io.mjs";

const MACHINE_MESSAGE = /^(?:<(?:task-notification|local-command-\w+|cross-session-message|teammate-message)\b|Another Claude session sent a message|\[SYSTEM NOTIFICATION|\[T3 Code: |Delegated task |Update on pull request #\d+ \(|Note: (?:the T3 server restarted|the agent runtime process exited|Stop on this thread also stopped|T3 Code stopped)|This thread was (?:just )?moved here|Pull request #\d+ \(\S+\) was (?:merged into \S+(?: by \S+)?(?: as [0-9a-f]+)?|closed without merging), so T3 Code stopped watching it\.|T3 Code stopped watching pull request #\d+ \()/;
const CARRIED_CONTEXT = /^(?:Context handoff \(|You are in a side chat beside the main thread|The preceding assistant response in this thread came from a separate scheduled run)/;
const JOINED_AGENT_MESSAGE = "\n\n[T3 Code: ";
const USER_MESSAGE_MARK = "\nUser message:\n";
const READS = [12_000_000, 96_000_000];
const OTHER_VOICES = [
  /<t3_code_instructions\b[^>]*>[\s\S]*?(?:<\/t3_code_instructions>|$)/gi,
  /<t3_context\b[^>]*>[\s\S]*?(?:<\/t3_context>|$)/gi,
  /<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gi,
  /<assistant_citations>[\s\S]*?(?:<\/assistant_citations>|$)/gi,
  /<pasted_content\b([^>]*)>[\s\S]*?(?:<\/pasted_content\1>|$)/gi,
  /```[\s\S]*?(?:```|$)/g,
  /\[[A-Z][A-Za-z ]*: [^\n]*?; ref=[^\]\s]*\]/g,
];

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

export function withoutOtherVoices(text) {
  return OTHER_VOICES.reduce((words, voice) => words.replace(voice, " "), text)
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .trim();
}

export function questionsOf(input) {
  let questions = input?.questions;
  if (typeof questions === "string") {
    try {
      questions = JSON.parse(questions);
    } catch {
      return [];
    }
  }
  return Array.isArray(questions) ? questions : [];
}

export const optionLabels = (question) => (Array.isArray(question?.options) ? question.options : []).map((option) => String(typeof option === "string" ? option : option?.label ?? ""));

function askedIn(entry) {
  const parts = entry?.type === "assistant" && Array.isArray(entry.message?.content) ? entry.message.content : [];
  return parts.flatMap((part) => (part?.type === "tool_use" && part.name === "AskUserQuestion" ? questionsOf(part.input) : []));
}

const withoutLineEndSpaces = (text) => `${text}\n`.split("\n").map((line) => line.trimEnd()).join("\n");

export function withoutAskedQuestions(message, questions) {
  const answer = `\n${withoutLineEndSpaces(message)}`;
  const asked = questions
    .map((question) => ({ text: withoutLineEndSpaces(withoutOtherVoices(String(question?.question ?? ""))), labels: optionLabels(question) }))
    .filter(({ text }) => text.trim());
  if (!asked.some(({ text }) => answer.includes(`\n${text}`))) return message;
  const labels = new Set(asked.flatMap((question) => question.labels));
  return asked
    .sort((a, b) => b.text.length - a.text.length)
    .reduce((words, { text }) => words.replaceAll(text, "\n"), answer)
    .split("\n")
    .filter((line) => !labels.has(line.trim()) && !line.split(",").every((part) => labels.has(part.trim())))
    .join("\n")
    .trim();
}

function messageRow(entry) {
  const typed = entry?.type === "attachment" && entry.attachment?.type === "queued_command" && entry.attachment.commandMode === "prompt" ? entry.attachment : null;
  return typed ? { type: "user", timestamp: entry.timestamp, isMeta: typed.isMeta, origin: typed.origin, message: { content: typed.prompt } } : entry;
}

function writtenByHost(entry) {
  const origin = entry.origin && typeof entry.origin === "object" ? entry.origin.kind : entry.origin;
  return entry.isCompactSummary === true || entry.promptSource === "system" || (Boolean(origin) && origin !== "human");
}

function rawText(entry) {
  const content = entry.message?.content;
  const text = typeof content === "string" ? content : content.filter((part) => part?.type === "text").map((part) => part.text).join("\n");
  return entry.version === undefined && /<(?:USER_REQUEST|user_request|CONTEXT_SUMMARY)>/.test(text) ? extractAgyUserPrompt(text) : text;
}

function ownWords(entry, text) {
  if ((entry.version !== undefined && entry.promptSource === undefined) || text.includes(JOINED_AGENT_MESSAGE)) return "";
  let words = text;
  if (CARRIED_CONTEXT.test(text)) {
    const at = text.lastIndexOf(USER_MESSAGE_MARK);
    if (at === -1) return "";
    words = text.slice(at + USER_MESSAGE_MARK.length).trimStart();
    if (MACHINE_MESSAGE.test(words)) return "";
  }
  return withoutOtherVoices(words);
}

export function userWords(row) {
  const entry = messageRow(row);
  if (!isUserPrompt(entry) || writtenByHost(entry)) return null;
  const text = rawText(entry)?.trimStart();
  if (text === undefined) return null;
  if (MACHINE_MESSAGE.test(text)) return text.includes(USER_MESSAGE_MARK) ? "" : null;
  return ownWords(entry, text);
}

export function lastUserWords(path) {
  let seen = 0;
  for (const bytes of READS) {
    const entries = readTranscriptTail(path, bytes);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const message = userWords(entries[index]);
      if (message !== null) return { entry: entries[index], message, text: withoutAskedQuestions(message, entries.slice(0, index).flatMap(askedIn)) };
    }
    if (entries.length === seen) return null;
    seen = entries.length;
  }
  return null;
}
