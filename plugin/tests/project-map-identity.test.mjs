import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalRemote, resolveMap } from "../lib/project-map.mjs";
import { evaluate } from "../gates/git-gate.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const mapFile = (data) => `# Project map\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function project(remoteUrl = "git@github.com:acme/shop-fe.git") {
  const root = tempDir("tedy-identity-ws-");
  const fe = join(root, "fe");
  mkdirSync(fe);
  execFileSync("git", ["init", "-q", "-b", "main", fe]);
  git(fe, "commit", "-q", "--allow-empty", "-m", "init");
  git(fe, "remote", "add", "origin", remoteUrl);
  const maps = tempDir("tedy-identity-maps-");
  writeFileSync(join(maps, "shop.md"), mapFile({ name: "shop", paths: [root], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" } }));
  return { root, fe, maps };
}

test("a worktree outside every map path resolves to the map of its repository through git's common dir", () => {
  const { fe, maps } = project();
  const outside = join(tempDir("tedy-identity-t3-"), "thread-1");
  git(fe, "worktree", "add", "-q", "-b", "thread-1", outside);
  assert.equal(resolveMap(outside, maps)?.map.name, "shop");
  assert.equal(resolveMap(join(outside), maps)?.by, "repository");
  assert.equal(resolveMap(fe, maps)?.by, "path");
});

test("a separate clone outside every map path resolves through its origin remote, whatever the URL form", () => {
  const { maps } = project("git@github.com:acme/shop-fe.git");
  const clone = tempDir("tedy-identity-clone-");
  execFileSync("git", ["init", "-q", clone]);
  git(clone, "remote", "add", "origin", "https://github.com/Acme/shop-fe");
  assert.equal(resolveMap(clone, maps)?.map.name, "shop");
  assert.equal(normalRemote("ssh://git@github.com/acme/shop-fe.git/"), "github.com/acme/shop-fe");
  assert.equal(normalRemote("git@github.com:acme/shop-fe.git"), "github.com/acme/shop-fe");
  assert.equal(normalRemote(["https://token", "github.com/acme/shop-fe"].join("@")), "github.com/acme/shop-fe");
});

test("the identity fallback never guesses: two maps listing the same repository, an unrelated repository and a plain folder resolve to nothing", () => {
  const { root, maps } = project();
  writeFileSync(join(maps, "shop-copy.md"), mapFile({ name: "shop-copy", paths: [`${root}-elsewhere`], repos: [{ path: join(root, "fe"), role: "FE" }], language: { pr_review: "en" } }));
  const clone = tempDir("tedy-identity-ambiguous-");
  execFileSync("git", ["init", "-q", clone]);
  git(clone, "remote", "add", "origin", "git@github.com:acme/shop-fe.git");
  assert.equal(resolveMap(clone, maps), null);
  const other = tempDir("tedy-identity-other-");
  execFileSync("git", ["init", "-q", other]);
  git(other, "remote", "add", "origin", "git@github.com:acme/else.git");
  assert.equal(resolveMap(other, maps), null);
  assert.equal(resolveMap(tempDir("tedy-identity-plain-"), maps), null);
  assert.equal(resolveMap("/does/not/exist", maps), null);
});

function cli(args, map, cwd) {
  const profile = tempDir("tedy-explain-profile-");
  mkdirSync(join(profile, "projects"));
  writeFileSync(join(profile, "projects", "shop.md"), mapFile(map));
  return spawnSync(process.execPath, [new URL("../lib/project-map.mjs", import.meta.url).pathname, ...args], { encoding: "utf8", cwd, env: { ...process.env, TEDY_PROFILE_DIR: profile } });
}

test("explain prints each key with its one-line meaning and its value, and one key on request", () => {
  const root = tempDir("tedy-explain-ws-");
  const map = { name: "shop", paths: [root], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "vi" }, tracker: { type: "openproject", instance: "https://tracker.example.com", project: 7, rules: ["Name a branch fix/<slug>."] } };
  const all = cli(["explain"], map, root);
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /^shop\.md, map version 1$/m);
  assert.match(all.stdout, /^name: same as the map's file name without \.json = "shop"$/m);
  assert.match(all.stdout, /^language\.tracker: language of work item subjects and descriptions = \(unset, en\)$/m);
  assert.match(all.stdout, /^tracker\.flow: status flow keyed by work item type = \(unset\)$/m);
  assert.match(all.stdout, /^repos\[\]\.role: FE, BE, contract, admin-FE, admin-BE, prototype, or any other word$/m);
  assert.doesNotMatch(all.stdout, /sessions|jobs/);
  const one = cli(["explain", "tracker.rules"], map, root);
  assert.equal(one.stdout, 'tracker.rules: the project\'s own process rules that dev and pm follow = ["Name a branch fix/<slug>."]\n');
  const unknown = cli(["explain", "tracker.flwo"], map, root);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /tracker\.flwo is not a map key; `project-map\.mjs explain` lists them/);
});

