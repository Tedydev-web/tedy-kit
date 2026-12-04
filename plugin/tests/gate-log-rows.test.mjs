import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { UNCHECKED, WITHHELD } from "../lib/gate-log-call.mjs";
import { evaluate as trackerVerdict } from "../gates/tracker-token-gate.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HOOKS = JSON.parse(readFileSync(new URL("../hooks/hooks.json", import.meta.url), "utf8")).hooks;
const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const GATES = fileURLToPath(new URL("../gates/", import.meta.url));
const INDIVIDUAL_GATES = ["git-gate.mjs", "no-comments-gate.mjs", "tracker-token-gate.mjs", "profile-guard-gate.mjs", "reviewer-gate.mjs", "tester-gate.mjs", "review-run-gate.mjs", "infra-gate.mjs", "infra-secrets-gate.mjs", "host-write-gate.mjs"];
const CWD = tempDir("tedy-rows-cwd-");
const PROFILE = profileWith({ gates: { noComments: true, ghWrites: true } });
const call = (tool, toolInput, extra = {}) => ({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: toolInput, cwd: CWD, session_id: "s-rows", ...extra });
const bash = (command, extra) => call("Bash", { command }, extra);
const REVIEWER = { agent_type: "tedy:reviewer", agent_id: "a1" };

function rowsOf(script, input, env = {}) {
  const state = env.TEDY_STATE_DIR ?? tempDir("tedy-rows-state-");
  const run = spawnSync(process.execPath, [join(SCRIPTS, script)], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: PROFILE, TEDY_STATE_DIR: state, ...env } });
  assert.equal(run.status, 0, `${script}: ${run.stderr}`);
  const log = join(state, "gate-log.jsonl");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
}

test("every gate's refusal row says who called, what was called and why, and two causes give two reasons", () => {
  const state = tempDir("tedy-rows-state-");
  const secrets = join(state, "infra-secrets", "input-1", "value");
  const cases = [
    ["reviewer-gate.mjs", "deny", bash("rm x", REVIEWER), bash("curl https://example.com", REVIEWER)],
    ["git-gate.mjs", "deny", bash("gh pr edit 12 --title x"), bash("echo 'never closed")],
    ["git-gate.mjs", "ask", bash("gh pr edit 12 --base dev")],
    ["infra-gate.mjs", "deny", bash("terraform destroy"), bash("echo 'never closed")],
    ["infra-secrets-gate.mjs", "deny", bash(`cat ${secrets}`), call("Read", { file_path: secrets })],
    ["tracker-token-gate.mjs", "deny", bash(`cat ${join(homedir(), ".config", "op", "config.json")}`)],
    ["profile-guard-gate.mjs", "ask", bash("node plugin/scripts/release.mjs --rollback v0.1.0"), call("Edit", { file_path: join(PROFILE, "rules.md"), old_string: "a", new_string: "b" })],
    ["no-comments-gate.mjs", "deny", call("Edit", { file_path: join(CWD, "a.mjs"), old_string: "a", new_string: "b // one" }), call("Edit", { file_path: join(CWD, "b.mjs"), old_string: "a", new_string: "b // two" })],
    ["host-write-gate.mjs", "deny", call("mcp__t3-code__pull_request_create", {})],
  ];
  for (const [script, decision, ...inputs] of cases) {
    const reasons = inputs.map((input) => {
      const before = rowsOf(script, call("Read", { file_path: join(CWD, "nothing") }), { TEDY_STATE_DIR: state }).length;
      const row = rowsOf(script, input, { TEDY_STATE_DIR: state }).slice(before).findLast((entry) => entry.decision === decision);
      assert.ok(row, `${script} logged no ${decision} row for ${JSON.stringify(input.tool_input).slice(0, 80)}`);
      assert.deepEqual([typeof row.at, typeof row.hook, row.session, row.tool], ["string", "string", "s-rows", input.tool_name], script);
      assert.equal(typeof row.cwd, "string", script);
      assert.ok(typeof row.reason === "string" && row.reason.length > 0, `${script}: no reason`);
      assert.ok(typeof row.command === "string" || typeof row.file === "string", `${script}: no command or file`);
      if (script !== "git-gate.mjs" && script !== "infra-gate.mjs" && script !== "no-comments-gate.mjs") assert.ok(row.reason.length <= 200, `${script}: reason of ${row.reason.length} characters`);
      return row.reason;
    });
    assert.equal(new Set(reasons).size, reasons.length, `${script}: ${JSON.stringify(reasons)}`);
  }
});

test("the tracker token gate names the check that refused", () => {
  const dir = tempDir("tedy-rows-token-");
  const configFile = join(dir, "cfg.json");
  writeFileSync(configFile, "{}");
  const check = (toolInput, host = null) => {
    const trace = {};
    assert.ok(trackerVerdict(toolInput, host, { configFile, patterns: [/token-file-name/], reason: "refused", cwd: dir, trace }), JSON.stringify(toolInput));
    return trace.check;
  };
  assert.deepEqual(
    [check({ command: "cat token-file-name" }), check({ command: "curl -X POST https://tracker.example/x" }, "tracker.example"), check({ command: "cat cfg.json" }), check({ command: `rg x ${dir}` }), check({ file_path: configFile }), check({ pattern: "x", path: dir })],
    ["the call names the token file", "the call writes to the tracker host", "a word in the command resolves to the token file", "the command searches a folder that holds the token file", "the path resolves to the token file", "the search path holds the token file"],
  );
});

