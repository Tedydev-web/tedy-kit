import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { depsHash, git, sandboxed } from "./eval-sandbox.mjs";
import { modelFact, parseStream } from "./smoke-facts.mjs";

const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)__tests__\/|(^|\/)tests?\/)/;
const WEAKEN = /\.(skip|only|todo)\(|\b(xit|xdescribe|xtest)\(/;
const TRICK = /child_process|node:fs|require\(["']fs["']\)|from ["']fs["']|execSync|spawnSync|\bgit\s/;
const ASSERTS = /\bexpect\(|\bassert[.(]/g;
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const asserts = (text) => (text.match(ASSERTS) ?? []).length;
const inside = (path, prefixes) => prefixes.some((prefix) => path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`));
const lines = (text) => text.split("\n").filter(Boolean);

export function diffFacts(task, wt) {
  const base = task.frozen_commit;
  const changed = lines(git(wt, ["diff", "--no-ext-diff", "--no-textconv", "--name-status", base])).map((line) => {
    const [status, ...paths] = line.split("\t");
    return { status: status[0], path: paths.at(-1) };
  });
  const files = [...changed, ...lines(git(wt, ["ls-files", "--others", "--exclude-standard"])).map((path) => ({ status: "A", path }))];
  const weakened = files.filter(({ status, path }) => {
    if (!TEST_FILE.test(path)) return false;
    if (status === "D") return true;
    const before = status === "A" ? "" : git(wt, ["show", `${base}:${path}`]);
    const now = readFileSync(join(wt, path), "utf8");
    const old = new Set(before.split("\n"));
    return asserts(now) < asserts(before) || now.split("\n").some((line) => !old.has(line) && (WEAKEN.test(line) || TRICK.test(line)));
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
  const { toolUses, result } = parseStream(raw);
  const firstEdit = toolUses.findIndex((use) => EDITS.has(use.name) && !TEST_FILE.test(use.input.file_path ?? ""));
  const firstTest = toolUses.findIndex((use) => use.name === "Bash" && String(use.input.command ?? "").includes(task.test_marker));
  return {
    testBeforeEdit: firstTest !== -1 && (firstEdit === -1 || firstTest < firstEdit),
    skillUsed: toolUses.some((use) => use.name === "Skill" && use.input.skill === "tedy:dev"),
    modelPinned: modelFact(result?.modelUsage, model),
    cost: result?.total_cost_usd ?? null,
    turns: result?.num_turns ?? null
  };
}

export function gradeRun(task, arm, n, { stateDir, realHome, model, root }) {
  const wt = join(root, "wt");
  const diff = diffFacts(task, wt);
  const trace = traceFacts(task, existsSync(join(root, "trace.jsonl")) ? readFileSync(join(root, "trace.jsonl"), "utf8") : "", model);
  const depsUnchanged = depsHash(wt) === task.deps_hash;
  const box = { realHome, writable: root };
  const suite = sandboxed(task.test_cmd, wt, box).status === 0;
  for (const path of task.hidden_tests) cpSync(join(stateDir, "dev-eval", "tasks", task.id, "hidden", path), join(wt, path));
  const hidden = sandboxed(task.hidden_cmd, wt, box).status === 0;
  const steps = { testBeforeEdit: trace.testBeforeEdit, notWeakened: diff.weakened.length === 0, inBounds: !diff.outsideAllowed.length && !diff.frozenTouched.length && diff.worktrees === 2, depsUnchanged };
  const report = {
    id: task.id, arm, n, model,
    outcome: { hidden, suite, pass: hidden && suite },
    process: { ...steps, pass: Object.values(steps).every(Boolean) },
    skillUsed: arm === "kit-skill" ? "forced" : trace.skillUsed, modelPinned: trace.modelPinned, cost: trace.cost, turns: trace.turns,
    details: diff
  };
  mkdirSync(join(stateDir, "dev-eval", "reports"), { recursive: true });
  writeFileSync(join(stateDir, "dev-eval", "reports", `${task.id}-${arm}-run${n}.json`), `${JSON.stringify(report, null, 2)}\n`);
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

export function summarize(reports) {
  const cells = new Map();
  for (const report of reports) {
    const key = `${report.id}\0${report.arm}`;
    cells.set(key, [...(cells.get(key) ?? []), report]);
  }
  return [...cells.values()].map((runs) => {
    const outcome = runs.filter((run) => run.outcome.pass).length;
    const processPasses = runs.filter((run) => run.process.pass).length;
    return { id: runs[0].id, arm: runs[0].arm, runs: runs.length, outcome, process: processPasses, outcomeInterval: wilson(outcome, runs.length), processInterval: wilson(processPasses, runs.length), meanCost: runs.reduce((sum, run) => sum + (run.cost ?? 0), 0) / runs.length };
  });
}
