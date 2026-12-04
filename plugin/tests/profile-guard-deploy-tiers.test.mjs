import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KILL_SWITCH_REASON, TIER_RECORD_REASON, UNDIFFABLE_TIER_REASON, evaluate } from "../gates/profile-guard-gate.mjs";
import { BASE, DEPLOY, INFRA, clone } from "./deploy-inventory-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const GATE_ENTRY = join(dirname(fileURLToPath(import.meta.url)), "../gates/profile-guard-gate.mjs");

function places() {
  const profile = tempDir("tedy-tier-guard-profile-");
  const release = tempDir("tedy-tier-guard-release-");
  const state = tempDir("tedy-tier-guard-state-");
  writeFileSync(join(profile, "config.json"), "{}");
  writeFileSync(join(profile, "rules.md"), "# rules\n");
  mkdirSync(join(profile, "projects"));
  const map = join(profile, "projects", "shop.json");
  const infraFile = join(profile, "infra.json");
  writeFileSync(map, `${JSON.stringify({ ...clone(BASE), deploy: clone(DEPLOY) }, null, 2)}\n`);
  writeFileSync(infraFile, `${JSON.stringify({ ...clone(INFRA), ssh: { ...clone(INFRA.ssh), "old-box": { tier: "prod" } } }, null, 2)}\n`);
  mkdirSync(join(state, "deploy-tiers"));
  writeFileSync(join(state, "deploy-tiers", "shop.json"), "{}\n");
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release, state });
  return { profile, state, map, infraFile, check };
}

const lowers = (reason, entry) => assert.match(reason ?? "", new RegExp(`lowers a deploy tier \\([^)]*${entry}`));

test("an Edit to a project map that remaps a prod value to dev asks and names the entry", () => {
  const { map, check } = places();
  lowers(check("Edit", { file_path: map, old_string: '"main": "prod"', new_string: '"main": "dev"' }), "target shop-api main was prod, now dev");
});

test("a Write to infra.json that lowers an ssh alias no map lists asks", () => {
  const { infraFile, check } = places();
  const next = { ...clone(INFRA), ssh: { ...clone(INFRA.ssh), "old-box": { tier: "dev" } } };
  lowers(check("Write", { file_path: infraFile, content: JSON.stringify(next) }), "host old-box was prod, now dev");
});

test("edits that raise a tier or change nothing tier-related pass", () => {
  const { map, infraFile, check } = places();
  const raised = { ...clone(INFRA), ssh: { "dev-box": { tier: "prod" }, "prod-box": { tier: "prod" }, "old-box": { tier: "prod" } } };
  assert.equal(check("Write", { file_path: infraFile, content: JSON.stringify(raised) }), null);
  assert.equal(check("Edit", { file_path: map, old_string: '"name": "shop"', new_string: '"name": "shop", "description": "the shop"' }), null);
  assert.equal(check("Write", { file_path: join(dirname(map), "other.json"), content: JSON.stringify({ ...clone(BASE), name: "other" }) }), null);
});

test("a MultiEdit that lowers a tier in its second edit asks", () => {
  const { map, check } = places();
  const edits = [
    { old_string: '"name": "shop"', new_string: '"name": "shop"' },
    { old_string: '"prod": "prod"', new_string: '"prod": "staging"' },
  ];
  lowers(check("MultiEdit", { file_path: map, edits }), "target shop-web prod was prod, now staging");
});

test("renaming the map in the same write does not hide a lowered tier", () => {
  const { map, check } = places();
  const next = { ...clone(BASE), name: "shop-renamed", deploy: clone(DEPLOY) };
  next.deploy.targets[0].envs.main = "dev";
  lowers(check("Write", { file_path: map, content: JSON.stringify(next) }), "target shop-api main was prod, now dev");
});

test("an edit to one map that lowers a host another map's record holds asks", () => {
  const { profile, infraFile, check } = places();
  writeFileSync(infraFile, JSON.stringify({ ...clone(INFRA), ssh: { ...clone(INFRA.ssh), "shared-box": { tier: "dev" } } }));
  const second = join(profile, "projects", "second.json");
  const environments = { live: { tier: "prod", approval: "ask", hosts: ["infra:shared-box"] } };
  writeFileSync(second, JSON.stringify({ ...clone(BASE), name: "second", deploy: { environments } }));
  lowers(check("Write", { file_path: second, content: JSON.stringify({ ...clone(BASE), name: "second", deploy: { environments: {} } }) }), "host shared-box was prod, now dev");
});

