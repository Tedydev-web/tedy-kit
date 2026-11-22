import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { UNDIFFABLE_TIER_REASON, evaluate } from "../gates/profile-guard-gate.mjs";
import { BASE, DEPLOY, clone } from "./deploy-inventory-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const TRACKER = { type: "github", project: 7 };

function places() {
  const profile = tempDir("tedy-map-guard-profile-");
  const release = tempDir("tedy-map-guard-release-");
  const state = tempDir("tedy-map-guard-state-");
  writeFileSync(join(profile, "config.json"), "{}");
  writeFileSync(join(profile, "rules.md"), "# rules\n");
  mkdirSync(join(profile, "projects", "shop"), { recursive: true });
  const map = join(profile, "projects", "shop.json");
  const before = { ...clone(BASE), repos: [{ path: "fe", role: "FE" }, { path: "api", role: "BE", readonly: true }], tracker: TRACKER, deploy: clone(DEPLOY) };
  writeFileSync(map, `${JSON.stringify(before, null, 2)}\n`);
  writeFileSync(join(profile, "projects", "shop", "review-calibration.md"), "# ledger\n");
  const check = (tool_name, tool_input, cwd = "/") => evaluate({ tool_name, tool_input, cwd }, { profile, release, state });
  const write = (change) => check("Write", { file_path: map, content: JSON.stringify(change(clone(before))) });
  return { profile, map, check, write };
}

const weakens = (reason, what) => assert.match(reason ?? "", new RegExp(`weakens a project map \\([^)]*${what}`));

test("an Edit that turns a readonly repo writable asks and names the repo", () => {
  const { map, check } = places();
  weakens(check("Edit", { file_path: map, old_string: '"readonly": true', new_string: '"readonly": false' }), "repo api is no longer readonly");
});

test("a Write that drops a readonly repo, the tracker or the deploy block asks", () => {
  const { write } = places();
  weakens(write((map) => ({ ...map, repos: map.repos.slice(0, 1) })), "repo api is no longer readonly");
  weakens(write((map) => ({ ...map, tracker: false })), "the tracker is removed");
  weakens(write((map) => {
    delete map.deploy;
    return map;
  }), "the deploy block is removed");
});

test("edits that keep or strengthen the map's checks pass", () => {
  const { map, check, write } = places();
  assert.equal(check("Edit", { file_path: map, old_string: '"name": "shop"', new_string: '"name": "shop", "description": "the shop"' }), null);
  assert.equal(write((value) => ({ ...value, repos: value.repos.map((repo) => ({ ...repo, readonly: true })) })), null);
  assert.equal(write((value) => ({ ...value, tracker: { ...TRACKER, project: 8 } })), null);
});

test("Bash that deletes or restores a map's side folder or the projects folder asks", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `rm -rf ${join(projects, "shop")}/` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `rm ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `git -C ${profile} checkout -- projects` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `cat ${join(projects, "shop", "review-calibration.md")}` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} log --oneline -- projects` }), null);
});

test("a destructive command on a folder that holds the maps asks, while reads and the setup commit pass", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `git -C ${profile} reset --hard` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: "git checkout -- ." }, profile), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `rm -rf ${profile}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `mv ${projects} /tmp/elsewhere` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `find ${projects} -name '*.json'` }), null);
  assert.equal(check("Bash", { command: `find ${projects} -name '*.json' -delete` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: "git log --oneline -- projects" }, profile), null);
  assert.equal(check("Bash", { command: `git -C ${profile} add projects/shop.json` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} commit -m "feat: update shop project map"` }), null);
});

test("reads and the profile commit from inside the projects folder pass, so the guard asks only for a command that names a real path there", () => {
  const { profile, check } = places();
  const projects = join(profile, "projects");
  assert.equal(check("Bash", { command: `sed -n 1,20p ${join(projects, "shop", "review-calibration.md")}` }), null);
  assert.equal(check("Bash", { command: "node -e 'console.log(1)'" }, projects), null);
  assert.equal(check("Bash", { command: "git add shop/review-calibration.md" }, projects), null);
  assert.equal(check("Bash", { command: `git -C ${profile} stash list` }), null);
  assert.equal(check("Bash", { command: `git -C ${profile} stash` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `sed -i s/a/b/ ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
  assert.equal(check("Bash", { command: `cp /tmp/ledger.md ${join(projects, "shop", "review-calibration.md")}` }), UNDIFFABLE_TIER_REASON);
});

test("project-map.mjs set asks before it turns a repo writable or removes the tracker", () => {
  const { check } = places();
  const set = (...args) => check("Bash", { command: `node /k/plugin/scripts/project-map.mjs set shop ${args.join(" ")}` });
  assert.equal(set("repos.1.readonly", "false"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("repos.1", "null"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("tracker", "false"), UNDIFFABLE_TIER_REASON);
  assert.equal(set("repos.1.readonly", "true"), null);
  assert.equal(set("repos.0.branch", "main"), null);
});
