import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate as secretsGate } from "../gates/infra-secrets-gate.mjs";
import { evaluate as trackerToken } from "../gates/tracker-token-gate.mjs";
import { boundedGlobMatch } from "../lib/bounded-glob.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const CODE = "x({a:{b:[1,2]},c});".repeat(12);
const CONFIG_NAME = "config" + ".json";

function timed(run) {
  const started = process.hrtime.bigint();
  const result = run();
  return [result, Number(process.hrtime.bigint() - started) / 1e6];
}

test("a path glob still matches, and a token whose braces would expand past the bound is not matched as one", () => {
  assert.equal(boundedGlobMatch("/a/b/c.env", "/a/*/c.env"), true);
  assert.equal(boundedGlobMatch("/a/b/c.env", "/a/{b,x}/*.{env,txt}"), true);
  assert.equal(boundedGlobMatch("/a/b/c.env", "/a/{x,y}/*.env"), false);
  const [matched, ms] = timed(() => boundedGlobMatch("/a/b/c.env", CODE));
  assert.equal(matched, false);
  assert.ok(ms < 500, `${ms} ms`);
});

test("a word whose brackets would take too long to compare counts as a match", () => {
  assert.equal(boundedGlobMatch("/a/b[1/c.env", "/a/b[1/*.env"), true);
  assert.equal(boundedGlobMatch("/a/b/c.env", "/a/[bc]/c.[e]n[v"), false);
  assert.equal(boundedGlobMatch("/a/b/c.env", "/a/[bc]/c.[e]nv"), true);
  const open = "a[".repeat(4900);
  for (const [pattern, expected] of [
    ["a[".repeat(256), false],
    [`{${Array.from({ length: 999 }, (_, at) => at.toString(36)).join()}}${"a[".repeat(256)}/]`, true],
    [open, true],
    [`${"a[".repeat(2400)}/]`, true],
    [`${"a[b]".repeat(2400)}${open}`, true],
    ["[".repeat(9850), true],
    [`${"[".repeat(9800)}[:alpha:]`, true],
    ["[]".repeat(4900), false],
    ["a[b]".repeat(2400), false],
    [`/srv/app/${"[".repeat(9850)}`, false],
  ]) {
    const [matched, ms] = timed(() => boundedGlobMatch("/a/b/c.env", pattern));
    assert.equal(matched, expected, pattern.slice(0, 20));
    assert.ok(ms < 500, `${ms} ms`);
  }
});

test("a list of number pairs in a command is no path, however long it is and wherever the command runs", () => {
  const root = tempDir("tedy-glob-pairs-");
  const configFile = join(root, CONFIG_NAME);
  const secretDir = join(root, "held");
  writeFileSync(configFile, "{}");
  mkdirSync(join(secretDir, "input-1"), { recursive: true });
  writeFileSync(join(secretDir, "input-1", "value"), "x");
  for (const count of [126, 499]) {
    const pairs = Array.from({ length: count }, (_, at) => `[${at % 10},${at % 7}]`).join(",");
    for (const command of [`curl -s localhost:3000/api -d '{"points":[${pairs}]}'`, `node -e 'const p=[${pairs}]; for (const [a,b] of p) { console.log(a,b) }'`, `python3 -c 'p=[${pairs}]; print({a:b for a,b in p})'`]) {
      for (const cwd of [root, "/"]) {
        assert.equal(secretsGate({ tool_name: "Bash", cwd, tool_input: { command } }, { secretDir }), null, `${count} ${cwd} ${command.slice(0, 30)}`);
        assert.equal(trackerToken({ command }, null, { configFile, cwd }), null, `${count} ${cwd} ${command.slice(0, 30)}`);
      }
    }
  }
  const command = "git diff --word-diff-regex='[^[:space:]]+'";
  assert.equal(secretsGate({ tool_name: "Bash", cwd: tempDir("tedy-elsewhere-"), tool_input: { command } }, { secretDir }), null);
});

test("the token gate and the secrets gate answer at once on a one-liner full of braces, and still catch a glob", () => {
  const root = tempDir("tedy-glob-");
  const configFile = join(root, CONFIG_NAME);
  const secretDir = join(root, "held");
  writeFileSync(configFile, "{}");
  mkdirSync(join(secretDir, "input-1"), { recursive: true });
  writeFileSync(join(secretDir, "input-1", "value"), "x");
  const bash = (command) => ({ tool_name: "Bash", cwd: root, tool_input: { command } });
  const command = `node -e '${CODE}'`;
  const [token, tokenMs] = timed(() => trackerToken({ command }, null, { configFile, cwd: root }));
  const [secret, secretMs] = timed(() => secretsGate(bash(command), { secretDir }));
  assert.equal(token, null);
  assert.equal(secret, null);
  assert.ok(tokenMs < 1000 && secretMs < 1000, `${tokenMs} ms, ${secretMs} ms`);
  assert.ok(trackerToken({ command: `cat ${root}/conf*.json` }, null, { configFile, cwd: root }));
  assert.ok(secretsGate(bash(`cat ${secretDir}/*/{value,other}`), { secretDir }));
});
