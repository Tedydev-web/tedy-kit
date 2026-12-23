import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { noMapHint } from "../lib/project-marker.mjs";

const SCRIPT = new URL("../lib/project-map.mjs", import.meta.url).pathname;

function gitRepo() {
  const repo = tempDir("tedy-v085-standalone-");
  const init = spawnSync("git", ["init", "-q", repo], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } });
  assert.equal(init.status, 0, init.stderr);
  return repo;
}

test("resolve in a git repository without a map says the dev and tester roles carry on, and does not end on a bare setup order", () => {
  const repo = gitRepo();
  const profile = tempDir("tedy-v085-standalone-profile-");
  const missing = spawnSync(process.execPath, [SCRIPT, "resolve", repo], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile } });
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, new RegExp(`^no project map in ${join(profile, "projects")} covers `));
  assert.match(missing.stdout, /\/tedy:dev and \/tedy:tester carry on in this repository without a map/);
  assert.match(missing.stdout, /say in the report that no map was active/);
  assert.match(missing.stdout, /setup-flow\.md/);
  assert.doesNotMatch(missing.stdout.trim(), /; run \/tedy:setup$/);
});

test("outside a git repository, below a marker and above mapped projects the hint is unchanged", () => {
  const plain = tempDir("tedy-v085-plain-");
  assert.equal(noMapHint("/elsewhere", [], SCRIPT), "run /tedy:setup");
  assert.equal(noMapHint(plain, [], SCRIPT), "run /tedy:setup");
  const repo = gitRepo();
  assert.equal(noMapHint(join(repo, ".git"), [], SCRIPT), "run /tedy:setup");
  const child = join(repo, "apps/web");
  mkdirSync(child, { recursive: true });
  const below = noMapHint(repo, [{ file: "web.json", map: { name: "web", paths: [child] } }], SCRIPT);
  assert.match(below, /^maps below it: web /);
  assert.doesNotMatch(below, /carry on in this repository/);
});
