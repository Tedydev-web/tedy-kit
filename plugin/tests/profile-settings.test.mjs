import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setConfig, setMapValue, showConfig } from "../lib/profile-settings.mjs";
import { evaluate as guard } from "../gates/profile-guard-gate.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

test("show prints every setting with its value and whether it is the default or set in config.json", () => {
  const dir = profileWith({ gates: { approvals: "light", noComments: true } });
  const text = showConfig(dir);
  assert.match(text, /^approvals +light +set in config\.json$/m);
  assert.match(text, /^noComments +true +set in config\.json$/m);
  assert.match(text, /^draftPrOnly +false +default$/m);
  assert.match(text, /^chat +en +default$/m);
  assert.match(text, /^reviewRuns +ask +default$/m);
  assert.match(text, /config\.json/);
});

test("set writes one config key, validates it, reports before and after, and refuses an invalid value or unknown key", () => {
  const dir = profileWith({ gates: { ghWrites: true } });
  assert.deepEqual(setConfig(dir, "approvals", "light"), { key: "gates.approvals", before: "standard", after: "light" });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")), { gates: { ghWrites: true, approvals: "light" } });
  assert.deepEqual(setConfig(dir, "chat", "vi"), { key: "language.chat", before: "en", after: "vi" });
  assert.deepEqual(setConfig(dir, "gates.pushExempt", '["~/work/kit"]').after, ["~/work/kit"]);
  assert.deepEqual(setConfig(dir, "reviewRuns", "same-repo"), { key: "gates.reviewRuns", before: "ask", after: "same-repo" });
  assert.match(showConfig(dir), /^reviewRuns +same-repo +set in config\.json$/m);
  assert.throws(() => setConfig(dir, "reviewRuns", "always"), /gates\.reviewRuns must be "ask" or "same-repo"; nothing was written/);
  assert.throws(() => setConfig(dir, "approvals", "yolo"), /gates\.approvals must be "strict", "standard" or "light"; nothing was written/);
  assert.throws(() => setConfig(dir, "colour", "red"), /unknown setting "colour"/);
  assert.equal(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).gates.approvals, "light");
  const fresh = tempDir("tedy-profile-empty-");
  setConfig(fresh, "noComments", "true");
  assert.ok(existsSync(join(fresh, "config.json")));
});

test("with rules.md but no config.json, or a config.json that does not parse, show reports the all-gates-on fallback and set refuses", () => {
  const rulesOnly = tempDir("tedy-profile-rules-");
  writeFileSync(join(rulesOnly, "rules.md"), "# rules\n");
  assert.match(showConfig(rulesOnly), /warning: config\.json is missing while rules\.md exists, so every gate is on and the mode is strict/);
  assert.match(showConfig(rulesOnly), /^noComments +true +fallback$/m);
  assert.match(showConfig(rulesOnly), /^approvals +strict +fallback$/m);
  assert.match(showConfig(rulesOnly), /^reviewRuns +ask +fallback$/m);
  assert.throws(() => setConfig(rulesOnly, "approvals", "light"), /run profile\.mjs init to create it; nothing was written/);
  assert.equal(existsSync(join(rulesOnly, "config.json")), false);
  const broken = profileWith("{ not json");
  assert.match(showConfig(broken), /warning: .*not valid JSON.*every gate is on and the mode is strict until it is fixed/);
  assert.throws(() => setConfig(broken, "approvals", "light"), /not valid JSON.*nothing was written/);
  assert.equal(readFileSync(join(broken, "config.json"), "utf8"), "{ not json");
});

test("project-map set changes one map value by its dotted path, deletes it with null, and refuses a value the schema rejects", () => {
  const dir = tempDir("tedy-maps-");
  const file = join(dir, "w.json");
  writeFileSync(file, JSON.stringify({ version: 1, name: "w", paths: ["/w"], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "vi" } }));
  assert.deepEqual(setMapValue(file, "repos.0.branch", "main"), { key: "repos.0.branch", before: undefined, after: "main" });
  assert.deepEqual(setMapValue(file, "language.tracker", "en").after, "en");
  assert.deepEqual(setMapValue(file, "prd", "false").after, false);
  assert.equal(JSON.parse(readFileSync(file, "utf8")).repos[0].branch, "main");
  assert.deepEqual(setMapValue(file, "repos.0.branch", "null"), { key: "repos.0.branch", before: "main", after: undefined });
  assert.equal("branch" in JSON.parse(readFileSync(file, "utf8")).repos[0], false);
  assert.throws(() => setMapValue(file, "repos", '"fe"'), /repos is a string; expected a list; nothing was written/);
  assert.throws(() => setMapValue(file, "name", "null"), /name is missing; it is required; nothing was written/);
});

test("the profile guard asks once for profile.mjs set and lets show through", () => {
  assert.match(String(guard({ tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/profile.mjs set approvals light" }, cwd: "/w" })), /changes the profile config or rules/);
  assert.match(String(guard({ tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/profile.mjs set reviewRuns same-repo" }, cwd: "/w" })), /changes the profile config or rules/);
  assert.equal(guard({ tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/profile.mjs show" }, cwd: "/w" }), null);
  assert.match(String(guard({ tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/project-map.mjs set w deploy.targets.0.tier dev" }, cwd: "/w" })), /cannot diff for a lowered deploy tier/);
  assert.equal(guard({ tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/project-map.mjs set w language.tracker en" }, cwd: "/w" }), null);
});
