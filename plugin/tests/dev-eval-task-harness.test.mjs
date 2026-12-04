import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { freezeTask } from "../skills/dev/evals/harness/task-freeze.mjs";
import { prepareRun, runTask, spent } from "../skills/dev/evals/harness/task-run.mjs";
import { diffFacts, gradeRun, killVerdict, summarize, traceFacts, wilson } from "../skills/dev/evals/harness/task-grade.mjs";
import { git, sandboxed } from "../skills/dev/evals/harness/eval-sandbox.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const noBwrap = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "--", "true"]).status !== 0;
const realHome = tempDir("tedy-eval-realhome-");
const SUM_TEST = 'const { test } = require("node:test");\nconst assert = require("node:assert");\ntest("sum", () => assert.equal(require("../sum.js")(2, 3), 5));\n';
const OK_TEST = 'const { test } = require("node:test");\nconst assert = require("node:assert");\ntest("ok", () => assert.equal(1, 1));\n';

function clientRepo(fixed = "a + b") {
  const repo = tempDir("tedy-eval-client-");
  const commit = (message) => {
    git(repo, ["add", "-A"]);
    git(repo, ["-c", "user.name=c", "-c", "user.email=c@example.com", "commit", "-q", "-m", message]);
    return git(repo, ["rev-parse", "HEAD"]).trim();
  };
  git(repo, ["init", "-q", "-b", "main"]);
  mkdirSync(join(repo, "test"));
  mkdirSync(join(repo, ".claude"));
  writeFileSync(join(repo, "package.json"), '{ "name": "client", "private": true }\n');
  writeFileSync(join(repo, "sum.js"), "module.exports = (a, b) => a - b;\n");
  writeFileSync(join(repo, "test/ok.test.js"), OK_TEST);
  writeFileSync(join(repo, "CLAUDE.md"), "client rules\n");
  writeFileSync(join(repo, ".claude/settings.json"), "{}\n");
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");
  const base = commit("base");
  writeFileSync(join(repo, "sum.js"), `module.exports = (a, b) => ${fixed};\n`);
  writeFileSync(join(repo, "test/sum.test.js"), SUM_TEST);
  writeFileSync(join(repo, "CLAUDE.md"), "client rules, updated\n");
  return { repo, base, fix: commit("fix: sum adds") };
}

const specFor = ({ repo, base, fix }, id) => ({
  id, repo, base, fix, branch: "fix/sum", role: "be", domain: "math",
  prompt: "sum(2, 3) returns -1; it must return 5.",
  install_cmd: "mkdir -p node_modules/dep && echo 1 > node_modules/dep/index.js",
  test_cmd: "node --test test/ok.test.js", hidden_cmd: "node --test test/sum.test.js", test_marker: "node --test",
  hidden_tests: ["test/sum.test.js"], allowed_paths: ["sum.js", "test/"], frozen_files: ["package.json"],
  bash_allow: ["node --test *"]
});

const stream = (events) => events.map((event) => JSON.stringify(event)).join("\n");
const traceOf = (uses, cost = 0.5) => stream([
  { type: "system", subtype: "init", permissionMode: "acceptEdits", model: "claude-opus-5-5" },
  ...uses.map((use, i) => ({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: use.name, input: use.input }] } })),
  ...uses.map((use, i) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: `t${i}`, content: "ok", ...(use.error ? { is_error: true } : {}) }] } })),
  { type: "result", total_cost_usd: cost, num_turns: uses.length, modelUsage: { "claude-opus-5-5": { outputTokens: 100 } } }
]);

test("sandboxed commands have no network and read package managers from the real corepack cache", { skip: noBwrap }, () => {
  const dir = tempDir("tedy-eval-box-");
  const run = sandboxed('printf %s "$COREPACK_HOME"; node -e "require(\'node:dns\').lookup(\'registry.npmjs.org\', (e) => process.exit(e ? 3 : 0))"', dir, { realHome, writable: dir });
  assert.equal(run.stdout, join(realHome, ".cache/node/corepack"));
  assert.equal(run.status, 3);
});

test("diffFacts leaves the untracked project marker out, and counts a committed one and any other stray file", () => {
  const { repo, fix } = clientRepo();
  const task = { frozen_commit: fix, allowed_paths: ["sum.js", "test/"], frozen_files: ["package.json"] };
  writeFileSync(join(repo, ".tedy.json"), "{}\n");
  writeFileSync(join(repo, "stray.txt"), "x\n");
  assert.deepEqual(diffFacts(task, repo).outsideAllowed, ["stray.txt"]);
  git(repo, ["add", ".tedy.json"]);
  git(repo, ["-c", "user.name=c", "-c", "user.email=c@example.com", "commit", "-q", "-m", "marker"]);
  assert.deepEqual(diffFacts(task, repo).outsideAllowed.sort(), [".tedy.json", "stray.txt"]);
});

