import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/infra-gate.mjs";
import { KIT_INFRA_ASK_RULES, KIT_PUBLISH_ASK_RULES } from "../lib/publish-approval-settings.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROFILE_CLI = join(HERE, "../scripts/profile.mjs");
const GATE = join(HERE, "../gates/infra-gate.mjs");
const RUN = "node /k/plugin/scripts/infra-run.mjs";

const settingsWith = (ask) => {
  const file = join(tempDir("tedy-infra-ask-settings-"), "settings.json");
  writeFileSync(file, JSON.stringify({ permissions: { ask } }));
  return file;
};

test("the kit's infra ask rules are run and read of infra-run.mjs", () => {
  assert.deepEqual(KIT_INFRA_ASK_RULES, ["Bash(*infra-run.mjs* run *)", "Bash(*infra-run.mjs* read *)"]);
});

test("publish-approval ask installs the infra ask rules after the publish rules and the status names them", () => {
  const profile = tempDir("tedy-infra-ask-profile-");
  writeFileSync(join(profile, "config.json"), "{}\n");
  const settings = settingsWith(["Bash(gh pr merge*)"]);
  const toggle = (...args) => spawnSync(process.execPath, [PROFILE_CLI, "publish-approval", ...args], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_SETTINGS: settings } });
  assert.match(toggle().stdout, /^kit infra ask rules in .*settings\.json: 0\/2$/m);
  const run = toggle("ask");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, new RegExp(`restored ${KIT_PUBLISH_ASK_RULES.length} kit publish ask rules, removed 0 retired rules, restored ${KIT_INFRA_ASK_RULES.length} kit infra ask rules; backup `));
  assert.deepEqual(JSON.parse(readFileSync(settings, "utf8")).permissions.ask, ["Bash(gh pr merge*)", ...KIT_PUBLISH_ASK_RULES, ...KIT_INFRA_ASK_RULES]);
  assert.match(toggle().stdout, /^kit infra ask rules in .*settings\.json: 2\/2$/m);
  assert.match(toggle("ask").stdout, /every kit publish and infra ask rule is present and no retired deny rule is left, not written/);
});

test("profile doctor checks the infra ask rules and names a missing one", () => {
  const profile = tempDir("tedy-infra-ask-doctor-");
  const doctor = (ask) => spawnSync(process.execPath, [PROFILE_CLI, "doctor"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_MD: "/nonexistent/CLAUDE.md", TEDY_KNOWN_MARKETPLACES: "/nonexistent/known.json", TEDY_CLAUDE_VERSION: "2.1.325", TEDY_CLAUDE_SETTINGS: settingsWith(ask) } }).stdout;
  assert.match(doctor([...KIT_PUBLISH_ASK_RULES, ...KIT_INFRA_ASK_RULES]), /^ok runner-ask-rules: 2\/2 in .*settings\.json$/m);
  assert.match(doctor([...KIT_PUBLISH_ASK_RULES, KIT_INFRA_ASK_RULES[0]]), /^fail runner-ask-rules: 1\/2 in .*settings\.json, missing Bash\(\*infra-run\.mjs\* read \*\), so an infra-run\.mjs run or read may not prompt \(the infra gate still asks\); run profile\.mjs publish-approval ask$/m);
});

test("a runner call passes when an ask rule covers it, and the gate asks when none does", () => {
  const inventory = infraInventory();
  const covered = settingsWith(KIT_INFRA_ASK_RULES);
  const check = (command, settingsFile = covered) => evaluate(command, "/", inventory, { settingsFile });
  assert.equal(check(`${RUN} run shop/dev -- aws ec2 start-instances --instance-ids i-1`), null);
  assert.equal(check(`${RUN} read shop/dev -- aws s3 ls`), null);
  assert.equal(check(`${RUN} preview shop/dev -- aws s3 rm s3://b/k`, settingsWith([])), null);
  for (const settingsFile of [settingsWith([]), settingsWith(KIT_INFRA_ASK_RULES.slice(0, 1)), join(tempDir("tedy-infra-ask-none-"), "missing.json")]) {
    const verdict = check(`${RUN} read shop/dev -- aws s3 ls`, settingsFile);
    assert.equal(verdict.ask, true, settingsFile);
    assert.match(verdict.reason, /no permission rule covers this infra-run\.mjs call|could not read the ask rules/);
  }
  assert.equal(check(`${RUN} "run" shop/dev -- aws ec2 start-instances`).ask, true);
  assert.equal(check(`${RUN} $VERB shop/dev -- aws ec2 start-instances`).ask, true);
  const wrapped = check(`timeout 60 ${RUN} run shop/dev -- aws ec2 start-instances`);
  assert.equal(wrapped.ask, true);
  assert.match(wrapped.reason, /a form the permission rules do not match/);
  assert.equal(check(`cd /k && node plugin/scripts/infra-run.mjs run shop/dev -- aws s3 ls; aws s3 rm s3://b/k`).allow, false);
});

test("a runner call from a context-mode tool is refused, in shell or in any other language", () => {
  const profile = writeInfraProfile(tempDir("tedy-infra-ask-ctx-"));
  const hook = (tool_input) => {
    const out = execFileSync(process.execPath, [GATE], { input: JSON.stringify({ tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input, cwd: "/" }), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_SETTINGS: settingsWith(KIT_INFRA_ASK_RULES) } });
    return out ? JSON.parse(out).hookSpecificOutput : null;
  };
  for (const input of [{ language: "shell", code: `${RUN} read shop/dev -- aws s3 ls` }, { language: "javascript", code: 'require("child_process").execFileSync(process.execPath, ["/k/plugin/scripts/infra-run.mjs", "run", "shop/dev"])' }]) {
    const out = hook(input);
    assert.equal(out.permissionDecision, "deny", input.language);
    assert.match(out.permissionDecisionReason, /from a context-mode tool, where the user's permission rules never ask/);
  }
});
