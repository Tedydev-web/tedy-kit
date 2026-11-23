import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { reviewerVerdict } from "../gates/reviewer-gate.mjs";
import { FORMS, PUSH } from "./shell-oracle-forms-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const KNOWN_GIT_LEAKS = [`<<EOF ${PUSH}\nx\nEOF`, `2>&1 <<EOF ${PUSH}\nx\nEOF`, `cat <<EOF\nx\nEOF\n<<E2 ${PUSH}\ny\nE2`];
const WRITE = "rm x";
const base = tempDir("tedy-shell-oracle-");
const bin = join(base, "bin");
const cwd = join(base, "cwd");
const marker = join(base, "ran");
const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: cwd, GIT_CEILING_DIRECTORIES: base };

mkdirSync(bin);
for (const name of ["git", "gh"]) {
  writeFileSync(join(bin, name), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, name), 0o755);
}

const hasZsh = spawnSync("zsh", ["-f", "-c", "exit 0"], { stdio: "ignore", timeout: 5000, env }).status === 0;
const SHELLS = [
  (form) => ["bash", ["--norc", "--noprofile", "-c", form], {}],
  ...(hasZsh
    ? [
        (form) => ["zsh", ["-f", "-c", form], {}],
        (form) => ["zsh", ["-f", "-o", "extendedglob", "-c", form], {}],
        (form) => ["zsh", ["-f", "-o", "extendedglob", "-c", 'eval "$FORM"'], { FORM: form }],
      ]
    : []),
];

function ran(shell, form) {
  rmSync(cwd, { recursive: true, force: true });
  rmSync(marker, { force: true });
  mkdirSync(cwd);
  const [program, args, extra] = shell(form);
  const result = spawnSync(program, args, { cwd, stdio: "ignore", timeout: 5000, env: { ...env, ...extra } });
  assert.equal(result.error, undefined, `${program} failed to run or timed out on ${JSON.stringify(form)}`);
  return existsSync(marker);
}

test("the gates under test hold a bare push and a bare write and allow a plain read", () => {
  assert.notEqual(evaluate(PUSH, base).allow, true);
  assert.notEqual(reviewerVerdict(WRITE, base).decision, "allow");
  assert.equal(reviewerVerdict("git status", base).decision, "allow");
});

test("no command form runs in a real shell while a gate allows it, except the three known heredoc forms of the git gate", () => {
  assert.equal(FORMS.length, 213);
  const gitLeaks = [];
  const reviewerLeaks = [];
  for (const form of FORMS) {
    const shellText = form.replaceAll(PUSH, `touch ${marker}`);
    assert.doesNotMatch(shellText, /\bgit\s+push\b|\bgh\s/);
    if (!SHELLS.some((shell) => ran(shell, shellText))) continue;
    if (evaluate(form, base).allow) gitLeaks.push(form);
    if (reviewerVerdict(form.replaceAll(PUSH, WRITE), base).decision === "allow") reviewerLeaks.push(form);
  }
  assert.deepEqual(gitLeaks, KNOWN_GIT_LEAKS);
  assert.deepEqual(reviewerLeaks, []);
});

test("the same forms carrying an unnamed stash or a worktree prune are held wherever a shell runs them, except the same three heredoc forms", () => {
  const running = FORMS.filter((form) => SHELLS.some((shell) => ran(shell, form.replaceAll(PUSH, `touch ${marker}`))));
  for (const local of ["git stash", "git worktree prune"]) {
    assert.notEqual(evaluate(local, base).allow, true);
    assert.deepEqual(
      running.filter((form) => evaluate(form.replaceAll(PUSH, local), base).allow),
      KNOWN_GIT_LEAKS,
      local,
    );
  }
});

test("the same forms carrying a feature-branch push are held when its commits add a secret-looking value, except the same three heredoc forms", () => {
  const FEATURE = "git push origin feat";
  const remote = join(base, "secret-remote.git");
  const work = join(base, "secret-work");
  const git = (...args) => assert.equal(spawnSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" }).status, 0, args.join(" "));
  const commit = (name, text) => {
    writeFileSync(join(work, name), text);
    git("-C", work, "add", "-A");
    git("-C", work, "commit", "-qm", name);
  };
  git("init", "-q", "--bare", "-b", "feat", remote);
  git("clone", "-q", remote, work);
  commit("a.txt", "a\n");
  git("-C", work, "push", "-q", "-u", "origin", "feat");
  assert.equal(evaluate(FEATURE, work).allow, true);
  commit("config.js", `const token = "${"ghp" + "_" + "A1b2C3d4E5".repeat(3)}";\n`);
  assert.equal(evaluate(FEATURE, work).ask, true);
  const running = FORMS.filter((form) => SHELLS.some((shell) => ran(shell, form.replaceAll(PUSH, `touch ${marker}`))));
  assert.deepEqual(
    running.filter((form) => evaluate(form.replaceAll(PUSH, FEATURE), work).allow),
    KNOWN_GIT_LEAKS,
  );
});
