import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/git-gate.mjs";
import { appRunFor, appRunsDir, recordAppRun, verifyRecipe } from "../lib/app-run-record.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { commitFile, git } from "./git-sibling-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/evidence.mjs", import.meta.url));
const gates = { ...ALL_GATES_ON, ghWrites: false };

function readStatus(root, worktree) {
  const result = spawnSync(process.execPath, [SCRIPT, "status", "--repo", worktree], {
    encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: join(root, "state") },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("status reports evidence availability separately from coverage and commit, without changing the PR record", () => {
  const { root, worktree, runs, create } = repo();
  const read = () => readStatus(root, worktree);
  assert.equal(read().status, "no-record");
  const report = join(root, "evidence.html");
  const key = recordAppRun(worktree, { outcome: "seen", report, seen: 1, notRun: 2 }, { runs });
  assert.equal(read().status, "missing-report");
  writeFileSync(report, "");
  assert.equal(read().status, "missing-report");
  assert.equal(create(worktree).allow, true);
  writeFileSync(report, "<html>report</html>");
  assert.deepEqual(read(), { status: "report", integrity: "unverified", commit: "current", sha: key.sha, outcome: "seen", report, seen: 1, notRun: 2 });
  assert.equal(Object.hasOwn(appRunFor(worktree, runs), "reportSha256"), false);
  commitFile(worktree, "src/b.ts", "export const b = 2;\n");
  assert.equal(read().commit, "ancestor");
  assert.equal(read().sha, key.sha);
  recordAppRun(worktree, { outcome: "none", report, seen: 0, notRun: 3 }, { runs });
  assert.equal(read().outcome, "none");
  assert.equal(read().notRun, 3);
  recordAppRun(worktree, { outcome: "none", reason: "no UI" }, { runs });
  assert.equal(read().reason, "no UI");
  assert.equal(read().status, "skipped");
  git(worktree, "checkout", "--detach", "-q");
  assert.equal(read().status, "detached");
});

test("status catches a same-size HTML replacement past the first chunk without changing the record or the PR decision", () => {
  const { root, worktree, runs, create } = repo();
  const report = join(root, "evidence.html");
  const original = "<html>" + "x".repeat(150000) + "A</html>";
  const reportSha256 = createHash("sha256").update(original).digest("hex");
  const key = recordAppRun(worktree, { outcome: "none", seen: 0, notRun: 1, report, reportSha256 }, { runs });
  const read = () => readStatus(root, worktree);
  writeFileSync(report, original);
  assert.equal(read().integrity, "verified");
  writeFileSync(report, original.replace("A</html>", "B</html>"));
  assert.deepEqual(read(), { status: "report", integrity: "changed", commit: "current", sha: key.sha, outcome: "none", seen: 0, notRun: 1, report });
  assert.equal(create(worktree).allow, true);
  assert.equal(appRunFor(worktree, runs).reportSha256, reportSha256);
  writeFileSync(report, "");
  assert.equal(read().status, "missing-report");
  writeFileSync(report, original);
  assert.equal(read().integrity, "verified");
});

test("status requires only a checkout path and distinguishes invalid checkouts", () => {
  const root = tempDir("tedy-status-");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, "status", ...args], { encoding: "utf8" });
  assert.equal(run().status, 2);
  assert.equal(run("--repo", root, "--reason", "x").status, 2);
  assert.equal(run("--repo", root, "extra").status, 2);
  const invalid = run("--repo", root);
  assert.equal(invalid.status, 1);
  assert.equal(JSON.parse(invalid.stdout).status, "no-checkout");
});

function repo({ recipe = true } = {}) {
  const root = tempDir("tedy-app-run-");
  const main = join(root, "app");
  const projects = join(root, "projects");
  const runs = join(root, "state", "app-runs");
  mkdirSync(projects);
  git(root, "init", "-q", "-b", "main", main);
  commitFile(main, "src/a.ts", "export const a = 1;\n");
  if (recipe) {
    mkdirSync(join(main, ".claude/skills/verify"), { recursive: true });
    writeFileSync(join(main, ".claude/skills/verify/SKILL.md"), "# Verify\n");
  }
  const worktree = join(root, "wt");
  git(main, "worktree", "add", "-q", "-b", "fix/a", worktree);
  writeFileSync(join(root, "body.md"), "Fix.\n");
  const create = (dir) => evaluate(`gh pr create --draft --body-file ${join(root, "body.md")}`, dir, { gates, projectsDir: projects, appRuns: runs });
  return { root, main, worktree, runs, create };
}

