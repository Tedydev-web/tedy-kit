import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { weakenedTests } from "../lib/weakened-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/weakened-tests.mjs", import.meta.url));
const testFile = (name) => `${Array.from({ length: 12 }, (_, i) => `const ${name}${i} = "${name} fixture line ${i}";`).join("\n")}\ntest("${name}", () => {\n  assert.equal(1, 1);\n  expect(2).toBe(2);\n});\n`;
const fewer = (text) => text.replace("  expect(2).toBe(2);\n", "");
const skipped = (text, marker) => text.replace(/^test\(/m, `test.${marker}(`);

function workRepo() {
  const repo = tempDir("tedy-weakened-tests-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  const write = (path, text) => writeFileSync(join(repo, path), text);
  const commit = (message) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "test"));
  mkdirSync(join(repo, "src"));
  for (const name of ["fewer", "skipped", "deleted", "moved", "kept", "renamed", "reworded", "later"]) write(`test/${name}.test.js`, testFile(name));
  write("src/sum.js", "module.exports = 1;\n");
  commit("base");
  git("checkout", "-q", "-b", "work");
  return { repo, git, write, commit };
}

test("weakenedTests lists each test file the branch deleted, moved out, stripped of assertions or newly skipped, and nothing else", () => {
  const { repo, git, write, commit } = workRepo();
  write("test/fewer.test.js", fewer(testFile("fewer")));
  write("test/skipped.test.js", skipped(testFile("skipped"), "skip"));
  rmSync(join(repo, "test/deleted.test.js"));
  mkdirSync(join(repo, "fixtures"));
  git("mv", "test/moved.test.js", "fixtures/moved.js");
  git("mv", "test/renamed.test.js", "test/renamed-again.test.js");
  write("test/reworded.test.js", testFile("reworded").replace('test("reworded"', 'test("reworded adds two numbers"'));
  write("test/added.test.js", testFile("added"));
  write("test/focused.test.js", skipped(testFile("focused"), "only"));
  write("src/sum.js", "module.exports = 2;\n");
  commit("work");
  git("checkout", "-q", "main");
  rmSync(join(repo, "test/later.test.js"));
  commit("main moves on");
  git("checkout", "-q", "work");

  const found = weakenedTests(repo, "main").sort((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(found, [
    { path: "test/deleted.test.js", reasons: ["deleted"] },
    { path: "test/fewer.test.js", reasons: ["fewer assertions"] },
    { path: "test/focused.test.js", reasons: ["new skip, only or todo"] },
    { path: "test/moved.test.js", reasons: ["moved out of the test paths"] },
    { path: "test/skipped.test.js", reasons: ["new skip, only or todo"] }
  ]);
});

test("the script prints one line per weakened test file and exits 1, says so and exits 0 when there is none, and exits 2 on a bad base", () => {
  const { repo, write, commit } = workRepo();
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: "utf8" });

  write("src/sum.js", "module.exports = 2;\n");
  commit("clean work");
  const clean = run("--base", "main");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(clean.stdout, "No weakened tests since the integration base.\n");

  write("test/fewer.test.js", skipped(fewer(testFile("fewer")), "skip"));
  commit("weakening work");
  const weak = run("--base", "main");
  assert.equal(weak.status, 1, weak.stderr);
  assert.equal(weak.stdout, "test/fewer.test.js: fewer assertions, new skip, only or todo\n");

  const bad = run("--base", "no-such-branch");
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /^weakened-tests: .*no-such-branch/m);

  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: weakened-tests\.mjs --base <integration branch>/);
});
