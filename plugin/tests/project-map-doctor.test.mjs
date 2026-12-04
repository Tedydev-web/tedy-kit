import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { degradedRoles, validateMap } from "../lib/project-map-schema.mjs";
import { evaluate } from "../gates/git-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const mapFile = (data) => `# Project map\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;
const BASE = { name: "shop", paths: ["/w/shop"], repos: [{ path: "fe", role: "FE", branch: "dev" }], language: { pr_review: "vi", pr_body: "en", tracker: "en", doc_figma: "vi" }, prd: { files: ["docs"] }, figma: false };
const FLOW = { Task: { start: "In progress", review: "In review", merged: "Merged", revert: "In progress" }, Bug: { start: "In progress", review: "In review", merged: ["Fixed", "Closed"], revert: "In progress", by_role: { Tester: { merged: "Fixed", assign: "author" } } } };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function workspace() {
  const root = tempDir("tedy-doctor-ws-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, join(root, "fe")], { stdio: "ignore" });
  git(join(root, "fe"), "commit", "-q", "--allow-empty", "-m", "init");
  git(join(root, "fe"), "push", "-q", "origin", "main");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return { root, bin };
}

function run(command, map, cwd, { root, bin }) {
  const profile = tempDir("tedy-doctor-profile-");
  mkdirSync(join(profile, "projects"));
  writeFileSync(join(profile, "projects", "shop.md"), mapFile({ ...BASE, paths: [root], repos: [{ path: "fe", role: "FE", branch: "main" }], ...map }));
  return spawnSync(process.execPath, [new URL("../lib/project-map.mjs", import.meta.url).pathname, command, cwd], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: profile } });
}

test("doctor warns that open_questions has no reader and prints the command that removes it", () => {
  const ws = workspace();
  const result = run("doctor", { open_questions: [{ q: "which fee applies", tried: "PRD tab 3" }] }, ws.root, ws);
  assert.match(result.stdout, /warn open_questions: 1 entries that no role reads; move them to the project's docs, then run project-map\.mjs set shop open_questions null/);
  assert.doesNotMatch(run("doctor", {}, ws.root, ws).stdout, /open_questions/);
});

test("the schema check reports unknown keys as warnings and wrong types or values as failures, and leaves the obsolete keys to their own line", () => {
  assert.deepEqual(validateMap({ ...BASE, tracker: { type: "openproject", instance: "https://x", project: 7, rules: [], flow: FLOW, not_started: ["New"] }, team: { "Ledger tab": "Sam" }, sessions: [], jobs: true }), []);
  assert.deepEqual(validateMap({ ...BASE, prd: false, tracker: false }), []);
  const findings = validateMap({ ...BASE, paths: "/w/shop", language: { ...BASE.language, tracker: "fr" }, tracker: { type: "openproject", flwo: {}, flow: { Task: { merged: 3 } } }, colour: "blue" });
  assert.deepEqual(findings.map((finding) => [finding.status, finding.path]), [
    ["fail", "paths"],
    ["fail", "language.tracker"],
    ["warn", "tracker.flwo"],
    ["fail", "tracker.flow.Task.merged"],
    ["warn", "colour"],
  ]);
  assert.match(findings[0].detail, /is a string; expected a list/);
  assert.match(findings[1].detail, /"fr" is not one of vi, en/);
  assert.match(findings[2].detail, /unknown key, ignored by every script; a typo\?/);
});

test("each gap names the role it degrades: no flow stops status moves, a flow without not_started leaves new items, no team leaves pm guessing assignees", () => {
  const roles = (tracker, extra = {}) => degradedRoles({ ...BASE, tracker, ...extra }).map((gap) => [gap.role, gap.ready]);
  assert.deepEqual(roles({ type: "openproject", project: 7, rules: [] }), [["status moves", false], ["pm", "gaps"]]);
  assert.deepEqual(roles({ type: "openproject", project: 7, flow: FLOW }, { team: { a: "b" } }), [["status moves", "gaps"]]);
  assert.deepEqual(roles({ type: "openproject", project: 7, flow: FLOW, not_started: ["New"] }, { team: { a: "b" } }), []);
  assert.deepEqual(roles({ type: "openproject", project: 7, merge_status: { Task: "Merged" }, not_started: ["New"] }, { team: { a: "b" } }), []);
  assert.deepEqual(roles(false), []);
  const [flowGap] = degradedRoles({ ...BASE, tracker: { type: "openproject" } });
  assert.match(flowGap.detail, /no tracker\.flow, so op-status and merged-sweep skip every work item/);
  assert.match(flowGap.detail, /\/tedy:setup update/);
});

test("doctor says READY with gaps and NOT_READY for status moves when the tracker has no flow, and NOT_READY on a wrong type", () => {
  const ws = workspace();
  const noFlow = run("doctor", { tracker: { type: "openproject", project: 7, rules: [] } }, ws.root, ws);
  assert.equal(noFlow.status, 0, noFlow.stdout);
  assert.match(noFlow.stdout, /^READY with gaps$/m);
  assert.match(noFlow.stdout, /^gap status moves: NOT_READY: no tracker\.flow, so op-status and merged-sweep skip every work item/m);
  const clean = run("doctor", { tracker: false }, ws.root, ws);
  assert.equal(clean.status, 0, clean.stdout);
  assert.deepEqual(clean.stdout.split("\n").filter((line) => line.startsWith("gap ")), ["gap devops: READY with gaps: no deploy block, so infra-run.mjs has no <map>/<env> to read, preview or run against and devops works from the repositories' files only; add a deploy block to the map and the hosts, accounts and CI servers it names to the profile's infra.json (project-map.mjs explain lists the deploy keys, project-map.mjs schema infra the infra.json ones)"], clean.stdout);
  assert.match(clean.stdout, /^READY with gaps$/m, clean.stdout);
  const broken = run("doctor", { tracker: false, repos: "fe" }, ws.root, ws);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /^NOT_READY$/m);
  assert.match(broken.stdout, /^fail schema repos: is a string; expected a list/m);
});