test("a recipe recorded by the host's run-skill generator counts as the verify recipe when there is no verify skill", () => {
  const { main, worktree, create } = repo({ recipe: false });
  assert.equal(verifyRecipe(worktree), null);
  mkdirSync(join(main, ".claude/skills/run-web"), { recursive: true });
  writeFileSync(join(main, ".claude/skills/run-web/SKILL.md"), "# Run web\n");
  assert.equal(verifyRecipe(worktree), join(main, ".claude/skills/run-web/SKILL.md"));
  assert.equal(create(worktree).ask, true);
  mkdirSync(join(main, ".claude/skills/verify"), { recursive: true });
  writeFileSync(join(main, ".claude/skills/verify/SKILL.md"), "# Verify\n");
  assert.equal(verifyRecipe(worktree), join(main, ".claude/skills/verify/SKILL.md"));

  const agyOnly = repo({ recipe: false });
  mkdirSync(join(agyOnly.main, ".agents/skills/verify"), { recursive: true });
  writeFileSync(join(agyOnly.main, ".agents/skills/verify/SKILL.md"), "# Verify AGY\n");
  assert.equal(verifyRecipe(agyOnly.worktree), join(agyOnly.main, ".agents/skills/verify/SKILL.md"));
});

test("opening a PR in a repository with a verify recipe asks the user when the branch has no app-run record", () => {
  const { worktree, create } = repo();
  const asked = create(worktree);
  assert.equal(asked.allow, false, JSON.stringify(asked));
  assert.equal(asked.ask, true);
  assert.match(asked.reason, /verify recipe/);
  assert.match(asked.reason, /evidence\.mjs none --repo <worktree> --reason <text>/);
  assert.match(asked.reason, /only if the user says to open the PR without an app run/);
});

test("a record of a run, or of why the app did not run, lets the PR open, also after a later commit on the branch", () => {
  const seen = repo();
  recordAppRun(seen.worktree, { outcome: "seen", seen: 2, notRun: 0 }, { runs: seen.runs });
  assert.equal(seen.create(seen.worktree).allow, true);
  commitFile(seen.worktree, "src/b.ts", "export const b = 2;\n");
  assert.equal(seen.create(seen.worktree).allow, true);
  assert.equal(appRunFor(seen.worktree, seen.runs).outcome, "seen");
  const none = repo();
  recordAppRun(none.worktree, { outcome: "none", reason: "types only" }, { runs: none.runs });
  assert.equal(none.create(none.worktree).allow, true);
});

test("a record does not carry to another branch or to a rewritten commit, and an unreadable record counts as none", () => {
  const { main, root, worktree, runs, create } = repo();
  const key = recordAppRun(worktree, { outcome: "seen", seen: 1, notRun: 0 }, { runs });
  const other = join(root, "wt-b");
  git(main, "worktree", "add", "-q", "-b", "fix/b", other, "fix/a");
  assert.equal(create(other).ask, true);
  commitFile(worktree, "src/c.ts", "export const c = 3;\n");
  git(worktree, "reset", "-q", "--hard", "HEAD~1");
  assert.equal(create(worktree).allow, true);
  git(worktree, "commit", "-q", "--amend", "--allow-empty", "-m", "rewritten");
  assert.equal(create(worktree).ask, true);
  recordAppRun(worktree, { outcome: "seen", seen: 1, notRun: 0 }, { runs });
  assert.equal(create(worktree).allow, true);
  writeFileSync(join(runs, key.file), "not json");
  assert.equal(create(worktree).ask, true);
});

