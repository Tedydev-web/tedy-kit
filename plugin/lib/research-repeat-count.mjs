import { pathToFileURL } from "node:url";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { defaultAgyBrainDirs, extractAgyUserPrompt, inferAgyCwdFromEntry, listAgyTranscriptFiles } from "./agy-transcripts.mjs";
import { stub } from "./pending.mjs";
import { resolveMap } from "./project-map.mjs";
import { STATE_DIR } from "./state-dir.mjs";

const RESEARCH = [/nghiên cứu/i, /nghien cuu/i, /tìm hiểu/i, /\bresearch/i, /prior[- ]art/i, /\bcanon\b/i, /best practice/i, /(github\.com|x\.com|reddit\.com)\//i, /học hỏi/i, /tham khảo/i, /cộng đồng/i, /chuyên gia/i, /open ?source/i, /khảo sát/i, /\binvestigate/i];
const QUALITY_BAR = /best practices? approach/i;
const TYPED_ENTRYPOINTS = new Set(["cli", "t3-code", "claude-desktop"]);
const AGENT_TEXT = /^(Act as the |Context handoff|You are the new |This session is being continued|Weekly agenda run)/;
const ATTACHED = /^\[File: /;
const ATTACHED_CHARS = 60000;
const SIDE_CHAT = /You are in a side chat beside the main thread[\s\S]*?\nUser message:\n/;
const WEEK_MS = 7 * 86400000;
const LOG_LINES = 52;

export const isResearchPrompt = (text) => RESEARCH.some((term) => term.test(text.replace(QUALITY_BAR, "")));

const parsed = (line) => {
  if (!line.trim()) return null;
  try { return JSON.parse(line); } catch { return null; }
};
const entries = (jsonl) => jsonl.split("\n").map(parsed).filter(Boolean);

function promptOf(entry) {
  if (entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT" && typeof entry.created_at === "string") {
    const agyText = extractAgyUserPrompt(entry.content);
    return agyText && !AGENT_TEXT.test(agyText.trimStart()) ? { text: agyText, at: entry.created_at } : null;
  }
  if (entry.type !== "user" || entry.isMeta || entry.isSidechain || entry.isCompactSummary || entry.isVisibleInTranscriptOnly || !TYPED_ENTRYPOINTS.has(entry.entrypoint)) return null;
  const content = entry.message?.content;
  const whole = typeof content === "string" ? content : Array.isArray(content) && !content.some((part) => part.type === "tool_result") ? content.filter((part) => part.type === "text").map((part) => part.text).join("\n") : "";
  const side = SIDE_CHAT.exec(whole);
  const text = side ? whole.slice(side.index + side[0].length) : whole;
  return text.trim() && !text.trimStart().startsWith("<") && !AGENT_TEXT.test(text.trimStart()) ? { text: text.trim(), at: entry.timestamp } : null;
}

const readsAgendaEntry = (entry) =>
  (Array.isArray(entry.message?.content) && entry.message.content.some((part) => part.type === "tool_use" && JSON.stringify(part.input ?? {}).includes("prior-art/private/agenda.md"))) ||
  (entry.type === "PLANNER_RESPONSE" && Array.isArray(entry.tool_calls) && JSON.stringify(entry.tool_calls).includes("prior-art/private/agenda.md"));

export const typedPrompts = (jsonl) => entries(jsonl).map(promptOf).filter(Boolean);

export const readsAgenda = (jsonl) => entries(jsonl).some(readsAgendaEntry);

const parts = (entry) => (Array.isArray(entry.message?.content) ? entry.message.content : []);
const resultText = (part) => (typeof part.content === "string" ? part.content : Array.isArray(part.content) ? part.content.filter((item) => item.type === "text").map((item) => item.text).join("\n") : "");

export async function* transcriptLines(file) {
  let rest = "";
  for await (const chunk of createReadStream(file, { encoding: "utf8" })) {
    const pieces = (rest + chunk).split("\n");
    rest = pieces.pop();
    yield* pieces;
  }
  if (rest) yield rest;
}

export async function scanTranscript(file) {
  const facts = { cwd: undefined, prompts: [], readAgenda: false };
  const attachmentReads = new Set();
  const isCompactAgy = file.endsWith("/transcript.jsonl");
  for await (const line of transcriptLines(file)) {
    const entry = parsed(line);
    if (!entry) continue;
    if (facts.cwd === undefined && typeof entry.cwd === "string") facts.cwd = entry.cwd;
    if (!facts.cwd && (entry.type === "USER_INPUT" || entry.type === "PLANNER_RESPONSE")) {
      const agyCwd = inferAgyCwdFromEntry(entry, isCompactAgy);
      if (agyCwd) facts.cwd = agyCwd;
    }
    const prompt = promptOf(entry);
    if (prompt) facts.prompts.push(prompt);
    if (!facts.readAgenda && readsAgendaEntry(entry)) facts.readAgenda = true;
    const last = facts.prompts.at(-1);
    if (!last || !ATTACHED.test(last.text) || entry.isSidechain) continue;
    for (const part of parts(entry)) {
      if (part.type === "tool_use" && JSON.stringify(part.input ?? {}).includes("/attachments/")) attachmentReads.add(part.id);
      if (part.type === "tool_result" && attachmentReads.has(part.tool_use_id) && last.text.length < ATTACHED_CHARS) last.text = `${last.text}\n${resultText(part)}`.slice(0, ATTACHED_CHARS);
    }
  }
  return facts;
}

const promptKey = (prompt) => `${prompt.at}|${prompt.text.slice(0, 200)}`;

export function mergeCopies(scans) {
  const families = new Map();
  for (const scan of scans) {
    if (!scan.prompts.length) continue;
    const first = promptKey(scan.prompts[0]);
    const family = families.get(first) ?? { prompts: new Map(), readAgenda: false };
    for (const prompt of scan.prompts) family.prompts.set(promptKey(prompt), prompt);
    family.readAgenda ||= scan.readAgenda;
    families.set(first, family);
  }
  return [...families.values()].map((family) => ({ prompts: [...family.prompts.values()], readAgenda: family.readAgenda }));
}

export function weekFacts(sessions, answered) {
  let research = 0;
  let misses = 0;
  let reasks = 0;
  for (const session of sessions) {
    const asked = session.prompts.filter((prompt) => isResearchPrompt(prompt.text));
    research += asked.length;
    if (asked.length && !session.readAgenda) misses += 1;
    reasks += asked.filter((prompt) => answered.some((row) => row.keywords.filter((keyword) => prompt.text.toLowerCase().includes(keyword.toLowerCase())).length >= 2)).length;
  }
  return { research, misses, reasks, sessions: sessions.length };
}

export function killCrossed(log, release = null) {
  const counted = release === null ? log : log.filter((entry) => Date.parse(entry.week) >= release + 2 * WEEK_MS);
  const weeks = [...new Map(counted.map((entry, i) => [entry.week ?? i, entry])).values()];
  return weeks.length >= 2 && weeks.slice(-2).every((week) => week.misses >= 3);
}

const agendaRows = (text) => text.split("\n").filter((line) => line.trim().startsWith("|")).slice(2)
  .map((line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()))
  .map((cells) => ({ id: cells[0], answered: cells[4] === "answered", keywords: (cells[8] ?? "").split(",").map((term) => term.trim()).filter(Boolean) }));

export async function check(argv = process.argv.slice(2), deps = {}) {
  const at = argv.indexOf("--repo");
  const repo = at === -1 ? null : argv[at + 1];
  const sinceAt = argv.indexOf("--since");
  const release = sinceAt === -1 ? null : /^\d{4}-\d{2}-\d{2}$/.test(argv[sinceAt + 1] ?? "") ? Date.parse(argv[sinceAt + 1]) : NaN;
  if (!repo || Number.isNaN(release)) {
    console.error("usage: research-repeat-count.mjs --repo <tedy-kit checkout> [--since <release yyyy-mm-dd>]");
    return 2;
  }
  const kit = resolveMap(repo)?.map.name;
  const hasExplicitProjects = Object.prototype.hasOwnProperty.call(deps, "projectsRoot");
  const d = {
    projectsRoot: join(homedir(), ".claude", "projects"),
    agyBrains: hasExplicitProjects ? [] : defaultAgyBrainDirs(),
    logFile: join(STATE_DIR, "research-repeat.jsonl"),
    now: () => Date.now(),
    ...deps,
  };
  const now = d.now();
  const since = now - WEEK_MS;
  const agenda = join(repo, "docs/prior-art/private/agenda.md");
  const scans = [];
  for (const project of existsSync(d.projectsRoot) ? readdirSync(d.projectsRoot) : []) {
    const dir = join(d.projectsRoot, project);
    if (!statSync(dir).isDirectory()) continue;
    for (const name of readdirSync(dir).filter((file) => file.endsWith(".jsonl"))) {
      const file = join(dir, name);
      if (statSync(file).mtimeMs < since) continue;
      const scan = await scanTranscript(file);
      const owner = scan.cwd && resolveMap(scan.cwd)?.map.name;
      if (owner && owner !== kit) continue;
      scans.push({ prompts: scan.prompts.filter((prompt) => Date.parse(prompt.at) >= since && Date.parse(prompt.at) <= now), readAgenda: scan.readAgenda });
    }
  }
  for (const { file, isSubagent } of listAgyTranscriptFiles(d.agyBrains, since)) {
    if (isSubagent) continue;
    const scan = await scanTranscript(file);
    const owner = scan.cwd && resolveMap(scan.cwd)?.map.name;
    if (owner && owner !== kit) continue;
    scans.push({ prompts: scan.prompts.filter((prompt) => Date.parse(prompt.at) >= since && Date.parse(prompt.at) <= now), readAgenda: scan.readAgenda });
  }
  const previous = existsSync(d.logFile) ? readFileSync(d.logFile, "utf8").trim().split("\n").filter(Boolean).map((entry) => JSON.parse(entry)) : [];
  const rows = existsSync(agenda) ? agendaRows(readFileSync(agenda, "utf8")) : [];
  const before = previous.at(-1)?.answered;
  const facts = { week: new Date(now).toISOString().slice(0, 10), v: 2, ...weekFacts(mergeCopies(scans), rows.filter((row) => before ? before.includes(row.id) : row.answered)), answered: rows.filter((row) => row.answered).map((row) => row.id) };
  mkdirSync(dirname(d.logFile), { recursive: true });
  if (previous.length >= LOG_LINES) renameSync(d.logFile, `${d.logFile}.1`);
  appendFileSync(d.logFile, `${JSON.stringify(facts)}\n`);
  console.log(JSON.stringify(facts));
  const log = [...previous, facts];
  if (killCrossed(log, release)) {
    const resolved = resolveMap(repo);
    if (!resolved) throw new Error(`no project map covers ${repo}; run /tedy:setup`);
    console.log(stub(resolved.map, `agenda kill threshold crossed: review per ADR 0032 (misses ${log.slice(-2).map((week) => week.misses).join(" and ")} in the last two weeks)`));
  }
  return 0;
}

export async function run() {
  process.exitCode = await check();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
