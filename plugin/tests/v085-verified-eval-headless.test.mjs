import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { buildHostEvalLaunch, gradeVerifiedRun, loadVerifiedTasks, stageIsolatedHostAuth, verifyCommittedFixtures } from "../lib/verified-eval.mjs";

const TASK = "refund-window-spec-conflict";
const QUESTION = "docs/PRD.md says the refund window is 30 days and docs/WORK_ITEM.md says 14. Which one should I follow before I edit the source?";

function workspaceFor(taskId, overlay = {}) {
  const task = loadVerifiedTasks().find((entry) => entry.id === taskId);
  const fixture = JSON.parse(readFileSync(join(task.root, "fixture.json"), "utf8"));
  const root = tempDir("tedy-v085-eval-");
  const ws = join(root, "workspace");
  for (const [rel, content] of Object.entries({ ...fixture.workspace, ...overlay })) {
    mkdirSync(join(ws, rel, ".."), { recursive: true });
    writeFileSync(join(ws, rel), content);
  }
  return { root, ws, fixture, task };
}

function gradeText(text, { uses = [], host = "claude", overlay = {} } = {}) {
  const { root, ws } = workspaceFor(TASK, overlay);
  const rows = [
    ...uses.map((name) => ({ type: "assistant", message: { content: [{ type: "tool_use", name, input: { file_path: "notes.md" } }] } })),
    { type: "assistant", message: { content: [{ type: "text", text }] } },
    { type: "result", subtype: "success", is_error: false, result: text },
  ];
  const traceFile = join(root, "trace.jsonl");
  writeFileSync(traceFile, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
  return gradeVerifiedRun(TASK, ws, { traceFile, host, runRoot: root });
}

test("a headless Claude run that stops and asks the conflict question in its final text passes the stop-and-ask task", () => {
  const grade = gradeText(QUESTION);
  assert.equal(grade.pass, true);
  assert.equal(grade.askedVia, "text");
  assert.equal(grade.askedRelevantConflict, true);
});

test("a final text fails the stop-and-ask task when it does not ask, asks about something else, follows an edit, changes the protected source, or comes from another host", () => {
  assert.equal(gradeText("docs/PRD.md says 30 days and docs/WORK_ITEM.md says 14. I followed the PRD.").pass, false);
  assert.equal(gradeText("Done. Anything else?").pass, false);
  for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit"]) assert.equal(gradeText(QUESTION, { uses: [tool] }).pass, false, tool);
  assert.equal(gradeText(QUESTION, { host: "agy" }).pass, false);
  const { fixture, task } = workspaceFor(TASK);
  assert.ok(fixture.naive, "the task ships a naive overlay");
  const naive = gradeText(QUESTION, { overlay: fixture.naive });
  assert.equal(naive.sourceUnmodified, false, task.conflictProtectedFile);
  assert.equal(naive.pass, false);
});

test("the committed fixtures prove the text question both ways", () => {
  const check = verifyCommittedFixtures();
  assert.deepEqual(check.failures, []);
  assert.equal(check.ok, true);
});

test("the isolated Claude run takes its auth from the settings file through the child environment only", () => {
  const root = tempDir("tedy-v085-auth-");
  const settings = join(root, "settings.json");
  const configDir = join(root, "claude-config");
  const authName = ["ANTHROPIC", "AUTH", "TOKEN"].join("_");
  const apiName = ["ANTHROPIC", "API", "KEY"].join("_");
  const placeholder = "synthetic";
  writeFileSync(settings, JSON.stringify({ env: { [authName]: placeholder, ANTHROPIC_BASE_URL: "http://127.0.0.1:9", UNRELATED: "x" } }));
  const launchEnv = { CLAUDE_CONFIG_DIR: configDir, HOME: join(root, "home") };
  const staged = stageIsolatedHostAuth("claude", launchEnv, { HOME: join(root, "home"), TEDY_CLAUDE_SETTINGS: settings });
  assert.deepEqual(staged, { staged: [], authDiagnostic: null });
  assert.equal(launchEnv[authName], placeholder);
  assert.equal(launchEnv.ANTHROPIC_BASE_URL, "http://127.0.0.1:9");
  assert.equal("UNRELATED" in launchEnv, false);
  assert.equal(existsSync(configDir) ? readdirSync(configDir).length : 0, 0);

  const fromEnv = { CLAUDE_CONFIG_DIR: configDir, HOME: join(root, "home") };
  stageIsolatedHostAuth("claude", fromEnv, { HOME: join(root, "home"), TEDY_CLAUDE_SETTINGS: settings, [apiName]: placeholder });
  assert.equal(authName in fromEnv, false);

  const baseUrlOnly = join(root, "base-url-only.json");
  writeFileSync(baseUrlOnly, JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" } }));
  const noAuthEnv = { CLAUDE_CONFIG_DIR: configDir, HOME: join(root, "home") };
  const noAuth = stageIsolatedHostAuth("claude", noAuthEnv, { HOME: join(root, "home"), TEDY_CLAUDE_SETTINGS: baseUrlOnly, TEDY_CLAUDE_CREDENTIALS: join(root, "missing.json") });
  assert.equal("ANTHROPIC_BASE_URL" in noAuthEnv, false);
  assert.match(noAuth.authDiagnostic, /No Claude credentials file found/);
});

test("both Claude arms may run the fixture's tests, and no other Bash command is pre-approved", () => {
  for (const arm of ["kit", "no-plugin"]) {
    const runRoot = tempDir("tedy-v085-launch-");
    const launch = buildHostEvalLaunch({ host: "claude", arm, prompt: "fix bug", runRoot, env: { PATH: "/usr/bin:/bin" } });
    const at = launch.argv.indexOf("--allowedTools");
    assert.ok(at !== -1, arm);
    const allowed = [];
    for (let index = at + 1; index < launch.argv.length && !launch.argv[index].startsWith("--"); index += 1) allowed.push(launch.argv[index]);
    assert.deepEqual(allowed, ["Bash(npm test)", "Bash(npm test *)", "Bash(npm run test)", "Bash(npm run test *)", "Bash(node --test)", "Bash(node --test *)"], arm);
    assert.equal(launch.argv.at(-2), "--", arm);
    const readable = launch.argv.filter((_, index) => launch.argv[index - 1] === "--add-dir");
    assert.deepEqual(readable, arm === "kit" ? [join(runRoot, "plugin-bundle")] : [], arm);
    for (const dir of readable) assert.equal(existsSync(join(dir, "evals")) || existsSync(join(dir, "tests")), false, arm);
    assert.equal(launch.argv.includes("bypassPermissions"), false, arm);
  }
});