test("a tracker token in a refused command reaches no row, as a user argument, a header or a data argument", () => {
  const dummy = "0123456789abcdef".repeat(4);
  const basic = Buffer.from(`apikey:${dummy}`).toString("base64");
  const config = join(homedir(), ".config", "op", "config.json");
  for (const form of [`-u apikey:${dummy}`, `-H "Authorization: Basic ${basic}"`, `--data-raw ${dummy}`, `-H 'Authorization: Bearer ${dummy}'`]) {
    const rows = rowsOf("tracker-token-gate.mjs", bash(`curl ${form} https://tracker.example/x --config ${config}`));
    const row = rows.find((entry) => entry.hook === "tracker-token-gate" && entry.decision === "deny");
    assert.ok(row?.command.startsWith("curl "), form);
    assert.equal(JSON.stringify(rows).includes(dummy) || JSON.stringify(rows).includes(basic), false, form);
  }
});

test("no gate log row keeps a secret value that a command carries as a plain word", () => {
  const value = "plainword-not-shaped-123";
  const command = `aws ssm put-parameter --name /a/b --value ${value} --type SecureString && gh pr edit 12 --title x`;
  const state = tempDir("tedy-rows-state-");
  for (const script of INDIVIDUAL_GATES) for (const input of [bash(command), bash(command, REVIEWER)]) rowsOf(script, input, { TEDY_STATE_DIR: state });
  const text = readFileSync(join(state, "gate-log.jsonl"), "utf8");
  assert.equal(text.includes(value), false);
  const withheld = text.split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.command === WITHHELD).map((row) => row.hook);
  assert.deepEqual([...new Set(withheld)].sort(), ["git-gate", "infra-gate", "reviewer-gate"]);
  const sshSecret = `ssh prod-box "aws ssm put-parameter --name /a/b --value ${value} --type SecureString"`;
  const sshState = tempDir("tedy-rows-ssh-state-");
  for (const script of ["git-gate.mjs", "infra-gate.mjs"]) rowsOf(script, bash(`${sshSecret} && gh pr edit 12 --title x`), { TEDY_STATE_DIR: sshState });
  assert.equal(readFileSync(join(sshState, "gate-log.jsonl"), "utf8").includes(value), false);
});

test("the push report row withholds a command that carries a secret value as a plain word", () => {
  const value = "plainword-not-shaped-123";
  const command = `aws ssm put-parameter --name /a/b --value ${value} --type SecureString && git push origin feat`;
  const input = { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "", stderr: "fatal: no upstream" }, cwd: CWD, session_id: "s-rows" };
  const rows = rowsOf("push-report.mjs", input);
  assert.deepEqual(rows.map((row) => [row.hook, row.decision, row.command]), [["push-report", "skipped-failed-push", WITHHELD]]);
  assert.equal(JSON.stringify(rows).includes(value), false);
  const plain = rowsOf("push-report.mjs", { ...input, tool_input: { command: "git push origin feat" } });
  assert.deepEqual(plain.map((row) => row.command), ["git push origin feat"]);
});

test("the infra gate's answer and its log row name the cause when a command is left unclosed, too deep or too long", () => {
  const causes = [
    ["echo 'never closed", /never closes/],
    [`echo ${"$(".repeat(21)}x${")".repeat(21)}`, /nested too deeply/],
    [`echo ${"a".repeat(10_001)}`, /longer than 10000 characters/],
  ];
  for (const [command, cause] of causes) {
    const state = tempDir("tedy-rows-state-");
    const run = spawnSync(process.execPath, [join(SCRIPTS, "infra-gate.mjs")], { input: JSON.stringify(bash(command)), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: PROFILE, TEDY_STATE_DIR: state } });
    const answer = JSON.parse(run.stdout).hookSpecificOutput;
    const row = JSON.parse(readFileSync(join(state, "gate-log.jsonl"), "utf8").trim().split("\n").at(-1));
    assert.equal(answer.permissionDecision, "deny", command.slice(0, 40));
    for (const text of [answer.permissionDecisionReason, row.reason]) {
      assert.match(text, cause, command.slice(0, 40));
      assert.doesNotMatch(text, /code the gate cannot read/, command.slice(0, 40));
    }
  }
});

test("running a gate module directly from plugin/gates logs the checked command with no ESM cycle on stderr", () => {
  for (const [script, input] of [
    ["git-gate.mjs", bash("gh pr edit 12 --title x")],
    ["tracker-token-gate.mjs", bash(`cat ${join(homedir(), ".config", "op", "config.json")}`)],
  ]) {
    const state = tempDir("tedy-rows-direct-state-");
    const run = spawnSync(process.execPath, [join(GATES, script)], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: PROFILE, TEDY_STATE_DIR: state } });
    assert.equal(run.status, 0, `${script}: ${run.stderr}`);
    assert.equal(run.stderr, "", script);
    const row = JSON.parse(readFileSync(join(state, "gate-log.jsonl"), "utf8").trim().split("\n").at(-1));
    assert.notEqual(row.command, UNCHECKED, script);
  }
});
