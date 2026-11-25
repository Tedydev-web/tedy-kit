import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commandTokens, testExitVerdict } from "../gates/git-gate.mjs";
import { isTestRun, maskedTestRun, testExitReason } from "../lib/test-exit-status.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const GATE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "../gates/git-gate.mjs");
const found = (command) => maskedTestRun(command, commandTokens);

function hook(command) {
  const settings = join(tempDir("tedy-settings-"), "settings.json");
  writeFileSync(settings, JSON.stringify({ permissions: { ask: [] } }));
  const state = tempDir("tedy-state-");
  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: settings, TEDY_PROFILE_DIR: profileWith({ gates: {} }) };
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: "/tmp" }), encoding: "utf8", env });
  return { output: out ? JSON.parse(out).hookSpecificOutput : null, state };
}

test("a test run whose pipeline ends in tail or head is found", () => {
  for (const command of [
    "npm test 2>&1 | tail -25",
    "cd app && timeout 580 npm test 2>&1 | grep -E '^ℹ (pass|fail)' | head -5",
    "CI=1 pnpm --filter @app/core test 2>&1 | tail -n 40",
    "node --test plugin/tests/a.test.mjs 2>&1 | rg '^ℹ (pass|fail)|^✖' | head",
    "npx vitest run src/a.test.ts | tail -20",
    "yarn test:unit | head -50",
    "npm run test -- --coverage |& tail -5",
    "python3 -m pytest tests -q | tail -3",
    "cargo test 2>&1 | tail -15 && git status",
  ]) assert.ok(found(command), command);
});

test("commands that are not a test run feeding tail or head pass", () => {
  for (const command of [
    "rg -n 'vitest|jest' package.json | head",
    "git log --oneline | grep 'npm test' | tail -3",
    "echo 'npm test | tail' | head -1",
    "npm test",
    "npm test > /tmp/test.log 2>&1; echo \"exit=$?\"; tail -n 40 /tmp/test.log",
    "npm test 2>&1 | tee /tmp/test.log",
    "npm run build 2>&1 | tail -5",
    "cat /tmp/vitest.txt | head -20",
    "(npm test; echo \"exit=$?\") 2>&1 | tail -20",
  ]) assert.equal(found(command), null, command);
});

test("pipefail set earlier in the command, or a later read of PIPESTATUS, lets the pipeline through", () => {
  for (const command of [
    "set -o pipefail; npm test 2>&1 | tail -25",
    "set -euo pipefail && node --test a.test.mjs | tail -5",
    "setopt pipefail; npm test | tail -5",
    "npm test 2>&1 | tail -25; echo \"exit=${PIPESTATUS[0]}\"",
    "npm test 2>&1 | tail -25; echo $pipestatus[1]",
  ]) assert.equal(found(command), null, command);
  assert.ok(found("set +o pipefail; npm test | tail -5"));
  assert.ok(found("npm test | tail -5; set -o pipefail"));
});

test("the runner list reads the program in argv position", () => {
  const yes = [["npm", "test"], ["npm", "t"], ["pnpm", "--filter", "x", "test"], ["yarn", "workspace", "app", "test:e2e"], ["bun", "x", "vitest"], ["pnpm", "exec", "jest"], ["npx", "--no-install", "vitest", "run"], ["npx", "playwright", "test"], ["node", "--test", "a.mjs"], ["go", "test", "./..."], ["forge", "test", "-vv"], ["cargo", "nextest", "run"], ["nx", "run", "app:test"], ["turbo", "run", "test"], ["make", "test"], ["pytest", "-q"]];
  const no = [["npm", "run", "build"], ["npm", "install", "jest"], ["npx", "prettier", "--check", "test"], ["node", "script.mjs"], ["go", "build"], ["cargo", "build"], ["rg", "jest"], ["nx", "build", "app"], ["playwright", "install"]];
  for (const tokens of yes) assert.equal(isTestRun(tokens), true, tokens.join(" "));
  for (const tokens of no) assert.equal(isTestRun(tokens), false, tokens.join(" "));
});

test("the reason offers pipefail only when every later stage is tail, and each offered form passes the check", () => {
  const tailOnly = testExitReason(found("npm test 2>&1 | tail -25"));
  assert.match(tailOnly, /^tedy gate \(test-exit-status\): `npm test 2>&1 \| tail -25` ends in tail/);
  assert.match(tailOnly, /Put `set -o pipefail;` in front/);
  for (const command of ["npm test 2>&1 | head -20", "npm test 2>&1 | rg fail | tail -5"]) {
    const reason = testExitReason(found(command));
    assert.match(reason, /would not help/);
    assert.doesNotMatch(reason, /Put `set -o pipefail;`/);
  }
  assert.equal(found("set -o pipefail; npm test 2>&1 | tail -25"), null);
  assert.equal(found('npm test > /tmp/test.log 2>&1; echo "exit=$?"; tail -n 40 /tmp/test.log'), null);
});

test("the gate denies the masked run, logs it, and lets both offered forms run", () => {
  const denied = hook("npm test 2>&1 | grep -E '^ℹ' | head -5");
  assert.equal(denied.output.permissionDecision, "deny");
  assert.match(denied.output.permissionDecisionReason, /^tedy gate \(test-exit-status\)/);
  const row = readFileSync(join(denied.state, "gate-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).at(-1);
  assert.equal(row.hook, "git-gate");
  assert.equal(row.decision, "deny");
  assert.match(row.reason, /^tedy gate \(test-exit-status\)/);
  assert.equal(hook("set -o pipefail; npm test 2>&1 | tail -25").output, null);
  assert.equal(hook('npm test > /tmp/test.log 2>&1; echo "exit=$?"; tail -n 40 /tmp/test.log').output, null);
  assert.equal(hook("rg -n jest package.json | head").output, null);
});

test("a failure inside the check passes the command instead of asking", () => {
  assert.equal(testExitVerdict("npm test | tail", () => {
    throw new Error("boom");
  }), null);
  assert.match(testExitVerdict("npm test | tail").reason, /test-exit-status/);
});