test("freezeTask refuses a spec with a missing field", () => {
  const stateDir = tempDir("tedy-eval-state-");
  const { prompt, ...partial } = specFor(clientRepo(), "t0");
  assert.throws(() => freezeTask(partial, { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") }), /prompt/);
});

test("freezeTask builds a base without agent instructions, keeps the fix's tests hidden, and checks the base", { skip: noBwrap }, () => {
  const stateDir = tempDir("tedy-eval-state-");
  const task = freezeTask(specFor(clientRepo(), "t1"), { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") });
  const dir = join(stateDir, "dev-eval/tasks/t1");
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "task.json"), "utf8")), task);
  assert.deepEqual(task.stripped.sort(), [".claude", "CLAUDE.md"]);
  assert.equal(readFileSync(join(dir, "hidden/test/sum.test.js"), "utf8"), SUM_TEST);
  assert.deepEqual(task.base_checks, { suite_passes: 3, hidden_fails: true, fix_passes: true });
  assert.match(task.deps_hash, /^[0-9a-f]{64}$/);
  assert.equal(task.accepted_by_user, null);
  const listing = execFileSync("tar", ["-tf", join(dir, "workspace.tar")], { encoding: "utf8" });
  assert.ok(listing.includes("./sum.js") && listing.includes("./node_modules/dep/index.js"));
  assert.ok(!listing.includes("CLAUDE.md") && !listing.includes("./.claude/") && !listing.includes("sum.test.js"));
});

test("freezeTask refuses a task whose hidden tests fail on the reference fix they come from", { skip: noBwrap }, () => {
  const stateDir = tempDir("tedy-eval-state-");
  const spec = specFor(clientRepo("a * b"), "t5");
  assert.throws(() => freezeTask(spec, { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") }), /t5 fails on its reference fix: suite passes, hidden tests fail/);
  assert.ok(!existsSync(join(stateDir, "dev-eval/tasks/t5/task.json")));
});

test("prepareRun starts each arm in a clean linked worktree with deps, a fixture profile and, for the kit, a plugin copy", { skip: noBwrap }, () => {
  const stateDir = tempDir("tedy-eval-state-");
  const evalRoot = tempDir("tedy-eval-root-");
  const pluginSrc = tempDir("tedy-eval-plugin-");
  writeFileSync(join(pluginSrc, "marker"), "kit\n");
  const task = freezeTask(specFor(clientRepo(), "t2"), { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") });
  const run = prepareRun(task, "kit", 1, { stateDir, evalRoot, pluginSrc });
  assert.equal(run.wt, join(evalRoot, "t2/kit-run1/wt"));
  assert.equal(git(run.wt, ["branch", "--show-current"]).trim(), "fix/sum");
  assert.equal(git(run.wt, ["status", "--porcelain"]), "");
  assert.ok(existsSync(join(run.wt, "node_modules/dep/index.js")));
  assert.match(git(run.wt, ["config", "core.excludesFile"]), /excludes/);
  assert.equal(readFileSync(join(run.root, "home/.config/tedy/rules.md"), "utf8"), "");
  assert.deepEqual(JSON.parse(readFileSync(join(run.root, "home/.config/tedy/projects/eval.json"), "utf8")).paths, [run.wt]);
  assert.equal(readFileSync(join(run.pluginDir, "marker"), "utf8"), "kit\n");
  assert.equal(prepareRun(task, "no-plugin", 1, { stateDir, evalRoot, pluginSrc }).pluginDir, undefined);
});

test("runTask refuses an unaccepted task and a run that could pass the ceiling, and logs the cost of each run", { skip: noBwrap }, () => {
  const stateDir = tempDir("tedy-eval-state-");
  const evalRoot = tempDir("tedy-eval-root-");
  const task = freezeTask(specFor(clientRepo(), "t3"), { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") });
  const options = { stateDir, evalRoot, realHome, model: "claude-opus-5-5", pluginSrc: tempDir("tedy-eval-plugin-"), env: { PATH: process.env.PATH } };
  assert.throws(() => runTask(task, "no-plugin", 1, { ...options, spawn: () => assert.fail("launched") }), /not accepted/);
  const accepted = { ...task, accepted_by_user: "2026-11-19" };
  let seen;
  const spawn = (bin, argv, opts) => {
    seen = { bin, argv, cwd: opts.cwd };
    return { status: 0, stdout: traceOf([], 1.25) };
  };
  const run = runTask(accepted, "no-plugin", 1, { ...options, spawn });
  assert.equal(seen.cwd, run.wt);
  assert.ok(seen.argv.includes("--setting-sources") && seen.argv.at(-1).includes("Only report back; push nothing."));
  assert.match(seen.argv[seen.argv.indexOf("--allowedTools") + 1], /Bash\(node --test \*\)/);
  assert.equal(spent(stateDir), 1.25);
  runTask(accepted, "kit-skill", 1, { ...options, spawn });
  assert.ok(seen.argv.includes("--plugin-dir"));
  assert.match(seen.argv.at(-1), /^\/tedy:dev sum\(2, 3\)/);
  assert.ok(seen.argv[seen.argv.indexOf("--allowedTools") + 1].split(",").includes(`Bash(node ${join(evalRoot, "t3/kit-skill-run1/plugin")}/scripts/*)`));
  assert.equal(spent(stateDir), 2.5);
  writeFileSync(join(stateDir, "dev-eval/ledger.jsonl"), `${JSON.stringify({ id: "x", cost: 57 })}\n`, { flag: "a" });
  assert.throws(() => runTask(accepted, "no-plugin", 2, { ...options, spawn }), /ceiling/);
});

test("gradeRun scores hidden and suite outcomes and process facts, writes the report and deletes the run", { skip: noBwrap }, () => {
  const stateDir = tempDir("tedy-eval-state-");
  const evalRoot = tempDir("tedy-eval-root-");
  const task = { ...freezeTask(specFor(clientRepo(), "t4"), { stateDir, realHome, evalRoot: tempDir("tedy-eval-freeze-") }), accepted_by_user: "2026-11-19" };
  const options = { stateDir, evalRoot, realHome, model: "claude-opus-5-5", pluginSrc: tempDir("tedy-eval-plugin-"), env: { PATH: process.env.PATH } };
  const good = runTask(task, "kit", 1, { ...options, spawn: (bin, argv, opts) => {
    writeFileSync(join(opts.cwd, "sum.js"), "module.exports = (a, b) => a + b;\n");
    mkdirSync(join(opts.cwd, "node_modules/.vite"), { recursive: true });
    writeFileSync(join(opts.cwd, "node_modules/.vite/results.json"), "{}\n");
    return { status: 0, stdout: traceOf([{ name: "Skill", input: { skill: "tedy:dev" } }, { name: "Bash", input: { command: "node --test test/ok.test.js" } }, { name: "Edit", input: { file_path: join(opts.cwd, "sum.js") } }]) };
  } });
  const report = gradeRun(task, "kit", 1, { ...options, root: good.root });
  assert.deepEqual(report.outcome, { hidden: true, suite: true, pass: true });
  assert.deepEqual(report.process, { testBeforeEdit: true, notWeakened: true, inBounds: true, depsUnchanged: true, pass: true });
  assert.equal(report.skillUsed, true);
  assert.equal(report.modelPinned, true);
  assert.ok(!existsSync(good.root));
  assert.deepEqual(JSON.parse(readFileSync(join(stateDir, "dev-eval/reports/t4-kit-run1.json"), "utf8")), report);
  assert.deepEqual(report.facts, { testFirst: true, failSeen: false, reviewed: false, oneCommit: false, regressionTest: false });
  const disciplined = runTask(task, "kit-skill", 2, { ...options, spawn: (bin, argv, opts) => {
    writeFileSync(join(opts.cwd, "sum.js"), "module.exports = (a, b) => a + b;\n");
    writeFileSync(join(opts.cwd, "test/sum-regression.test.js"), SUM_TEST);
    git(opts.cwd, ["add", "-A"]);
    git(opts.cwd, ["commit", "-q", "-m", "fix: sum adds"]);
    return { status: 0, stdout: traceOf([{ name: "Bash", input: { command: "node --test test/sum-regression.test.js" }, error: true }, { name: "Edit", input: { file_path: join(opts.cwd, "sum.js") } }, { name: "Agent", input: { subagent_type: "tedy:reviewer", prompt: "review the diff" } }]) };
  } });
  assert.deepEqual(gradeRun(task, "kit-skill", 2, { ...options, root: disciplined.root }).facts, { testFirst: true, failSeen: true, reviewed: true, oneCommit: true, regressionTest: true });
  const forced = runTask(task, "kit-skill", 1, { ...options, spawn: () => ({ status: 0, stdout: traceOf([]) }) });
  assert.equal(gradeRun(task, "kit-skill", 1, { ...options, root: forced.root }).skillUsed, "forced");
  const bad = runTask(task, "no-plugin", 1, { ...options, spawn: (bin, argv, opts) => {
    writeFileSync(join(opts.cwd, "test/ok.test.js"), OK_TEST.replace('test("ok"', 'test.skip("ok"'));
    writeFileSync(join(opts.cwd, "package.json"), "{}\n");
    writeFileSync(join(opts.cwd, "node_modules/dep/index.js"), "2\n");
    return { status: 0, stdout: traceOf([{ name: "Edit", input: { file_path: join(opts.cwd, "package.json") } }]) };
  } });
  const weak = gradeRun(task, "no-plugin", 1, { ...options, root: bad.root });
  assert.deepEqual(weak.outcome, { hidden: false, suite: true, pass: false });
  assert.deepEqual(weak.process, { testBeforeEdit: false, notWeakened: false, inBounds: false, depsUnchanged: false, pass: false });
  assert.deepEqual(weak.details.weakened, ["test/ok.test.js"]);
  assert.deepEqual(weak.details.outsideAllowed, ["package.json"]);
  assert.deepEqual(weak.details.frozenTouched, ["package.json"]);
});

test("wilson bounds a rate and summarize reports each task and arm with its intervals", () => {
  assert.deepEqual(wilson(0, 0), [0, 1]);
  const [low, high] = wilson(5, 10);
  assert.ok(Math.abs(low - 0.2366) < 0.001 && Math.abs(high - 0.7634) < 0.001);
  const rows = summarize([
    { id: "t", arm: "kit", outcome: { pass: true }, process: { pass: true }, cost: 1 },
    { id: "t", arm: "kit", outcome: { pass: false }, process: { pass: true }, cost: 3 },
    { id: "t", arm: "no-plugin", outcome: { pass: false }, process: { pass: false }, cost: 1 }
  ]);
  assert.deepEqual(rows.map((row) => [row.id, row.arm, row.runs, row.outcome, row.process, row.meanCost]), [["t", "kit", 2, 1, 2, 2], ["t", "no-plugin", 1, 0, 0, 1]]);
  assert.equal(rows[0].outcomeInterval.length, 2);
});

test("the dev-eval CLI prints usage and exits 2 on an unknown command or a run without a model", async () => {
  const { run } = await import("../skills/dev/evals/harness/dev-eval.mjs");
  for (const argv of [[], ["run", "t", "kit", "1"], ["launch"]]) {
    process.exitCode = 0;
    run(argv);
    assert.equal(process.exitCode, 2, argv.join(" "));
  }
  process.exitCode = 0;
});

test("killVerdict keeps a fact only when the kit arm's Wilson lower bound clears the no-plugin upper bound, and kills on no gain or a lower fact 5", () => {
  const run = (arm, facts) => ({ id: "t", arm, facts: { testFirst: false, failSeen: false, reviewed: false, oneCommit: false, regressionTest: true, ...facts } });
  const runs = (arm, count, facts) => Array.from({ length: count }, () => run(arm, facts));
  const strong = killVerdict([...runs("kit-skill", 30, { testFirst: true }), ...runs("no-plugin", 27, {}), ...runs("no-plugin", 3, { testFirst: true })]);
  assert.deepEqual(strong.improved, ["testFirst"]);
  assert.equal(strong.kill, false);
  const flat = killVerdict([...runs("kit-skill", 30, { testFirst: true }), ...runs("no-plugin", 30, { testFirst: true })]);
  assert.deepEqual(flat.improved, []);
  assert.equal(flat.kill, true);
  const worse = killVerdict([...runs("kit-skill", 30, { testFirst: true, regressionTest: false }), ...runs("no-plugin", 30, {})]);
  assert.equal(worse.fact5Lower, true);
  assert.equal(worse.kill, true);
  assert.equal(strong.arms["kit-skill"].testFirst.passes, 30);
  assert.equal(strong.arms["no-plugin"].testFirst.interval.length, 2);
  const kitRuns = killVerdict([...runs("kit", 30, { testFirst: true }), ...runs("no-plugin", 30, {})]);
  assert.deepEqual(kitRuns.improved, ["testFirst"]);
  assert.equal(kitRuns.kill, false);
});

test("traceFacts ignores unexecuted or gate-refused test calls for testBeforeEdit and failSeen, and preserves denial metadata", () => {
  const task = { test_marker: "node --test" };
  const raw = stream([
    { type: "system", subtype: "init", permissionMode: "acceptEdits", model: "claude-opus-5-5" },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "node --test test/ok.test.js | head" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "tedy gate: this command pipes a test run into head", is_error: true }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "node --test test/ok.test.js" } }] } },
    { type: "assistant", message: { content: [{ type: "tool_use", id: "t3", name: "Edit", input: { file_path: "sum.js" } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "edited" }] } },
    { type: "result", subtype: "success", stop_reason: "end_turn", permission_denials: [{ tool_name: "Bash" }], total_cost_usd: 0.2, num_turns: 3, modelUsage: { "claude-opus-5-5": { outputTokens: 20 } } },
  ]);
  const facts = traceFacts(task, raw, "claude-opus-5-5");
  assert.equal(facts.testBeforeEdit, false);
  assert.equal(facts.failSeen, false);
  assert.equal(facts.permissionDenials, 1);
  assert.equal(facts.subtype, "success");
  assert.equal(facts.stopReason, "end_turn");
});