test("an edit the gate cannot diff asks with its own reason", () => {
  const { map, infraFile, check } = places();
  assert.equal(check("Write", { file_path: map, content: "{ not json" }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Edit", { file_path: infraFile, old_string: "no such text", new_string: "x" }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("NotebookEdit", { notebook_path: infraFile, new_source: "x" }), UNDIFFABLE_TIER_REASON);
});

test("a shell command that may change infra.json or a map asks, and a read passes", () => {
  const { profile, infraFile, map, check } = places();
  for (const command of [`sed -i s/prod/dev/ ${infraFile}`, `cat /tmp/x > ${map}`, `cp /tmp/x ${infraFile}`, `cd ${profile} && mv projects/shop.json /tmp/`, `jq . /tmp/x >${infraFile}`]) {
    assert.equal(check("Bash", { command }), UNDIFFABLE_TIER_REASON, command);
  }
  const script = join(tempDir("tedy-tier-guard-script-"), "edit.mjs");
  writeFileSync(script, 'import { writeFileSync } from "node:fs";\nwriteFileSync(process.env.HOME + "/.config/tedy/infra.json", "{}");\n');
  assert.equal(check("Bash", { command: `node ${script}` }), UNDIFFABLE_TIER_REASON);
  for (const command of [`cat ${infraFile}`, `jq .deploy ${map}`, `rg tier ${infraFile}`, `cat ${infraFile} > /tmp/x`, `ls ${join(profile, "projects")}`]) {
    assert.equal(check("Bash", { command }), null, command);
  }
});

test("writing or deleting the recorded deploy tiers asks, reading them passes", () => {
  const { state, check } = places();
  const record = join(state, "deploy-tiers", "shop.json");
  assert.equal(check("Write", { file_path: record, content: "{}" }), TIER_RECORD_REASON);
  assert.equal(check("Edit", { file_path: join(state, "deploy-tiers", "new.json"), old_string: "a", new_string: "b" }), TIER_RECORD_REASON);
  for (const command of [`rm ${record}`, `rm -rf ${join(state, "deploy-tiers")}`, `echo {} > ${record}`]) assert.equal(check("Bash", { command }), TIER_RECORD_REASON, command);
  for (const command of [`cat ${record}`, `ls ${join(state, "deploy-tiers")}`]) assert.equal(check("Bash", { command }), null, command);
});

test("removing, writing or editing the infra kill switch asks, and reading it passes", () => {
  const { state, check } = places();
  const kill = join(state, "infra-off");
  writeFileSync(kill, "");
  for (const command of [`rm ${kill}`, `rm -f ${kill} ${join(state, "deploy-tiers", "shop.json")}`, `touch ${kill}`, `mv ${kill} /tmp/x`]) assert.equal(check("Bash", { command }), KILL_SWITCH_REASON, command);
  assert.equal(check("Write", { file_path: kill, content: "" }), KILL_SWITCH_REASON);
  assert.equal(check("Bash", { command: `cat ${kill}` }), null);
});

test("context-mode and interpreter code that only reads infra.json or project maps passes, while writes ask", () => {
  const { profile, infraFile, map, check } = places();
  const ctx = (language, code) => check("mcp__plugin_context-mode_context-mode__ctx_execute", { language, code });
  assert.equal(ctx("python", `open(${JSON.stringify(infraFile)}, "w")`), UNDIFFABLE_TIER_REASON);
  assert.equal(ctx("python", "import os; os.remove(os.path.expanduser('~/.local/state/tedy/deploy-tiers/shop.json'))"), UNDIFFABLE_TIER_REASON);
  assert.equal(ctx("python", `import json; print(json.load(open(${JSON.stringify(infraFile)})))`), null);
  assert.equal(ctx("javascript", `console.log(require("fs").readFileSync(${JSON.stringify(map)}, "utf8"))`), null);
  assert.equal(ctx("python", "print(1)"), null);
  const reader = join(tempDir("tedy-tier-guard-reader-"), "inspect.mjs");
  writeFileSync(reader, `import { readFileSync } from "node:fs";\nconsole.log(JSON.parse(readFileSync(${JSON.stringify(infraFile)}, "utf8")));\n`);
  assert.equal(check("Bash", { command: `node ${reader}` }), null);
  assert.equal(check("Bash", { command: `node -e 'console.log(require("fs").readFileSync(${JSON.stringify( join(profile, "projects", "shop.json") )}, "utf8"))'` }), null);
});

test("the hook asks before a lowering edit and stays silent on a raise", () => {
  const { profile, state, map } = places();
  const run = (tool_input) => execFileSync(process.execPath, [GATE_ENTRY], { input: JSON.stringify({ tool_name: "Edit", tool_input, cwd: "/" }), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state } });
  const out = JSON.parse(run({ file_path: map, old_string: '"main": "prod"', new_string: '"main": "dev"' })).hookSpecificOutput;
  assert.equal(out.permissionDecision, "ask");
  lowers(out.permissionDecisionReason, "target shop-api main was prod, now dev");
  assert.equal(run({ file_path: map, old_string: '"dev": "dev"', new_string: '"dev": "staging"' }), "");
  assert.match(readFileSync(map, "utf8"), /"main": "prod"/);
});
