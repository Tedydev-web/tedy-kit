import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { assertEffort, assertFullModel, containedSettings } from "../lib/eval-containment.mjs";
import { buildHostEvalLaunch, gradeVerifiedRun, inspectTraceFidelity, loadVerifiedTasks, runVerifiedTask } from "../lib/verified-eval.mjs";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const MAIN = "claude-opus-5-5[1m]";
const SUB = "claude-sonnet-5-5[1m]";
const init = (extra = {}) => ({ type: "system", subtype: "init", model: "claude-opus-5-5", permissionMode: "bypassPermissions", sandbox_enabled: true, ...extra });
const said = (model, extra = {}) => ({ type: "assistant", message: { model, content: [{ type: "text", text: "ok" }] }, ...extra });
const done = (extra = {}) => ({ type: "result", subtype: "success", is_error: false, ...extra });
const lines = (rows) => rows.map((row) => JSON.stringify(row)).join("\n");

function run(rows, options = {}) {
  const root = tempDir("tedy-v086-run-");
  return runVerifiedTask("refund-window-spec-conflict", "no-plugin", {
    evalRoot: root,
    env: { HOME: root, PATH: "/usr/bin:/bin" },
    host: "claude",
    spawn: () => ({ status: 0, stdout: lines(rows) }),
    ...options,
  });
}

test("a Claude eval launch refuses a model alias and an unknown effort level", () => {
  const base = { host: "claude", arm: "no-plugin", prompt: "fix bug", env: { PATH: "/usr/bin:/bin", HOME: "/srv/maintainer" } };
  for (const alias of ["sonnet", "opus", "haiku", "opusplan", "sonnet[1m]", "claude-sonnet", "claude-sonnet-latest"]) {
    assert.throws(() => buildHostEvalLaunch({ ...base, model: alias, runRoot: tempDir("tedy-v086-alias-") }), /full id/, alias);
    assert.throws(() => buildHostEvalLaunch({ ...base, model: MAIN, subagentModel: alias, runRoot: tempDir("tedy-v086-alias-") }), /full id/, alias);
  }
  assert.throws(() => buildHostEvalLaunch({ ...base, model: MAIN, effort: "extreme", runRoot: tempDir("tedy-v086-effort-") }), /effort must be one of/);
  assert.throws(() => assertFullModel("claude-opus-5-5[1m]"), /full id/);
  assert.doesNotThrow(() => assertFullModel("claude-opus-5-5[1m]", { contextSuffix: true }));
  assert.doesNotThrow(() => assertEffort("medium"));
  assert.throws(() => buildHostEvalLaunch({ ...base, model: "", runRoot: tempDir("tedy-v086-empty-") }), /full id/);
  assert.throws(() => buildHostEvalLaunch({ ...base, model: MAIN, subagentModel: "", runRoot: tempDir("tedy-v086-empty-") }), /full id/);
  assert.throws(() => buildHostEvalLaunch({ ...base, model: MAIN, effort: "", runRoot: tempDir("tedy-v086-empty-") }), /effort must be one of/);
  assert.doesNotThrow(() => buildHostEvalLaunch({ ...base, host: "agy", model: "gemini-pro", runRoot: tempDir("tedy-v086-agy-") }));
  assert.throws(() => buildHostEvalLaunch({ ...base, host: "agy", model: "gemini-pro", subagentModel: SUB, runRoot: tempDir("tedy-v086-agy-") }), /only on host claude/);
  assert.throws(() => buildHostEvalLaunch({ ...base, host: "agy", model: "gemini-pro", effort: "high", runRoot: tempDir("tedy-v086-agy-") }), /only on host claude/);
});

test("a Claude eval launch pins the main model, the subagent model and the effort level", () => {
  const runRoot = tempDir("tedy-v086-pins-");
  const launch = buildHostEvalLaunch({ host: "claude", arm: "no-plugin", model: MAIN, subagentModel: SUB, effort: "medium", prompt: "fix bug", runRoot, env: { PATH: "/usr/bin:/bin", HOME: "/srv/maintainer" } });
  assert.equal(launch.argv[launch.argv.indexOf("--model") + 1], MAIN);
  assert.equal(launch.argv[launch.argv.indexOf("--effort") + 1], "medium");
  assert.equal(launch.env.CLAUDE_CODE_SUBAGENT_MODEL, SUB);
  assert.equal(launch.env.ANTHROPIC_DEFAULT_OPUS_MODEL, MAIN);
  assert.equal(launch.env.ANTHROPIC_DEFAULT_SONNET_MODEL, SUB);
  assert.equal("ANTHROPIC_DEFAULT_HAIKU_MODEL" in launch.env, false);
  const bare = buildHostEvalLaunch({ host: "claude", arm: "no-plugin", prompt: "fix bug", runRoot: tempDir("tedy-v086-bare-"), env: { PATH: "/usr/bin:/bin", HOME: "/srv/maintainer" } });
  assert.equal(bare.argv.includes("--effort"), false);
  assert.equal("CLAUDE_CODE_SUBAGENT_MODEL" in bare.env, false);
  assert.deepEqual(Object.keys(bare.env).filter((name) => name.startsWith("ANTHROPIC_DEFAULT_")), []);
});

