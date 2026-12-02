import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { GIT_ENV, depsHash, git, sandboxed } from "./eval-sandbox.mjs";

export const SPEC_FIELDS = ["id", "repo", "base", "fix", "branch", "role", "domain", "prompt", "install_cmd", "test_cmd", "hidden_cmd", "test_marker", "hidden_tests", "allowed_paths", "frozen_files", "bash_allow"];
const AGENT_FILES = new Set([".claude", "CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"]);

function strip(root, dir = root, found = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (AGENT_FILES.has(name)) {
      rmSync(path, { recursive: true, force: true });
      found.push(relative(root, path));
    } else if (name !== "node_modules" && lstatSync(path).isDirectory()) strip(root, path, found);
  }
  return found;
}

export function freezeTask(spec, { stateDir, realHome, evalRoot = "/var/tmp/tedy-eval" }) {
  const missing = SPEC_FIELDS.filter((field) => spec[field] === undefined);
  if (missing.length) throw new Error(`task spec misses ${missing.join(", ")}`);
  const dir = join(stateDir, "dev-eval", "tasks", spec.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, "hidden"), { recursive: true });
  mkdirSync(evalRoot, { recursive: true, mode: 0o700 });
  const src = mkdtempSync(join(evalRoot, `freeze-${spec.id}-`));
  try {
    git(spec.repo, ["archive", "-o", join(src, "base.tar"), spec.base]);
    execFileSync("tar", ["-xf", "base.tar"], { cwd: src });
    rmSync(join(src, "base.tar"));
    const stripped = strip(src);
    for (const path of spec.hidden_tests) {
      mkdirSync(dirname(join(dir, "hidden", path)), { recursive: true });
      writeFileSync(join(dir, "hidden", path), git(spec.repo, ["show", `${spec.fix}:${path}`]));
    }
    git(src, ["init", "-q", "-b", "main"]);
    git(src, ["config", "user.name", "Eval Agent"]);
    git(src, ["config", "user.email", "eval@example.com"]);
    git(src, ["add", "-A"]);
    git(src, ["commit", "-q", "-m", "task base"]);
    const frozenCommit = git(src, ["rev-parse", "HEAD"]).trim();
    execFileSync("sh", ["-c", spec.install_cmd], { cwd: src, stdio: "ignore", env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: "C.UTF-8", ...GIT_ENV } });
    const depsHashValue = depsHash(src);
    execFileSync("tar", ["-cf", join(dir, "workspace.tar"), "-C", src, "."]);
    const box = { realHome, writable: src };
    const suitePasses = [1, 2, 3].filter(() => sandboxed(spec.test_cmd, src, box).status === 0).length;
    for (const path of spec.hidden_tests) execFileSync("cp", [join(dir, "hidden", path), join(src, path)]);
    const hiddenFails = sandboxed(spec.hidden_cmd, src, box).status !== 0;
    if (suitePasses < 3 || !hiddenFails) throw new Error(`task ${spec.id} fails its base checks: suite passed ${suitePasses} of 3, hidden tests ${hiddenFails ? "fail" : "pass"} on the base`);
    const patch = join(src, ".git", "fix.patch");
    git(spec.repo, ["diff", "--binary", "--no-ext-diff", `--output=${patch}`, spec.base, spec.fix, "--", ".", ...[...stripped, ...spec.hidden_tests].map((path) => `:(exclude,literal)${path}`)]);
    git(src, ["apply", "--allow-empty", patch]);
    const fixSuite = sandboxed(spec.test_cmd, src, box).status === 0;
    const fixHidden = sandboxed(spec.hidden_cmd, src, box).status === 0;
    if (!fixSuite || !fixHidden) throw new Error(`task ${spec.id} fails on its reference fix: suite ${fixSuite ? "passes" : "fails"}, hidden tests ${fixHidden ? "pass" : "fail"}`);
    const task = { ...spec, frozen_commit: frozenCommit, deps_hash: depsHashValue, stripped, base_checks: { suite_passes: suitePasses, hidden_fails: hiddenFails, fix_passes: true }, frozen_at: new Date().toISOString(), accepted_by_user: null };
    writeFileSync(join(dir, "task.json"), `${JSON.stringify(task, null, 2)}\n`);
    return task;
  } finally {
    rmSync(src, { recursive: true, force: true });
  }
}
