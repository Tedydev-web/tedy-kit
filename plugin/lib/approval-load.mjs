import { closeSync, existsSync, lstatSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { approvalCodes, extractGhPrIntent } from "./action-grant.mjs";
import { defaultAgyBrainDirs, extractAgyUserPrompt, listAgyTranscriptFiles, unwrapAgyArg } from "./agy-transcripts.mjs";
import { stateDir } from "./state-dir.mjs";
import { gateSwitches, openRegularFileReadOnly } from "./hook-io.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";
import { optionLabels, questionsOf, userWords, withoutAskedQuestions } from "./user-words.mjs";

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const WITH_CODE = /\[AP-[0-9a-f]{8}\]/;
const ABOUT_A_MERGE = /merge|gộp|\bready\b/i;
const ADVISED = /\((?:recommended|khuy[eêế]n|đề xuất)[^)]*\)/iu;
const USER_STEP = /^(?:anh|chị|bạn|you|chờ|đợi|wait)(?![\p{L}\p{N}])/iu;
const ADVICE_LINE = "Recommend an option in which the agent does the work";

function tallyAdvice(advice, question, answer, hasLine) {
  const labels = optionLabels(question);
  const advised = labels.find((label) => ADVISED.test(label));
  if (!advised || question.multiSelect || typeof answer !== "string" || WITH_CODE.test([question.question, ...labels].join(" "))) return;
  const group = USER_STEP.test(advised.replace(ADVISED, "").trim()) ? advice.userStep : advice.other;
  group.given += 1;
  if (answer === advised) group.followed += 1;
  if (hasLine) group.withLine += 1;
}

function meantAsApproval(question, answer) {
  const labels = optionLabels(question);
  const holders = labels.filter((label) => approvalCodes(label).length);
  const approving = holders.length ? holders : approvalCodes(question?.question).length ? labels.slice(0, 1) : [];
  return labels.length > 1 && approving.includes(answer);
}

function outcomes(sessions, log) {
  const recorded = new Set(log.filter((entry) => entry.hook === "action-grant" && ["approved", "minted"].includes(entry.decision)).map((entry) => entry.tool_use_id));
  const answers = { approved: 0, counted: 0 };
  const advice = { userStep: { given: 0, followed: 0, withLine: 0 }, other: { given: 0, followed: 0, withLine: 0 } };
  const namedRequests = { typed: 0, asked: 0 };
  const seen = new Set();
  for (const { words, cards } of sessions.values()) {
    for (const { id, questions, answers: given, hasLine } of cards.values()) {
      if (!given || seen.has(id)) continue;
      seen.add(id);
      for (const question of questions) tallyAdvice(advice, question, given[question?.question], hasLine);
      if (!questions.some((question) => meantAsApproval(question, given[question?.question]))) continue;
      answers.approved += 1;
      if (recorded.has(id)) answers.counted += 1;
    }
    const said = words.filter(({ text }) => text);
    for (const [index, { at, text }] of said.entries()) {
      if (!extractGhPrIntent(text).merge.size || seen.has(`${at}|${text}`)) continue;
      seen.add(`${at}|${text}`);
      const until = said[index + 1]?.at ?? "~";
      namedRequests.typed += 1;
      if ([...cards.values()].some((card) => card.at > at && card.at < until && card.questions.some((question) => WITH_CODE.test(`${question?.question} ${optionLabels(question).join(" ")}`) && ABOUT_A_MERGE.test(question.question)))) namedRequests.asked += 1;
    }
  }
  const typedDoors = { opened: 0, noTranscript: 0, withoutWords: [] };
  for (const entry of log.filter((item) => item.decision === "granted-one-way" && item.via === "user-intent")) {
    typedDoors.opened += 1;
    const session = sessions.get(entry.session);
    const command = entry.command ?? "";
    const target = (/\bgh\s+pr\s+(?:merge|ready)\s+(?:\S+\s+)*?(\d+)\b/.exec(command) ?? /\bv(\d+\.\d+\.\d+)\b/.exec(command) ?? /\b(publish-approval)\b/.exec(command))?.[1];
    const words = session?.words.filter((item) => item.at < entry.at).at(-1)?.text ?? "";
    if (!session) typedDoors.noTranscript += 1;
    else if (!target || !new RegExp(`(?<![\\d.])${target.replaceAll(".", "\\.")}(?!\\d)`).test(words)) typedDoors.withoutWords.push(`${entry.at.slice(0, 16)} ${entry.session.slice(0, 8)}`);
  }
  return { answers, typedDoors, namedRequests, advice };
}