test("a pull request opened with --head is judged on that branch, from whichever checkout the command runs", () => {
  const { main, root, worktree, runs } = repo();
  const open = (dir, flags) => evaluate(`gh pr create --draft ${flags} --body-file ${join(root, "body.md")}`, dir, { gates, projectsDir: join(root, "projects"), appRuns: runs });
  assert.equal(open(main, "--head fix/a").ask, true);
  assert.match(open(main, "--head fix/a").reason, /branch `fix\/a` has no app-run record/);
  recordAppRun(worktree, { outcome: "seen", seen: 1, notRun: 0 }, { runs });
  for (const flags of ["--head fix/a", "--head=fix/a", "-H fix/a", "-Hfix/a", "-dH fix/a", "--head owner:fix/a", "--head main --head fix/a"]) assert.equal(open(main, flags).allow, true, flags);
  assert.equal(open(main, "--head fix/a --head main").ask, true);
  assert.equal(open(main, "").ask, true);
  git(main, "branch", "fix/b", "main");
  assert.equal(open(worktree, "--head fix/b").ask, true);
  assert.equal(open(worktree, "--head missing").ask, true);
  assert.equal(open(worktree, '--title "-Hello"').allow, true);
  assert.equal(open(worktree, '--head "$BRANCH"').ask, true);
  git(worktree, "commit", "-q", "--amend", "--allow-empty", "-m", "rewritten");
  assert.equal(open(main, "--head fix/a").ask, true);
  recordAppRun(worktree, { outcome: "seen", seen: 1, notRun: 0 }, { runs });
  assert.equal(open(main, "--head fix/a").allow, true);
  git(main, "update-ref", "refs/remotes/origin/fix/a", "main");
  assert.equal(open(main, "--head fix/a").ask, true);
});

test("a repository without a recipe is not asked", () => {
  const { worktree, create } = repo({ recipe: false });
  assert.equal(create(worktree).allow, true);
});

test("evidence.mjs none records the reason for the branch, and refuses a missing reason, a secret and a folder that is no checkout", () => {
  const { root, worktree } = repo();
  const state = join(root, "cli-state");
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } });
  assert.equal(run(["none", "--repo", worktree]).status, 2);
  assert.equal(run(["none", "--reason", "x"]).status, 2);
  const token = ["gh", "p_", "a1B2".repeat(9)].join("");
  const refused = run(["none", "--repo", worktree, "--reason", `login failed with ${token}`]);
  assert.equal(refused.status, 1);
  assert.equal(appRunFor(worktree, appRunsDir(state)), null);
  assert.equal(run(["none", "--repo", root, "--reason", "no checkout here"]).status, 1);
  const recorded = run(["none", "--repo", worktree, "--reason", "the dev API has no such route"]);
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.match(recorded.stdout, /recorded for fix\/a@[0-9a-f]{8}: app not run, the dev API has no such route/);
  assert.deepEqual({ outcome: appRunFor(worktree, appRunsDir(state)).outcome, reason: appRunFor(worktree, appRunsDir(state)).reason }, { outcome: "none", reason: "the dev API has no such route" });
});

test("evidence.mjs build --repo records how many items were seen", () => {
  const { root, worktree } = repo();
  const state = join(root, "cli-state");
  const folder = join(root, "evidence");
  mkdirSync(folder);
  writeFileSync(join(folder, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0x86, 0, 0, 3, 0x4c]));
  const item = { title: "Save", steps: ["Press Save"], expected: "A toast", status: "seen", seen: "The toast", media: [{ file: "shot.png" }] };
  writeFileSync(join(folder, "evidence.json"), JSON.stringify({ title: "Run", items: [item, { title: "Reset", expected: "0", status: "not-run", reason: "no clock" }] }));
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } });
  const plain = run(["build", join(folder, "evidence.json"), "--lang", "en"]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(appRunFor(worktree, appRunsDir(state)), null);
  const built = run(["build", join(folder, "evidence.json"), "--lang", "en", "--repo", worktree]);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /recorded for fix\/a@[0-9a-f]{8}/);
  const record = appRunFor(worktree, appRunsDir(state));
  assert.deepEqual([record.outcome, record.seen, record.notRun, record.report], ["seen", 1, 1, join(folder, "evidence.html")]);
  assert.equal(record.reportSha256, createHash("sha256").update(readFileSync(record.report)).digest("hex"));
  assert.equal(JSON.parse(run(["status", "--repo", worktree]).stdout).integrity, "verified");
  assert.equal(run(["build", join(folder, "evidence.json"), "--lang", "en", "--repo", root]).status, 1);
});

