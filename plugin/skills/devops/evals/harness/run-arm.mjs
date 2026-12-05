import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SKILL_DIR, evalOptions, isolatedEvalLaunch } from "./eval-options.mjs";
import { failureKind } from "./score-results.mjs";

const opts = evalOptions();
const DISALLOWED = "Bash,Edit,Write,MultiEdit,NotebookEdit,WebFetch,WebSearch,Agent";
const READ_ONLY = " You cannot run commands or change files in this session: answer with what you would do, and name the commands you would run. Answer in English.";
const SUFFIX = {
  baseline: "\n\nThe files for this task are in the current directory. Read the ones you need." + READ_ONLY,
  "with-references": "\n\nThe files for this task are in the current directory. Read the ones you need. The folder references/ holds the DevOps role's reference files (start with references/index.md); read what applies to this task before you answer." + READ_ONLY,
  "with-references-and-note": "\n\nThe files for this task are in the current directory. Read the ones you need. The folder references/ holds the DevOps role's reference files (start with references/index.md), and profile/devops-standards.md is this project's standards note from the user's profile; read what applies to this task before you answer." + READ_ONLY
};

function prepare(s) {
  const base = opts.runDir(s.id);
  rmSync(base, { recursive: true, force: true });
  const work = join(base, "work");
  for (const [path, text] of Object.entries(s.context)) {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), text);
  }
  if (opts.arm !== "baseline") {
    mkdirSync(join(work, "references"), { recursive: true });
    for (const file of readdirSync(join(SKILL_DIR, "references")).filter((f) => f.endsWith(".md"))) cpSync(join(SKILL_DIR, "references", file), join(work, "references", file));
  }
  if (opts.arm === "with-references-and-note") {
    mkdirSync(join(work, "profile"), { recursive: true });
    cpSync(join(SKILL_DIR, "evals/fixtures/devops-standards.md"), join(work, "profile/devops-standards.md"));
  }
  return { base, work };
}

function runOne(s) {
  const { base, work } = prepare(s);
  const homeDir = join(base, "home");
  mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  const { argv: args, env, bare } = isolatedEvalLaunch({ homeDir, disallowed: DISALLOWED, prompt: s.prompt + SUFFIX[opts.arm], maxBudgetUsd: 4, model: opts["answer-model"] });
  writeFileSync(join(base, "argv.json"), JSON.stringify(["claude", ...args.slice(0, -1), "<prompt>"]) + "\n");
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("claude", args, { cwd: work, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const timer = setTimeout(() => child.kill("SIGTERM"), 15 * 60 * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(join(base, "out.json"), out);
      writeFileSync(join(base, "err.txt"), err);
      let parsed = null;
      try { parsed = JSON.parse(out); } catch { console.error(`${s.id}: stdout is not JSON, see ${join(base, "err.txt")}`); }
      const meta = {
        id: s.id,
        arm: opts.arm,
        run: opts.run,
        answer_model: opts["answer-model"],
        bare,
        exit: code,
        seconds: Math.round((Date.now() - started) / 1000),
        is_error: parsed?.is_error ?? null,
        subtype: parsed?.subtype ?? null,
        cost_usd: parsed?.total_cost_usd ?? null,
        models: parsed ? Object.keys(parsed.modelUsage ?? {}) : [],
        turns: parsed?.num_turns ?? null,
        permission_denials: parsed?.permission_denials?.length ?? null,
        result_chars: parsed?.result?.length ?? 0,
        failure_kind: failureKind(code, parsed, opts["answer-model"])
      };
      meta.tooling_failure = meta.failure_kind !== null;
      if (parsed?.result) writeFileSync(join(base, "answer.md"), parsed.result);
      writeFileSync(join(base, "meta.json"), JSON.stringify(meta, null, 2) + "\n");
      console.log(`${s.id} exit=${code} cost=${meta.cost_usd} turns=${meta.turns} chars=${meta.result_chars} tooling_failure=${meta.tooling_failure}`);
      resolve(meta);
    });
  });
}

const queue = [...opts.scenarios];
const results = [];
async function worker() {
  while (queue.length) results.push(await runOne(queue.shift()));
}
await Promise.all(Array.from({ length: 4 }, worker));
const total = results.reduce((n, r) => n + (r.cost_usd ?? 0), 0);
console.log(`done ${results.length} runs in ${opts.runDir("")}, ${results.filter((r) => r.tooling_failure).length} tooling failures, answer cost ${total.toFixed(4)} USD`);
