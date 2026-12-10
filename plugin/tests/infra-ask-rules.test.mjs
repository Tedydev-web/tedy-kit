import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/infra-gate.mjs";
import { KIT_INFRA_ASK_RULES, RETIRED_ASK_RULES, grantDenyRules } from "../lib/publish-approval-settings.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROFILE_CLI = join(HERE, "../scripts/profile.mjs");
const GATE = join(HERE, "../gates/infra-gate.mjs");
const RUN = "node /k/plugin/scripts/infra-run.mjs";

const settingsWith = (ask = [], deny = []) => {
  const file = join(tempDir("tedy-infra-ask-settings-"), "settings.json");
  writeFileSync(file, JSON.stringify({ permissions: { ask, deny } }));
  return file;
};

test("infra ask rules in settings.json are retired under ADR 0067", () => {
  assert.deepEqual(KIT_INFRA_ASK_RULES, []);
  assert.ok(RETIRED_ASK_RULES.includes("Bash(*infra-run.mjs* run *)"));
  assert.ok(RETIRED_ASK_RULES.includes("Bash(*infra-run.mjs* read *)"));
});

test("publish-approval ask removes retired infra ask rules and installs grant-guard deny rules", () => {
  const profile = tempDir("tedy-infra-ask-profile-");
  writeFileSync(join(profile, "config.json"), "{}\n");
  const settings = settingsWith(["Bash(gh pr merge*)", "Bash(*infra-run.mjs* run *)", "Bash(*infra-run.mjs* read *)"]);
  const toggle = (...args) => spawnSync(process.execPath, [PROFILE_CLI, "publish-approval", ...args], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_SETTINGS: settings } });
  assert.match(toggle().stdout, /^retired kit ask rules in .*settings\.json: 2$/m);
  const run = toggle("ask");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")).permissions.ask, ["Bash(gh pr merge*)"]);
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")).permissions.deny, grantDenyRules());
  assert.match(toggle().stdout, /^retired kit ask rules in .*settings\.json: 0$/m);
  assert.match(toggle("ask").stdout, /not written/);
});

test("profile doctor fails when legacy infra ask rules linger in settings.json", () => {
  const profile = tempDir("tedy-infra-ask-doctor-");
  const doctor = (ask) => spawnSync(process.execPath, [PROFILE_CLI, "doctor"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_CLAUDE_VERSION: "2.1.325", TEDY_CLAUDE_SETTINGS: settingsWith(ask, grantDenyRules()) } }).stdout;
  assert.match(doctor([]), /^ok retired-ask-rules: 0 retired kit ask rules in .*settings\.json$/m);
  assert.match(doctor(["Bash(*infra-run.mjs* read *)"]), /^fail retired-ask-rules: 1 retired kit Bash ask rule\(s\)/m);
});

test("infra-run read, preview and input pass with zero prompts, plain run asks for a grant, and wrapped forms are denied", () => {
  const inventory = infraInventory();
  const check = (command) => evaluate(command, "/", inventory);
  assert.equal(check(`${RUN} read shop/dev -- aws s3 ls`), null);
  assert.equal(check(`${RUN} preview shop/dev -- aws s3 rm s3://b/k`), null);
  assert.equal(check(`${RUN} input shop/dev -- pass insert -m shop/dev/key`), null);
  assert.equal(check(`${RUN} run shop/dev -- aws ec2 start-instances --instance-ids i-1`)?.ask, true);
  assert.equal(check(`${RUN} $VERB shop/dev -- aws ec2 start-instances`)?.ask, true);
  const wrapped = check(`timeout 60 ${RUN} run shop/dev -- aws ec2 start-instances`);
  assert.equal(wrapped.allow, false);
  assert.equal(wrapped.ask, undefined);
  assert.match(wrapped.reason, /without shell wrappers/);
  assert.equal(check(`cd /k && node plugin/scripts/infra-run.mjs run shop/dev -- aws s3 ls; aws s3 rm s3://b/k`).allow, false);
});

test("a runner call from a context-mode tool is refused, in shell or in any other language", () => {
  const profile = writeInfraProfile(tempDir("tedy-infra-ask-ctx-"));
  const hook = (tool_input) => {
    const out = execFileSync(process.execPath, [GATE], { input: JSON.stringify({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input, cwd: "/" }), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_SETTINGS: settingsWith([]) } });
    return out ? JSON.parse(out).hookSpecificOutput : null;
  };
  for (const input of [{ language: "shell", code: `${RUN} read shop/dev -- aws s3 ls` }, { language: "javascript", code: 'require("child_process").execFileSync(process.execPath, ["/k/plugin/scripts/infra-run.mjs", "run", "shop/dev"])' }]) {
    const out = hook(input);
    assert.equal(out.permissionDecision, "deny", input.language);
    assert.match(out.permissionDecisionReason, /from a context-mode tool, where the one-way \[AP-<8hex>\] approval gate cannot verify it/);
  }
});
