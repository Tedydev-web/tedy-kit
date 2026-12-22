import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { twoSidedBetaCompare } from "../../../../lib/beta-stats.mjs";
import { STATE_DIR } from "../../../../lib/state-dir.mjs";
import { buildHostEvalLaunch, gradeVerifiedRun, runVerifiedTask, verifyCommittedFixtures } from "../../../../lib/verified-eval.mjs";
import { viewReaderHtml } from "./response-views.mjs";
import { readerHtml } from "./response-reader.mjs";
import { runResponseTrial } from "./response-eval.mjs";
import { reviewLeads } from "./lead-review.mjs";
import { decisionTrial } from "./outcome-matrix.mjs";
import { predicateTrial } from "./predicate-trial.mjs";
import { freezeTask } from "./task-freeze.mjs";
import { runTask } from "./task-run.mjs";
import { trialRoot } from "./task-evidence.mjs";
import { compareTrials, gradeRun, summarize } from "./task-grade.mjs";

export { buildHostEvalLaunch, gradeVerifiedRun, runVerifiedTask, twoSidedBetaCompare, verifyCommittedFixtures };

const USAGE = "response-judge <trial.json> --model <id> [--anchors <file>] | decision-run|predicate-run <full|boundaries|bare> <train|heldout> --model <id> | " +
  "usage: dev-eval.mjs freeze <spec.json> | accept <id> | run <id> <kit|kit-skill|no-plugin> <n> --model <id> | grade <id> <kit|kit-skill|no-plugin> <n> --model <id> | response-views | response-reader <A1.json> <A2.json> <B.json> | response-run <A1|A2|B> --model <id> | verified-check | verified-run <id> <kit|no-plugin> --model <full-id> [--subagent-model <full-id>] [--effort <level>] [--host claude|agy] | verified-grade <id> <workspace> [--trace <file>] [--first-turn-workspace <dir>] [--host claude|agy] | report";
const EVAL_ROOT = "/var/tmp/tedy-eval";
const taskFile = (id) => join(STATE_DIR, "dev-eval", "tasks", id, "task.json");
const readTask = (id) => JSON.parse(readFileSync(taskFile(id), "utf8"));

export function run(argv = process.argv.slice(2)) {
  const [command, id, arm, n] = argv;
  const model = argv.includes("--model") ? argv[argv.indexOf("--model") + 1] : undefined;
  const host = argv.includes("--host") ? argv[argv.indexOf("--host") + 1] : "claude";
  const subagentModel = argv.includes("--subagent-model") ? argv[argv.indexOf("--subagent-model") + 1] ?? "" : undefined;
  const effort = argv.includes("--effort") ? argv[argv.indexOf("--effort") + 1] ?? "" : undefined;
  const traceFile = argv.includes("--trace") ? argv[argv.indexOf("--trace") + 1] : "";
  const options = { stateDir: STATE_DIR, realHome: homedir(), evalRoot: EVAL_ROOT, model, host, ceiling: 75, pluginSrc: fileURLToPath(new URL("../../../../", import.meta.url)) };
  if (command === "response-views" && argv.length === 1) return console.log(viewReaderHtml());
  if (command === "response-judge" && arm === "--model" && model && (argv.length === 4 || (argv.length === 6 && argv[4] === "--anchors"))) {
    const anchors = argv.length === 6 ? JSON.parse(readFileSync(argv[5], "utf8")) : [];
    console.log(JSON.stringify(reviewLeads(JSON.parse(readFileSync(id, "utf8")), model, { anchors }), null, 2));
    return;
  }
  if (["decision-run", "predicate-run"].includes(command) && n === "--model" && model && argv.length === 5) {
    const result = (command === "decision-run" ? decisionTrial : predicateTrial)(id, arm, model);
    console.log(JSON.stringify(result, null, 2));
    if (!result.scores) process.exitCode = 1;
    return;
  }
  if (command === "response-reader" && argv.length === 4) {
    return console.log(readerHtml(argv.slice(1).map(path => JSON.parse(readFileSync(path, "utf8")))));
  }
  if (command === "response-run" && argv.length === 4 && arm === "--model" && model) {
    const result = runResponseTrial(id, model);
    console.log(JSON.stringify(result, null, 2));
    if (!result.scores) process.exitCode = 1;
    return;
  }
  if (command === "verified-check") return console.log(JSON.stringify(verifyCommittedFixtures(), null, 2));
  if (command === "verified-run" && id && arm && argv.includes("--model")) {
    return console.log(JSON.stringify(runVerifiedTask(id, arm, { host, model: model ?? "", subagentModel, effort, pluginDir: options.pluginSrc }), null, 2));
  }
  if (command === "verified-grade" && id && arm) {
    const firstTurnWorkspace = argv.includes("--first-turn-workspace") ? argv[argv.indexOf("--first-turn-workspace") + 1] ?? "" : "";
    if (argv.includes("--first-turn-workspace") && !existsSync(firstTurnWorkspace)) throw new Error("--first-turn-workspace needs an existing directory");
    return console.log(JSON.stringify(gradeVerifiedRun(id, arm, { traceFile, host, firstTurnWorkspace }), null, 2));
  }
  if (command === "freeze" && id) return console.log(JSON.stringify(freezeTask(JSON.parse(readFileSync(id, "utf8")), options), null, 2));
  if (command === "accept" && id) return writeFileSync(taskFile(id), `${JSON.stringify({ ...readTask(id), accepted_by_user: new Date().toISOString().slice(0, 10) }, null, 2)}\n`);
  if ((command === "run" || command === "grade") && id && arm && n && argv[4] === "--model" && model && argv.length === 6) {
    const root = trialRoot(EVAL_ROOT, id, arm, Number(n), model);
    const result = command === "run" ? runTask(readTask(id), arm, Number(n), options) : gradeRun(readTask(id), arm, Number(n), { ...options, root });
    return console.log(JSON.stringify(result, null, 2));
  }
  if (command === "report") {
    const dir = join(STATE_DIR, "dev-eval", "reports");
    const reports = existsSync(dir) ? readdirSync(dir).filter((file) => file.endsWith(".json")).map((file) => JSON.parse(readFileSync(join(dir, file), "utf8"))) : [];
    return console.log(JSON.stringify({ cells: summarize(reports), pairs: compareTrials(reports) }, null, 2));
  }
  console.error(USAGE);
  process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