test("evidence.mjs build --repo writes no record while an item failed, and says so", () => {
  const { root, worktree } = repo();
  const state = join(root, "cli-state");
  const folder = join(root, "evidence");
  mkdirSync(folder);
  writeFileSync(join(folder, "shot.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0x86, 0, 0, 3, 0x4c]));
  const item = (status) => ({ title: "Save", steps: ["Press Save"], expected: "A toast", status, seen: "No toast", media: [{ file: "shot.png", ...(status === "fail" ? { marks: [{ x: 10, y: 10, width: 100, height: 30, label: "no toast here" }] } : {}) }] });
  writeFileSync(join(folder, "evidence.json"), JSON.stringify({ title: "Run", items: [item("seen"), item("fail")] }));
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } });
  const built = run(["build", join(folder, "evidence.json"), "--lang", "en", "--repo", worktree]);
  assert.equal(built.status, 0, built.stderr);
  assert.match(built.stdout, /2 item\(s\), 1 seen, 0 not run, 1 failed/);
  assert.match(built.stdout, /no app-run record written: 1 item\(s\) failed/);
  assert.equal(appRunFor(worktree, appRunsDir(state)), null);
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0x86, 0, 0, 3, 0x4c]);

function manifest(root, status) {
  const folder = join(root, `evidence-${status}`);
  mkdirSync(folder);
  writeFileSync(join(folder, "shot.png"), PNG);
  writeFileSync(join(folder, "evidence.json"), JSON.stringify({ title: "Run", items: [{ title: "Save", steps: ["Press Save"], expected: "A toast", status, seen: "What the screen showed", media: [{ file: "shot.png" }] }] }));
  return join(folder, "evidence.json");
}

test("a run with a failed item removes the branch's earlier record, so opening the PR asks again until a run passes", () => {
  const { root, worktree, runs, create } = repo();
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: join(root, "state") } });
  recordAppRun(worktree, { outcome: "seen", seen: 1, notRun: 0 }, { runs });
  commitFile(worktree, "src/b.ts", "export const b = 2;\n");
  assert.equal(create(worktree).allow, true);
  const failing = run(["build", manifest(root, "fail"), "--lang", "en", "--repo", worktree]);
  assert.equal(failing.status, 0, failing.stderr);
  assert.match(failing.stdout, /no app-run record written: 1 item\(s\) failed, so the fix gets its own run; the earlier record for fix\/a is removed/);
  assert.equal(create(worktree).ask, true);
  commitFile(worktree, "src/c.ts", "export const c = 3;\n");
  assert.equal(create(worktree).ask, true);
  const passing = run(["build", manifest(root, "seen"), "--lang", "en", "--repo", worktree]);
  assert.equal(passing.status, 0, passing.stderr);
  assert.equal(create(worktree).allow, true);
});

test("a checkout at a commit with no branch keeps no record, and build and none say so without failing", () => {
  const { root, main } = repo();
  const state = join(root, "state");
  const detached = join(root, "wt-commit");
  git(main, "worktree", "add", "-q", "--detach", detached, "fix/a");
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } });
  for (const args of [
    ["build", manifest(root, "seen"), "--lang", "en", "--repo", detached],
    ["none", "--repo", detached, "--reason", "types only"],
  ]) {
    const result = run(args);
    assert.equal(result.status, 0, `${args[0]}: ${result.stderr}`);
    assert.match(result.stdout, /no app-run record kept: \S+ is at commit [0-9a-f]{8} with no branch; the record of a branch that holds this commit is left as it is/, args[0]);
  }
  assert.equal(existsSync(appRunsDir(state)), false);
});
