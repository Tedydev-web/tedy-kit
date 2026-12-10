import { closeSync, existsSync, lstatSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultAgyBrainDirs, extractAgyUserPrompt, listAgyTranscriptFiles, unwrapAgyArg } from "./agy-transcripts.mjs";
import { stateDir } from "./state-dir.mjs";
import { gateSwitches, openRegularFileReadOnly } from "./hook-io.mjs";
import { exitAfterOutput } from "./cli-exit.mjs";

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const isTypedPrompt = (entry) => entry.type === "user" && !entry.isMeta && typeof entry.message?.content === "string" && !/^<(command|local-command)/.test(entry.message.content);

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
  for (const text of logs.flatMap((file) => readFileSync(file, "utf8").split("\n"))) {
    const entry = parse(text);
    if ((entry?.decision !== "ask" && entry?.decision !== "held-one-way") || typeof entry.at !== "string" || entry.at < since) continue;
    day(entry.at).hookAsks += 1;
    byHook[entry.hook] = (byHook[entry.hook] ?? 0) + 1;
  }
  const seen = new Set();
  for (const file of transcripts(projects, since)) {
    forEachJsonLine(file, (text) => {
      if (!text.includes('"timestamp"')) return;
      const entry = parse(text);
      if (typeof entry?.timestamp !== "string" || entry.timestamp < since) return;
      if (isTypedPrompt(entry)) day(entry.timestamp).prompts += 1;
      for (const part of Array.isArray(entry.message?.content) ? entry.message.content : []) {
        if (part.type !== "tool_use" || part.name !== "AskUserQuestion" || seen.has(part.id)) continue;
        seen.add(part.id);
        day(entry.timestamp).questions += 1;
        day(entry.timestamp).asked += part.input?.questions?.length ?? 0;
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
  return { since, days: Object.fromEntries(Object.entries(days).sort()), byHook };
}

export function formatLoad({ since, days, byHook }) {
  const rows = Object.entries(days).map(([date, row]) => `| ${date} | ${row.hookAsks} | ${row.questions} | ${row.asked} | ${row.prompts} |`);
  const hooks = Object.entries(byHook).sort((a, b) => b[1] - a[1]).map(([hook, count]) => `${hook} ${count}`).join(", ");
  return [`Approval load since ${since} (hook asks from the gate log; question calls, questions and typed prompts from Claude Code and Antigravity transcripts)`, "", "| day | hook asks | AskUserQuestion calls | questions | typed prompts |", "|---|---|---|---|---|", ...rows, "", `hook asks by gate: ${hooks || "none"}`].join("\n");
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
