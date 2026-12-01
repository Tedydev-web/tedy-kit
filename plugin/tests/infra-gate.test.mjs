import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/infra-gate.mjs";
import { loadInventory } from "../lib/infra-classify.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const GATE = join(dirname(fileURLToPath(import.meta.url)), "../gates/infra-gate.mjs");

function hook(input, { profile = writeInfraProfile(tempDir("tedy-infra-gate-profile-")), raw } = {}) {
  const state = tempDir("tedy-infra-gate-state-");
  const out = execFileSync(process.execPath, [GATE], { input: raw ?? JSON.stringify(input), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state } });
  const log = (() => {
    try {
      return readFileSync(join(state, "gate-log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    } catch {
      return [];
    }
  })();
  return { output: out ? JSON.parse(out).hookSpecificOutput : null, log };
}

test("failure class: hook input the gate cannot read asks", () => {
  const { output } = hook(null, { raw: "not json" });
  assert.equal(output.permissionDecision, "ask");
});

test("a command refused only because no gate can read it is refused here too but logged once, by the git gate", () => {
  const { output, log } = hook({ tool_name: "Bash", tool_input: { command: 'eval "aws s3 ls"' }, cwd: "/" });
  assert.equal(output.permissionDecision, "deny");
  assert.deepEqual(log.filter((row) => row.hook === "infra-gate"), []);
  const mixed = hook({ tool_name: "Bash", tool_input: { command: "aws s3 rb s3://b --force; eval ls" }, cwd: "/" });
  assert.equal(mixed.output.permissionDecision, "deny");
  assert.equal(mixed.log.filter((row) => row.hook === "infra-gate").length, 1);
});

test("failure class: a parse failure or nesting too deep is refused as unreadable", () => {
  const inventory = infraInventory();
  const deep = `aws s3 ls ${"$(".repeat(21)}x${")".repeat(21)}`;
  assert.equal(evaluate(deep, "/", inventory).cls, "X");
  assert.equal(evaluate(`aws s3 ls ${"a".repeat(10_001)}`, "/", inventory).cls, "X");
  assert.match(evaluate('eval "aws s3 ls"', "/", inventory).reason, /code the gate cannot read/);
});

test("failure class: a command too deep, too long or left unclosed is refused with its own cause, not the unreadable-code text", () => {
  const inventory = infraInventory();
  const causes = [
    [`aws s3 ls ${"$(".repeat(21)}x${")".repeat(21)}`, /command substitutions nested too deeply/],
    [`aws s3 ls ${"a".repeat(10_001)}`, /longer than 10000 characters/],
    ["aws s3 ls 'never closed", /a quote, a substitution or an expansion never closes/],
    ["ssh dev-box \"echo 'never closed\"", /on dev-box: a quote, a substitution or an expansion never closes/],
  ];
  for (const [command, cause] of causes) {
    const { reason } = evaluate(command, "/", inventory);
    assert.match(reason, /^tedy infra gate: /, command.slice(0, 40));
    assert.match(reason, cause, command.slice(0, 40));
    assert.doesNotMatch(reason, /code the gate cannot read/, command.slice(0, 40));
    assert.match(reason, /Rewrite it so every command word is literal/, command.slice(0, 40));
  }
});

test("failure class: an unreadable inventory makes every target prod, and metadata reads still run", () => {
  const profile = writeInfraProfile(tempDir("tedy-infra-gate-broken-"));
  writeFileSync(join(profile, "infra.json"), "{ broken");
  const inventory = loadInventory(profile);
  assert.match(inventory.error, /not valid JSON/);
  assert.equal(evaluate("aws ec2 start-instances --instance-ids i-1 --profile dev_aws", "/", inventory).cls, "P");
  assert.equal(evaluate("ssh dev-box 'docker restart api'", "/", inventory).cls, "P");
  assert.equal(evaluate("aws sts get-caller-identity", "/", inventory).allow, true);
  const good = loadInventory(writeInfraProfile(tempDir("tedy-infra-gate-good-")));
  assert.equal(good.error, undefined);
  assert.equal(evaluate("aws ec2 start-instances --instance-ids i-1 --profile dev_aws", "/", good).cls, "M");
});

test("the hook denies a raw destroy with the runner form and logs it", () => {
  const { output, log } = hook({ tool_name: "Bash", tool_input: { command: "aws s3 rm s3://b/k --profile dev_aws" }, cwd: "/" });
  assert.equal(output.permissionDecision, "deny");
  assert.match(output.permissionDecisionReason, /infra-run\.mjs run <map>\/<environment> -- aws s3 rm/);
  assert.deepEqual(log.map((entry) => [entry.hook, entry.decision, entry.class]), [["infra-gate", "deny", "D"]]);
});

test("the hook allows a metadata read silently and still logs the allow", () => {
  const { output, log } = hook({ tool_name: "Bash", tool_input: { command: "aws sts get-caller-identity" }, cwd: "/" });
  assert.equal(output, null);
  assert.deepEqual(log.map((entry) => [entry.hook, entry.decision, entry.class]), [["infra-gate", "allow", "R0"]]);
});

test("the hook ignores commands that touch no infra program and logs nothing", () => {
  const { output, log } = hook({ tool_name: "Bash", tool_input: { command: "npm test && git status" }, cwd: "/" });
  assert.equal(output, null);
  assert.deepEqual(log, []);
});

test("Monitor and context-mode shell are judged like Bash, and a malformed context-mode call is refused", () => {
  assert.equal(hook({ tool_name: "Monitor", tool_input: { command: "ssh prod-box 'docker logs -f api'", description: "watch" }, cwd: "/" }).output.permissionDecision, "deny");
  assert.equal(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input: { language: "shell", code: "pass show projects/x" }, cwd: "/" }).output.permissionDecision, "deny");
  assert.equal(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch_execute", tool_input: { commands: [{ label: "a", command: "ls" }, { label: "b", command: "kubectl delete pod api" }] }, cwd: "/" }).output.permissionDecision, "deny");
  assert.equal(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch_execute", tool_input: { commands: 7 }, cwd: "/" }).output.permissionDecision, "deny");
  assert.equal(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input: { language: "python", code: "print(1)" }, cwd: "/" }).output, null);
});

test("the context-mode 2.2 ctx_batch tool, whose commands are plain strings, gets the same infra decision as Bash", () => {
  const viaBash = hook({ tool_name: "Bash", tool_input: { command: "kubectl delete namespace prod" }, cwd: "/" }).output;
  assert.equal(viaBash?.permissionDecision, "deny");
  assert.deepEqual(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch", tool_input: { commands: ["ls", "kubectl delete namespace prod"], queries: ["x"] }, cwd: "/" }).output, viaBash);
  assert.equal(hook({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_batch", tool_input: { commands: 7, queries: ["x"] }, cwd: "/" }).output?.permissionDecision, "deny");
});