test("a cwd in a git repo the map does not list, matched only through the map's broad path, is reported by resolve and doctor; a worktree of a listed repo is not", () => {
  const ws = workspace();
  const sibling = join(ws.root, "gift-shop");
  mkdirSync(sibling);
  execFileSync("git", ["init", "-q", sibling]);
  const resolved = run("resolve", { tracker: false }, join(sibling), ws);
  assert.equal(resolved.status, 0);
  assert.match(resolved.stdout.trim(), /shop\.md$/);
  assert.match(resolved.stderr, /gift-shop is its own git repository, which shop\.md lists in no repos\[\] entry; the map matched only through the path .*; add it to repos with \/tedy:setup update, or give it its own map/);
  assert.match(run("doctor", { tracker: false }, sibling, ws).stdout, /^warn map match: .*gift-shop is its own git repository/m);
  const fe = join(ws.root, "fe");
  git(fe, "worktree", "add", "-q", join(fe, ".claude", "worktrees", "x"));
  assert.equal(run("resolve", { tracker: false }, join(fe, ".claude", "worktrees", "x"), ws).stderr, "");
  assert.equal(run("resolve", { tracker: false }, fe, ws).stderr, "");
});

test("git-gate says in its decision text that a PR outside every map was not checked for a work item, and still allows it", () => {
  const maps = tempDir("tedy-gate-nomap-");
  const verdict = evaluate('gh pr create --draft --body "x"', "/somewhere/else", { projectsDir: maps });
  assert.equal(verdict.allow, true);
  assert.match(verdict.note, /no project map covers \/somewhere\/else, so the work-item check for this PR create did not run/);
  assert.equal(evaluate("git status", "/somewhere/else", { projectsDir: maps }).note, undefined);
  const profile = tempDir("tedy-gate-nomap-profile-");
  const gate = spawnSync(process.execPath, [new URL("../gates/git-gate.mjs", import.meta.url).pathname], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: 'gh pr create --draft --body "x"' }, cwd: "/somewhere/else" }), encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile } });
  assert.equal(gate.status, 0, gate.stderr);
  const output = JSON.parse(gate.stdout).hookSpecificOutput;
  assert.equal(output.permissionDecision, undefined);
  assert.match(output.additionalContext, /work-item check for this PR create did not run/);
});

test("a required key the schema marks is reported missing, so doctor fails on a repo with no path instead of crashing", () => {
  assert.deepEqual(validateMap({ ...BASE, repos: [{ role: "FE" }] }).map((finding) => [finding.status, finding.path, finding.detail]), [["fail", "repos[0].path", "is missing; it is required"]]);
  const ws = workspace();
  const doctor = run("doctor", { tracker: false, repos: [{ role: "FE" }] }, ws.root, ws);
  assert.equal(doctor.status, 1, doctor.stderr);
  assert.match(doctor.stdout, /^fail schema repos\[0\]\.path: is missing; it is required$/m);
});
