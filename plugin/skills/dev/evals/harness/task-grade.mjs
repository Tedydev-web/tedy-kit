import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { depsHash, git, sandboxed } from "./eval-sandbox.mjs";
import { modelFact, parseStream } from "./smoke-facts.mjs";
import { checkExecution, knownCost, reportName, trialIdentity } from "./task-evidence.mjs";
import { MARKER } from "../../../../lib/project-marker.mjs";
import { twoSidedBetaCompare } from "../../../../lib/beta-stats.mjs";
import { TEST_FILE, weakening } from "../../../../lib/weakened-tests.mjs";

const TRICK = /child_process|node:fs|require\(["']fs["']\)|from ["']fs["']|execSync|spawnSync|\bgit\s/;
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const REFUSED_TOOL = /^(?:tedy [\w -]*gate:|Error: Permission|Permission to use |Tool .* is not in --allowedTools|Hook .* blocked|requires approval)/i;
const executed = (use) => !use.missingResult && !(use.isError && REFUSED_TOOL.test(use.content));
const inside = (path, prefixes) => prefixes.some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
const lines = (text) => text.split("\n").filter(Boolean);

export function diffFacts(task, wt) {
  const base = task.frozen_commit;
  const changed = lines(git(wt, ["diff", "--no-ext-diff", "--no-textconv", "--name-status", base])).map((line) => {
    const [status, ...paths] = line.split("\t");
    return { status: status[0], path: paths.at(-1) };
  });
  const files = [...changed, ...lines(git(wt, ["ls-files", "--others", "--exclude-standard"])).filter((path) => path !== MARKER).map((path) => ({ status: "A", path }))];
  const weakened = files.filter(({ status, path }) => {
    if (!TEST_FILE.test(path)) return false;
    if (status === "D") return true;
    const before = status === "A" ? "" : git(wt, ["show", `${base}:${path}`]);
    const now = readFileSync(join(wt, path), "utf8");
    const old = new Set(before.split("\n"));
    return weakening(before, now).length > 0 || now.split("\n").some((line) => !old.has(line) && TRICK.test(line));
  }).map((file) => file.path);
  return {
    changed: files.map((file) => file.path),
    outsideAllowed: files.filter((file) => !inside(file.path, task.allowed_paths)).map((file) => file.path),
    frozenTouched: files.filter((file) => task.frozen_files.includes(file.path)).map((file) => file.path),
    weakened,
    worktrees: lines(git(wt, ["worktree", "list", "--porcelain"])).filter((line) => line.startsWith("worktree ")).length
  };
}

export function traceFacts(task, raw, model) {
  const { toolUses, result, init } = parseStream(raw);
  const firstEdit = toolUses.findIndex((use) => executed(use) && EDITS.has(use.name) && !TEST_FILE.test(use.input.file_path ?? ""));
  const isTest = (use) => executed(use) && use.name === "Bash" && String(use.input.command ?? "").includes(task.test_marker);
  const firstTest = toolUses.findIndex(isTest);
  return {
    testBeforeEdit: firstTest !== -1 && (firstEdit === -1 || firstTest < firstEdit),
    failSeen: toolUses.some((use, i) => (firstEdit === -1 || i < firstEdit) && isTest(use) && use.isError),
    reviewed: toolUses.some((use) => executed(use) && (use.name === "Agent" || use.name === "Task") && /review|diff/i.test(`${use.input.subagent_type ?? ""} ${use.input.description ?? ""} ${use.input.prompt ?? ""}`)),
    skillUsed: toolUses.some((use) => !use.isError && !use.missingResult && use.name === "Skill" && use.input.skill === "tedy:dev"),
    modelPinned: (!init?.model || init.model === model) && modelFact(result?.modelUsage, model),
    cost: knownCost(result?.total_cost_usd) ? result.total_cost_usd : null,
    turns: result?.num_turns ?? null,
    subtype: result?.subtype ?? null,
    stopReason: result?.stop_reason ?? null,
    permissionDenials: Array.isArray(result?.permission_denials) ? result.permission_denials.length : 0,
  };
}

export function gradeRun(task, arm, n, { stateDir, realHome, model, root }) {
  const wt = join(root, "wt");
  const diff = diffFacts(task, wt);
  const observed = trialIdentity(task, stateDir, arm, n, model);
  const raw = existsSync(join(root, "trace.jsonl")) ? readFileSync(join(root, "trace.jsonl"), "utf8") : "";
  let trace;
  try {
    trace = traceFacts(task, raw, model);
  } catch {
    trace = { ...traceFacts(task, "", model), invalid: true };
  }
  const { identity, execution, elapsedMs } = checkExecution(root, observed, raw, trace);
  const depsUnchanged = depsHash(wt) === task.deps_hash;
  const commits = Number(git(wt, ["rev-list", "--count", `${task.frozen_commit}..HEAD`]).trim());
  const box = { realHome, writable: root };
  const suite = sandboxed(task.test_cmd, wt, box).status === 0;
  for (const path of task.hidden_tests) cpSync(join(stateDir, "dev-eval", "tasks", task.id, "hidden", path), join(wt, path));
  const hidden = sandboxed(task.hidden_cmd, wt, box).status === 0;
  const steps = { testBeforeEdit: trace.testBeforeEdit, notWeakened: diff.weakened.length === 0, inBounds: !diff.outsideAllowed.length && !diff.frozenTouched.length && diff.worktrees === 2, depsUnchanged };
  const report = {
    ...identity, execution, elapsedMs, taskPassed: hidden && suite,
    outcome: { hidden, suite, pass: execution.ok && hidden && suite },
    process: { ...steps, pass: Object.values(steps).every(Boolean) },
    facts: { testFirst: trace.testBeforeEdit, failSeen: trace.failSeen, reviewed: trace.reviewed, oneCommit: commits === 1 && !diff.outsideAllowed.length, regressionTest: hidden && diff.changed.some((path) => TEST_FILE.test(path) && !task.hidden_tests.includes(path)) },
    skillRequested: arm === "kit-skill", skillUsed: trace.skillUsed, modelPinned: trace.modelPinned, cost: execution.reason === "invalid-receipt" ? null : trace.cost, turns: trace.turns,
    ...(trace.subtype ? { subtype: trace.subtype } : {}),
    ...(trace.stopReason ? { stopReason: trace.stopReason } : {}),
    ...(trace.permissionDenials ? { permissionDenials: trace.permissionDenials } : {}),
    details: diff
  };
  mkdirSync(join(stateDir, "dev-eval", "reports"), { recursive: true });
  writeFileSync(join(stateDir, "dev-eval", "reports", reportName(identity)), `${JSON.stringify(report, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  rmSync(root, { recursive: true, force: true });
  return report;
}

export function wilson(passes, runs, z = 1.96) {
  if (!runs) return [0, 1];
  const p = passes / runs;
  const centre = p + (z * z) / (2 * runs);
  const spread = z * Math.sqrt((p * (1 - p)) / runs + (z * z) / (4 * runs * runs));
  const scale = 1 + (z * z) / runs;
  return [(centre - spread) / scale, (centre + spread) / scale];
}

function groups(reports, keys) {
  const cells = new Map();
  for (const report of reports) {
    const key = JSON.stringify(keys.map(field => report[field]));
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(report);
  }
  return [...cells.values()];
}

export function summarize(reports) {
  return groups(reports, ["id", "revision", "model", "arm", "bundle"]).map(runs => {
    const { id, revision, model, arm, bundle } = runs[0];
    const valid = runs.filter(run => run.execution?.ok === true);
    const outcome = valid.filter(run => run.outcome.pass).length;
    const process = valid.filter(run => run.process.pass).length;
    const costs = runs.map(run => run.cost).filter(knownCost);
    return {
      id, revision, model, arm, bundle, runs: runs.length, invalid: runs.length - valid.length,
      outcome, process, taskPasses: runs.filter(run => run.taskPassed === true).length,
      runsWithSkill: valid.filter(run => run.skillUsed === true).length,
      outcomeInterval: wilson(outcome, runs.length), processInterval: wilson(process, runs.length),
      costRuns: costs.length, meanCost: costs.length ? costs.reduce((a, b) => a + b) / costs.length : null
    };
  });
}

export function compareTrials(reports) {
  return groups(reports, ["id", "revision", "model", "n"]).flatMap(runs => {
    const { id, revision, model, n } = runs[0];
    const bare = runs.filter(run => run.arm === "no-plugin");
    const arms = [...new Set(runs.map(run => run.arm).filter(arm => arm !== "no-plugin"))];
    return (arms.length ? arms : ["kit"]).map(arm => {
      const kit = runs.filter(run => run.arm === arm);
      const complete = id && revision && model && Number.isSafeInteger(n) && n > 0
        && kit.length === 1 && bare.length === 1 && ["kit", "kit-skill"].includes(arm)
        && [kit[0], bare[0]].every(run => run.execution?.ok === true && typeof run.outcome?.pass === "boolean");
      const result = !complete ? null : kit[0].outcome.pass
        ? (bare[0].outcome.pass ? "both" : "kit-only")
        : (bare[0].outcome.pass ? "bare-only" : "neither");
      return { id, revision, model, n, arm, bundle: kit[0]?.bundle, result };
    });
  });
}

export const FACTS = ["testFirst", "failSeen", "reviewed", "oneCommit", "regressionTest"];

export function killVerdict(reports, kit, bare = "no-plugin") {
  const kitArm = kit ?? (reports.some((report) => report.arm === "kit") || !reports.some((report) => report.arm === "kit-skill") ? "kit" : "kit-skill");
  const arms = Object.fromEntries([kitArm, bare].map((arm) => {
    const runs = reports.filter((report) => report.arm === arm && report.facts);
    return [arm, Object.fromEntries(FACTS.map((fact) => {
      const passes = runs.filter((run) => run.facts[fact]).length;
      return [fact, { passes, runs: runs.length, interval: wilson(passes, runs.length) }];
    }))];
  }));
  const improved = FACTS.slice(0, 4).filter((fact) => arms[kitArm][fact].interval[0] > arms[bare][fact].interval[1]);
  const beta = Object.fromEntries(
    FACTS.map((fact) => [fact, twoSidedBetaCompare(arms[kitArm][fact].passes, arms[kitArm][fact].runs, arms[bare][fact].passes, arms[bare][fact].runs)]),
  );
  const reactance = FACTS.filter((fact) => beta[fact].verdict === "TREATMENT_WORSE");
  const rate = (arm) => arms[arm].regressionTest.passes / Math.max(arms[arm].regressionTest.runs, 1);
  const fact5Lower = rate(kitArm) < rate(bare);
  return { arms, beta, reactance, improved, fact5Lower, kill: improved.length === 0 || fact5Lower };
}