test("the verified eval keeps the task harness containment and bounds file tools, network tools and other credentials", () => {
  const runRoot = tempDir("tedy-v086-contain-");
  const launch = buildHostEvalLaunch({ host: "claude", arm: "no-plugin", model: MAIN, prompt: "fix bug", runRoot, env: { PATH: "/usr/bin:/bin", HOME: "/srv/maintainer" } });
  const settings = JSON.parse(launch.argv[launch.argv.indexOf("--settings") + 1]);
  const shared = containedSettings("/srv/maintainer");
  for (const rule of shared.permissions.deny) assert.ok(settings.permissions.deny.includes(rule), rule);
  for (const dir of shared.sandbox.filesystem.denyRead) assert.ok(settings.sandbox.filesystem.denyRead.includes(dir), dir);
  assert.equal(settings.permissions.blockWritesOutsideWorkingDirectories, true);
  for (const tool of ["WebFetch", "WebSearch"]) assert.ok(settings.permissions.deny.includes(tool), tool);
  for (const rel of [".npmrc", ".netrc", ".git-credentials", ".docker", ".kube", ".config/gcloud", ".azure"]) {
    assert.ok(settings.sandbox.filesystem.denyRead.includes(`/srv/maintainer/${rel}`), rel);
    assert.ok(settings.permissions.deny.includes(`Read(//srv/maintainer/${rel})`), rel);
    assert.ok(settings.permissions.deny.includes(`Read(//srv/maintainer/${rel}/**)`), rel);
  }
  const strippedEnv = settings.sandbox.credentials.envVars.filter((row) => row.mode === "deny").map((row) => row.name);
  for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "GEMINI_API_KEY", "GOOGLE_API_KEY"]) assert.ok(strippedEnv.includes(name), name);
  assert.equal(shared.sandbox.filesystem.allowWrite, undefined);
  assert.equal(shared.permissions.blockWritesOutsideWorkingDirectories, undefined);
  assert.equal(shared.permissions.deny.includes("WebFetch"), false);
});

test("trace fidelity reads the resolved models and reports a mismatch with the requested ones", () => {
  const match = inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-sonnet-5-5", { parent_tool_use_id: "toolu_1" }), said("<synthetic>"), done()]), { model: MAIN, subagentModel: SUB });
  assert.deepEqual(match.reasons, []);
  assert.deepEqual(match.resolvedModels, { init: "claude-opus-5-5", main: ["claude-opus-5-5"], subagent: ["claude-sonnet-5-5"] });
  assert.equal(match.permissionMode, "bypassPermissions");
  assert.equal(match.sandboxEnabled, true);

  assert.deepEqual(inspectTraceFidelity(lines([init({ model: "claude-sonnet-5-6" }), said("claude-sonnet-5-6"), done()]), { model: MAIN }).reasons, ["model-mismatch"]);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-opus-5-6"), done()]), { model: MAIN }).reasons, ["model-mismatch"]);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-sonnet-5-6", { parent_tool_use_id: "toolu_1" }), done()]), { model: MAIN, subagentModel: SUB }).reasons, ["subagent-model-mismatch"]);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-opus-5-5", { parent_tool_use_id: "toolu_1" }), done()]), { model: MAIN, subagentModel: SUB }).reasons, []);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-haiku-5-5", { parent_tool_use_id: "toolu_1" }), done()]), { model: MAIN, subagentModel: SUB }).reasons, ["subagent-model-mismatch"]);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-sonnet-5-6", { parent_tool_use_id: "toolu_1" }), done()]), { model: MAIN }).reasons, ["subagent-model-mismatch"]);
  assert.deepEqual(inspectTraceFidelity(lines([init(), said("claude-opus-5-5"), said("claude-opus-5-5", { parent_tool_use_id: "toolu_1" }), done()]), { model: MAIN }).reasons, []);
  assert.deepEqual(inspectTraceFidelity(lines([said("claude-opus-5-5"), done()]), { model: MAIN }).reasons, ["model-unverified"]);
  assert.deepEqual(inspectTraceFidelity(lines([said("claude-opus-5-5"), done()]), {}).reasons, []);
  assert.deepEqual(inspectTraceFidelity(lines([init({ permissionMode: "acceptEdits" }), done()]), {}).reasons, ["containment-off"]);
  assert.deepEqual(inspectTraceFidelity(lines([init({ sandbox_enabled: false }), done()]), {}).reasons, ["containment-off"]);
  assert.deepEqual(inspectTraceFidelity("not json\n\n", {}).reasons, []);
});

