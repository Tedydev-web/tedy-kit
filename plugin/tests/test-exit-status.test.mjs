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

test("a test run piped into tail or head is not refused", () => {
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
    "set +o pipefail; npm test | tail -5",
    "npm test | tail -5; set -o pipefail",
    "set -o pipefail; npm test 2>&1 | tail -25",
    "npm test 2>&1 | tail -25; echo \"exit=${PIPESTATUS[0]}\"",
    "npm test",
    "npm test > /tmp/test.log 2>&1; echo \"exit=$?\"; tail -n 40 /tmp/test.log",
    "npm test 2>&1 | tee /tmp/test.log",
    "rg -n 'vitest|jest' package.json | head",
    "echo 'npm test | tail' | head -1",
  ]) assert.equal(found(command), null, command);
});

test("a test run that passes with no tests is found, piped or not", () => {
  for (const [command, flag] of [
    ["npx vitest run --passWithNoTests", "--passWithNoTests"],
    ["jest --allowNoTests", "--allowNoTests"],
    ["pnpm --filter @app/core test -- --passWithNoTests", "--passWithNoTests"],
    ["npx jest --pass-with-no-tests=true", "--pass-with-no-tests=true"],
    ["set -o pipefail; npx vitest run --passWithNoTests | tail -5", "--passWithNoTests"],
    ["cd app && timeout 580 npx jest --passWithNoTests 2>&1 | tail -20", "--passWithNoTests"],
    ["npm test && npx jest --passWithNoTests", "--passWithNoTests"],
    ["CI=1 npx jest --passWithNoTests", "--passWithNoTests"],
    ["jest --PASSWITHNOTESTS", "--PASSWITHNOTESTS"],
  ]) {
    const item = found(command);
    assert.equal(item?.kind, "pass-with-no-tests", command);
    assert.equal(item.flag, flag, command);
    const reason = testExitReason(item);
    assert.match(reason, /^tedy gate \(test-exit-status\): /, command);
    assert.ok(reason.includes(`without \`${flag}\``), command);
  }
});

test("the no-tests flag set to false, or on a command that is not a test run, passes", () => {
  for (const command of [
    "npx vitest run --passWithNoTests=false",
    "npm run build -- --passWithNoTests",
    "rg -n -- '--passWithNoTests' package.json | head",
    "echo 'jest --passWithNoTests'",
    "npm test # --passWithNoTests",
  ]) assert.equal(found(command), null, command);
});

test("the runner list reads the program in argv position", () => {
  const yes = [["npm", "test"], ["npm", "t"], ["pnpm", "--filter", "x", "test"], ["yarn", "workspace", "app", "test:e2e"], ["bun", "x", "vitest"], ["pnpm", "exec", "jest"], ["npx", "--no-install", "vitest", "run"], ["npx", "playwright", "test"], ["node", "--test", "a.mjs"], ["go", "test", "./..."], ["forge", "test", "-vv"], ["cargo", "nextest", "run"], ["nx", "run", "app:test"], ["turbo", "run", "test"], ["make", "test"], ["pytest", "-q"]];
  const no = [["npm", "run", "build"], ["npm", "install", "jest"], ["npx", "prettier", "--check", "test"], ["node", "script.mjs"], ["go", "build"], ["cargo", "build"], ["rg", "jest"], ["nx", "build", "app"], ["playwright", "install"]];
  for (const tokens of yes) assert.equal(isTestRun(tokens), true, tokens.join(" "));
  for (const tokens of no) assert.equal(isTestRun(tokens), false, tokens.join(" "));
});

test("the gate denies the no-tests run, logs it, and lets a piped test run through", () => {
  const denied = hook("npx vitest run --passWithNoTests 2>&1 | tail -5");
  assert.equal(denied.output.permissionDecision, "deny");
  assert.match(denied.output.permissionDecisionReason, /^tedy gate \(test-exit-status\)/);
  assert.match(denied.output.permissionDecisionReason, /--passWithNoTests/);
  const row = readFileSync(join(denied.state, "gate-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line)).at(-1);
  assert.equal(row.hook, "git-gate");
  assert.equal(row.decision, "deny");
  assert.match(row.reason, /^tedy gate \(test-exit-status\)/);
  assert.equal(hook("npm test 2>&1 | tail -25").output, null);
  assert.equal(hook("npm test 2>&1 | grep -E '^ℹ' | head -5").output, null);
  assert.equal(hook("npx vitest run").output, null);
  assert.equal(hook("rg -n jest package.json | head").output, null);
});

test("a failure inside the check passes the command instead of asking", () => {
  assert.equal(testExitVerdict("jest --allowNoTests", () => {
    throw new Error("boom");
  }), null);
  assert.match(testExitVerdict("jest --allowNoTests").reason, /test-exit-status/);
  assert.equal(testExitVerdict("npm test | tail"), null);
});