test("explain lists the tracker's split, subject tag and task word ceiling keys, and the schema checks their types", () => {
  const root = tempDir("tedy-explain-lint-");
  const map = { name: "shop", paths: [root], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" }, tracker: { type: "openproject", split: { ui: "^\\[FE\\]", wire: "^\\[FE\\] Wire\\b" }, task_word_ceiling: 220 } };
  const all = cli(["explain"], map, root);
  assert.equal(all.status, 0, all.stderr);
  const line = (key) => all.stdout.split("\n").find((text) => text.startsWith(`${key}: `)) ?? `${key} is not listed`;
  assert.ok(line("tracker.split").endsWith(` = ${JSON.stringify(map.tracker.split)}`), line("tracker.split"));
  assert.ok(line("tracker.split.ui").endsWith(` = ${JSON.stringify(map.tracker.split.ui)}`), line("tracker.split.ui"));
  assert.ok(line("tracker.split.wire").endsWith(` = ${JSON.stringify(map.tracker.split.wire)}`), line("tracker.split.wire"));
  assert.ok(line("tracker.subject_tag").endsWith(" = (unset, ^\\[[^\\]]{1,12}\\]\\s)"), line("tracker.subject_tag"));
  assert.ok(line("tracker.task_word_ceiling").endsWith(" = 220"), line("tracker.task_word_ceiling"));
  assert.ok(line("tracker.story_word_ceiling").endsWith(" = (unset, 180)"), line("tracker.story_word_ceiling"));
  assert.ok(line("tracker.epic_word_ceiling").endsWith(" = (unset, 300)"), line("tracker.epic_word_ceiling"));
  assert.deepEqual(validateMap({ name: "a", paths: ["/w"], repos: [], language: { pr_review: "en" }, tracker: { story_word_ceiling: "180", epic_word_ceiling: 300 } }).map((finding) => `${finding.status} ${finding.path}`), ["fail tracker.story_word_ceiling"]);
  const bare = { name: "a", paths: ["/w"], repos: [], language: { pr_review: "en" } };
  assert.deepEqual(validateMap({ ...bare, tracker: map.tracker }), []);
  assert.deepEqual(validateMap({ ...bare, tracker: { split: { ui: 1, wire: "x" }, subject_tag: [], task_word_ceiling: "220" } }).map((finding) => `${finding.status} ${finding.path}`), ["fail tracker.split.ui", "fail tracker.subject_tag", "fail tracker.task_word_ceiling"]);
});

test("explain prints no secret, even one pasted into the map by mistake", () => {
  const root = tempDir("tedy-explain-secret-");
  const token = ["ghp", "_", "a".repeat(36)].join("");
  const map = { name: "shop", paths: [root], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" }, tracker: { type: "openproject", instance: `https://u:${token}@tracker.example.com` } };
  const out = cli(["explain", "tracker.instance"], map, root);
  assert.equal(out.status, 0, out.stderr);
  assert.doesNotMatch(out.stdout, new RegExp(token));
});

test("a map carries a version: missing means 1, the current one, and doctor names it; a newer one fails", () => {
  const bare = { name: "a", paths: ["/w"], repos: [], language: { pr_review: "en" } };
  assert.deepEqual(validateMap({ ...bare, version: 1 }), []);
  assert.equal(validateMap({ ...bare, version: "1" })[0].status, "fail");
  const root = tempDir("tedy-version-ws-");
  const base = { name: "shop", paths: [root], repos: [], language: { pr_review: "en" } };
  assert.match(cli(["doctor", root], base, root).stdout, /^ok map version: 1 \(unset means 1\), the current version; no migration is pending$/m);
  const newer = cli(["doctor", root], { ...base, version: 2 }, root);
  assert.equal(newer.status, 1);
  assert.match(newer.stdout, /^fail map version: 2 is newer than this kit's 1; update the plugin$/m);
});

test("git-gate finds the tracked map of a worktree outside its paths, so a PR there still needs its work item", () => {
  const { root, fe } = project();
  const maps = tempDir("tedy-identity-gate-maps-");
  writeFileSync(join(maps, "shop.md"), mapFile({ name: "shop", paths: [root], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" }, tracker: { type: "openproject", project: 7 } }));
  const outside = join(tempDir("tedy-identity-gate-t3-"), "thread-2");
  git(fe, "worktree", "add", "-q", "-b", "thread-2", outside);
  const create = (body) => evaluate(`gh pr create --draft --base main --title "fix: x" --body ${body}`, outside, { projectsDir: maps });
  const refused = create('""');
  assert.equal(refused.allow, false);
  assert.match(refused.reason, /OP#<id>/);
  assert.deepEqual(create('"OP#21453"'), { allow: true });
});

test("prd-section reads the map's prd.heading before it fetches, and a bad pattern fails plainly", () => {
  const root = tempDir("tedy-prd-cli-ws-");
  const profile = tempDir("tedy-prd-cli-profile-");
  mkdirSync(join(profile, "projects"));
  writeFileSync(join(profile, "projects", "shop.md"), mapFile({ name: "shop", paths: [root], repos: [], language: { pr_review: "en" }, prd: { doc: "d", heading: "^(UC" } }));
  const run = spawnSync(process.execPath, [new URL("../lib/prd-section.mjs", import.meta.url).pathname, "find", "d", "t", "UC_SW_01"], { encoding: "utf8", cwd: root, env: { ...process.env, TEDY_PROFILE_DIR: profile } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^prd-section: prd\.heading "\^\(UC" is not a valid regular expression/m);
});