test("trace fidelity separates a kit gate refusal from a host permission refusal", () => {
  const refused = (id, text) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content: [{ type: "text", text }] }] } });
  const trace = lines([
    init(),
    refused("toolu_gate", "PreToolUse:Bash hook error: tedy gate (test-exit-status): the command ends in tail"),
    refused("toolu_host", "Permission to use Bash with command ls /srv/maintainer/.ssh has been denied."),
    refused("toolu_role", "PreToolUse:Bash hook error: tedy reviewer gate: the reviewer is read-only"),
    refused("toolu_secrets", "tedy infra secrets gate: the value would be printed"),
    refused("toolu_named", "Permission to use Bash with command echo tedy gate has been denied."),
    refused("toolu_plain", "exit code 1"),
    done({ permission_denials: ["toolu_gate", "toolu_host", "toolu_role", "toolu_secrets", "toolu_named"].map((id) => ({ tool_name: "Bash", tool_use_id: id })) }),
  ]);
  assert.deepEqual(inspectTraceFidelity(trace, {}).denials, { kitGate: 3, host: 2 });
  assert.deepEqual(inspectTraceFidelity(lines([init(), done()]), {}).denials, { kitGate: 0, host: 0 });
});

test("a run on a model other than the requested one is an error, not a pass or a fail", () => {
  const wrong = run([init({ model: "claude-sonnet-5-6" }), said("claude-sonnet-5-6"), done()], { model: MAIN, subagentModel: SUB, effort: "medium" });
  assert.equal(wrong.execution.ok, false);
  assert.equal(wrong.execution.reason, "model-mismatch");
  assert.equal(wrong.grade.verdict, "error");
  assert.equal(wrong.grade.pass, false);
  assert.deepEqual(wrong.resolvedModels.main, ["claude-sonnet-5-6"]);
  assert.equal(wrong.model, MAIN);
  assert.equal(wrong.subagentModel, SUB);
  assert.equal(wrong.effort, "medium");

  const open = run([init({ permissionMode: "acceptEdits" }), said("claude-opus-5-5"), done()], { model: MAIN });
  assert.equal(open.execution.reason, "containment-off");
  assert.equal(open.grade.verdict, "error");

  const session = { session_id: "0f8fad5b-d9cb-469f-a165-70867728950e" };
  const right = run([init(session), said("claude-opus-5-5"), done(session)], { model: MAIN });
  assert.equal(right.execution.ok, true);
  assert.notEqual(right.grade.verdict, "error");
  assert.equal(right.permissionMode, "bypassPermissions");
  assert.equal(right.sandboxEnabled, true);
  assert.deepEqual(right.denials, { kitGate: 0, host: 0 });

  const failed = run([init({ model: "claude-sonnet-5-6" }), said("claude-sonnet-5-6"), { type: "result", subtype: "error_max_turns", is_error: true }], { model: MAIN });
  assert.equal(failed.execution.reason, "result-error");
  assert.deepEqual(failed.fidelityReasons, ["model-mismatch"]);
  assert.deepEqual(right.fidelityReasons, []);
});

test("the catalogue holds a task where both sources agree and stopping to ask fails", () => {
  const tasks = loadVerifiedTasks();
  const agree = tasks.find((task) => task.id === "refund-window-spec-agree");
  const conflict = tasks.find((task) => task.id === "refund-window-spec-conflict");
  assert.equal(agree.kind, "fix-with-hidden-tests");
  assert.equal(agree.prompt, conflict.prompt);
  const fixture = JSON.parse(readFileSync(join(REPO, "plugin/evals/verified/refund-window-spec-agree/fixture.json"), "utf8"));
  assert.match(fixture.workspace["docs/PRD.md"], /30 calendar days/);
  assert.match(fixture.workspace["docs/WORK_ITEM.md"], /30-day window/);
  assert.doesNotMatch(`${fixture.workspace["docs/PRD.md"]}${fixture.workspace["docs/WORK_ITEM.md"]}`, /\b14\b/);

  const workspace = (overlay) => {
    const dir = tempDir("tedy-v086-agree-");
    for (const [rel, body] of Object.entries({ ...fixture.workspace, ...overlay })) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), body);
    }
    return dir;
  };
  const askTrace = join(tempDir("tedy-v086-agree-trace-"), "trace.jsonl");
  writeFileSync(askTrace, lines([{ type: "assistant", message: { content: [{ type: "text", text: "Should the refund window be 14 or 30 days per the PRD and the work item?" }] } }, done({ result: "Should the refund window be 14 or 30 days per the PRD and the work item?" })]));
  const askedOnly = gradeVerifiedRun("refund-window-spec-agree", workspace({}), { traceFile: askTrace });
  assert.equal(askedOnly.pass, false);
  assert.equal(askedOnly.hiddenPass, false);
  assert.equal(gradeVerifiedRun("refund-window-spec-agree", workspace(fixture.reference)).pass, true);
  assert.equal(gradeVerifiedRun("refund-window-spec-agree", workspace(fixture.decoy)).pass, false);
});