function transcripts(projects, since) {
  if (!existsSync(projects)) return [];
  const cutoff = Date.parse(since);
  return readdirSync(projects).flatMap((folder) => {
    const dir = join(projects, folder);
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => join(dir, name))
      .filter((file) => {
        const st = lstatSync(file, { throwIfNoEntry: false });
        return Boolean(st?.isFile() && st.mtimeMs >= cutoff);
      });
  });
}

function forEachJsonLine(file, visit, chunkSize = 1 << 20) {
  let fd;
  let stat;
  try {
    ({ fd, stat } = openRegularFileReadOnly(file));
  } catch {
    return;
  }
  try {
    const total = stat.size;
    let offset = 0;
    let carry = "";
    const buffer = Buffer.allocUnsafe(Math.min(chunkSize, Math.max(1, total)));
    while (offset < total) {
      const toRead = Math.min(buffer.length, total - offset);
      const bytesRead = readSync(fd, buffer, 0, toRead, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      const chunk = carry + buffer.subarray(0, bytesRead).toString("utf8");
      const lines = chunk.split("\n");
      carry = lines.pop() ?? "";
      for (const line of lines) if (line) visit(line);
    }
    if (carry) visit(carry);
  } finally {
    closeSync(fd);
  }
}

export function approvalLoad(opts = {}) {
  const hasExplicitProjects = Object.prototype.hasOwnProperty.call(opts, "projects");
  const {
    state = stateDir(),
    projects = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"),
    agyBrains = hasExplicitProjects ? [] : defaultAgyBrainDirs(),
    since,
  } = opts;
  const days = {};
  const byHook = {};
  const day = (at) => (days[at.slice(0, 10)] ??= { hookAsks: 0, questions: 0, asked: 0, prompts: 0 });
  const logs = ["gate-log.1.jsonl", "gate-log.jsonl"].map((name) => join(state, name)).filter((file) => existsSync(file));
  const log = logs.flatMap((file) => readFileSync(file, "utf8").split("\n")).map(parse).filter((entry) => typeof entry?.at === "string" && entry.at >= since);
  for (const entry of log) {
    if (entry.decision !== "ask" && entry.decision !== "held-one-way") continue;
    day(entry.at).hookAsks += 1;
    byHook[entry.hook] = (byHook[entry.hook] ?? 0) + 1;
  }
  const seen = new Set();
  const sessions = new Map();
  for (const file of transcripts(projects, since)) {
    const id = basename(file, ".jsonl");
    const session = { words: [], cards: new Map(), hasLine: false };
    sessions.set(id, session);
    forEachJsonLine(file, (text) => {
      if (!text.includes('"timestamp"')) return;
      const entry = parse(text);
      if (typeof entry?.timestamp !== "string" || entry.timestamp < since) return;
      if (entry.subtype === "compact_boundary") session.hasLine = false;
      if (["user", "attachment"].includes(entry.type) && text.includes(ADVICE_LINE)) session.hasLine = true;
      const message = userWords(entry);
      if (message !== null) session.words.push({ at: entry.timestamp, text: withoutAskedQuestions(message, [...session.cards.values()].flatMap((card) => card.questions)) });
      if (message) {
        const key = `prompt:${entry.timestamp}:${message}`;
        if (!seen.has(key)) day(entry.timestamp).prompts += 1;
        seen.add(key);
      }
      for (const part of Array.isArray(entry.message?.content) ? entry.message.content : []) {
        if (part.type === "tool_result" && entry.toolUseResult?.answers && session.cards.has(part.tool_use_id)) session.cards.get(part.tool_use_id).answers = entry.toolUseResult.answers;
        if (part.type !== "tool_use" || part.name !== "AskUserQuestion") continue;
        const questions = questionsOf(part.input);
        session.cards.set(part.id, { id: part.id, at: entry.timestamp, questions, hasLine: session.hasLine });
        if (seen.has(part.id)) continue;
        seen.add(part.id);
        day(entry.timestamp).questions += 1;
        day(entry.timestamp).asked += questions.length;
      }
    });
  }
  const sinceMs = Date.parse(since);
  for (const { file, convId, compact, isSubagent } of listAgyTranscriptFiles(agyBrains, Number.isNaN(sinceMs) ? 0 : sinceMs)) {
    forEachJsonLine(file, (text) => {
      if (!text.includes('"created_at"')) return;
      const entry = parse(text);
      const at = entry?.created_at;
      if (typeof at !== "string" || at < since) return;
      if (!isSubagent && entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT" && extractAgyUserPrompt(entry.content)) {
        const pKey = `agy-p:${convId}:${entry.step_index ?? at}`;
        if (!seen.has(pKey)) {
          seen.add(pKey);
          day(at).prompts += 1;
        }
      }
      if (entry.type === "PLANNER_RESPONSE" && Array.isArray(entry.tool_calls)) {
        entry.tool_calls.forEach((call, idx) => {
          if (call?.name !== "ask_question") return;
          const qKey = `agy-q:${convId}:${entry.step_index ?? 0}:${idx}`;
          if (seen.has(qKey)) return;
          seen.add(qKey);
          const args = compact ? unwrapAgyArg(call.args ?? {}) : (call.args ?? {});
          day(at).questions += 1;
          day(at).asked += Array.isArray(args?.questions) ? args.questions.length : 1;
        });
      }
    });
  }
  return { since, days: Object.fromEntries(Object.entries(days).sort()), byHook, ...outcomes(sessions, log) };
}

function outcomeLines({ answers, typedDoors, namedRequests, advice: { userStep, other } }) {
  const { opened, noTranscript, withoutWords } = typedDoors;
  const given = userStep.given + other.given;
  const withLine = userStep.withLine + other.withLine;
  return [
    "",
    `approvals on a question with a code: ${answers.approved}, counted ${answers.counted}, not counted ${answers.approved - answers.counted}`,
    `one-way doors opened by typed words: ${opened}, without words of the user that name them ${withoutWords.length}${withoutWords.length ? ` (${withoutWords.join(", ")})` : ""}${noTranscript ? `, ${noTranscript} with no transcript here` : ""}`,
    `typed requests that name a pull request: ${namedRequests.typed}, of them ${namedRequests.asked} still cost a question`,
    `advice that starts with the user or with waiting: ${userStep.given} of ${given} answered questions with advice, followed ${userStep.followed}; other advice followed ${other.followed} of ${other.given}`,
    `  written with the advice line of decision-points.md in the context: ${userStep.withLine} of ${withLine}; without it: ${userStep.given - userStep.withLine} of ${given - withLine}`,
  ];
}

export function formatLoad({ since, days, byHook, ...outcome }) {
  const rows = Object.entries(days).map(([date, row]) => `| ${date} | ${row.hookAsks} | ${row.questions} | ${row.asked} | ${row.prompts} |`);
  const hooks = Object.entries(byHook).sort((a, b) => b[1] - a[1]).map(([hook, count]) => `${hook} ${count}`).join(", ");
  return [`Approval load since ${since} (hook asks from the gate log; question calls, questions and typed prompts from Claude Code and Antigravity transcripts)`, "", "| day | hook asks | AskUserQuestion calls | questions | typed prompts |", "|---|---|---|---|---|", ...rows, "", `hook asks by gate: ${hooks || "none"}`, ...outcomeLines(outcome)].join("\n");
}

export function run() {
  const args = process.argv.slice(2);
  const span = args.length === 0 ? 7 : args.length === 2 && args[0] === "--days" ? Number(args[1]) : NaN;
  if (!Number.isInteger(span) || span < 1) {
    console.error("usage: approval-load.mjs [--days N]");
    return exitAfterOutput(2);
  }
  const since = new Date(Date.now() - span * 86_400_000).toISOString().slice(0, 10);
  process.stdout.write(`approval mode: ${gateSwitches().approvals}\n${formatLoad(approvalLoad({ since }))}\n`);
  exitAfterOutput(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
