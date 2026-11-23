import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { MODEL, evalOptions } from "./eval-options.mjs";
import { judgePrompt, parseJudgeReply, rubricIds } from "./judge-reply.mjs";
import { tallyByMode } from "./score-results.mjs";

const opts = evalOptions({ report: { type: "string" } });
if (!opts.report) throw new Error("--report <file> is required");
const JUDGE_DISALLOWED = "Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Read,Glob,Grep,Agent";
const judgeCwd = join(opts.out, "judge-cwd");
mkdirSync(judgeCwd, { recursive: true });

function judge(s) {
  const base = opts.runDir(s.id);
  const meta = JSON.parse(readFileSync(join(base, "meta.json"), "utf8"));
  if (meta.tooling_failure || !existsSync(join(base, "answer.md"))) return Promise.resolve({ id: s.id, meta, tooling_failure: true });
  const answer = readFileSync(join(base, "answer.md"), "utf8");
  const args = ["-p", "--safe-mode", "--model", MODEL, "--disallowedTools", JUDGE_DISALLOWED, "--no-session-persistence", "--output-format", "json", judgePrompt(s, answer)];
  return new Promise((done) => {
    const child = spawn("claude", args, { cwd: judgeCwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.on("close", (code) => {
      writeFileSync(join(base, "judge.json"), out);
      const reply = parseJudgeReply(out, rubricIds(s));
      if (reply.error) console.error(`${s.id}: ${reply.error}, see ${join(base, "judge.json")}`);
      done({ id: s.id, meta, judge_exit: code, judge_cost_usd: reply.costUsd, judge_failure: Boolean(reply.error), items: reply.items });
    });
  });
}

const queue = [...opts.scenarios];
const results = [];
async function worker() {
  while (queue.length) {
    const r = await judge(queue.shift());
    console.log(`${r.id} judged, failure=${r.judge_failure ?? r.tooling_failure}`);
    results.push(r);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));

const { byMode, graded } = tallyByMode(opts.doc, results);
const spend = {
  answer_runs: graded.length,
  answer_cost_usd: Number(graded.reduce((n, g) => n + (g.run?.cost_usd ?? 0), 0).toFixed(4)),
  judge_runs: results.filter((r) => r.judge_cost_usd != null).length,
  judge_cost_usd: Number(results.reduce((n, r) => n + (r.judge_cost_usd ?? 0), 0).toFixed(4))
};
const version = spawnSync("claude", ["--version"], { encoding: "utf8" });
const report = {
  arm: opts.arm,
  run: opts.run,
  date: new Date().toISOString().slice(0, 10),
  scenarios_file: basename(opts.scenariosFile),
  scenarios_sha256_first16: createHash("sha256").update(opts.raw).digest("hex").slice(0, 16),
  answer_command: `claude -p --safe-mode --model ${MODEL} --disallowedTools Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch --no-session-persistence --output-format json --max-budget-usd 4 <prompt>, run in a fresh temp dir holding only the scenario's context files` + (opts.arm === "baseline" ? "" : " plus references/*.md") + (opts.arm === "with-references-and-note" ? " and profile/devops-standards.md" : ""),
  judge_command: `claude -p --safe-mode --model ${MODEL} --disallowedTools ${JUDGE_DISALLOWED} --no-session-persistence --output-format json <rubric plus answer>`,
  claude_code_version: version.status === 0 ? version.stdout.trim() : "unknown",
  runs_per_cell: 1,
  by_mode: byMode,
  spend,
  audit_overrides: [],
  scenarios: graded
};
writeFileSync(resolve(opts.report), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ by_mode: byMode, spend }, null, 1));
