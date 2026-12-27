import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/profile-config.mjs";
import { ALL_GATES_ON, gateSwitches } from "../lib/hook-io.mjs";
import { batchSummary, movesOnly, readBatch } from "../lib/publish-batch.mjs";
import { approvalNotice } from "../lib/session-hooks.mjs";
import { evaluate as guard } from "../gates/profile-guard-gate.mjs";
import { releaseProblems } from "../lib/release.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const BATCH_ENTRY = join(HERE, "../scripts/publish-batch.mjs");
const GATE_ENTRY = join(HERE, "../gates/git-gate.mjs");
const MOVE = ["openproject.mjs", "set", "22039", "--status", "Closed", "--assignee", "Lâm Trần", "--apply", "--lock", "4"];
const COMMENT = ["openproject.mjs", "comment", "22039", "--body-file", "a.txt", "--apply"];

function batchIn(items) {
  const dir = tempDir("tedy-approvals-");
  writeFileSync(join(dir, "a.txt"), "Anh ơi task này thiếu AC ạ.\n");
  writeFileSync(join(dir, "batch.json"), JSON.stringify({ items }));
  return dir;
}

function gate(command, dir, approvals) {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir });
  const profile = profileWith({ language: { chat: "vi" }, ...(approvals ? { gates: { approvals } } : {}) });
  const env = { ...process.env, TEDY_STATE_DIR: tempDir("tedy-state-"), TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_SETTINGS: join(tempDir("tedy-settings-"), "settings.json") };
  const out = execFileSync(process.execPath, [GATE_ENTRY], { input, encoding: "utf8", env });
  return out ? JSON.parse(out).hookSpecificOutput : null;
}

test("gates.approvals is strict, standard or light, defaults to standard, and a broken config falls back to strict", () => {
  assert.equal(loadConfig(profileWith({})).gates.approvals, "standard");
  for (const mode of ["strict", "standard", "light"]) assert.equal(loadConfig(profileWith({ gates: { approvals: mode } })).gates.approvals, mode);
  for (const bad of ["auto", true, ""]) assert.throws(() => loadConfig(profileWith({ gates: { approvals: bad } })), /gates\.approvals must be "strict", "standard" or "light"/);
  assert.equal(ALL_GATES_ON.approvals, "strict");
});

test("gates.reviewRuns is ask or same-repo, defaults to ask, and a config the kit cannot read counts as ask", () => {
  assert.equal(loadConfig(profileWith({})).gates.reviewRuns, "ask");
  assert.equal(loadConfig(tempDir("tedy-profile-empty-")).gates.reviewRuns, "ask");
  for (const value of ["ask", "same-repo"]) assert.equal(loadConfig(profileWith({ gates: { reviewRuns: value } })).gates.reviewRuns, value);
  for (const bad of ["always", true, "", null]) assert.throws(() => loadConfig(profileWith({ gates: { reviewRuns: bad } })), /gates\.reviewRuns must be "ask" or "same-repo"/);
  assert.equal(ALL_GATES_ON.reviewRuns, "ask");
  assert.equal(gateSwitches(profileWith({ gates: { reviewRuns: "same-repo" } })).reviewRuns, "same-repo");
  assert.equal(gateSwitches(profileWith('{"gates":{"reviewRuns":"same-repo"},')).reviewRuns, "ask");
  assert.equal(gateSwitches(profileWith({ gates: { reviewRuns: "same-repo", approvals: "yolo" } })).reviewRuns, "ask");
});

test("SessionStart names the approval mode only when it is not the default", () => {
  assert.equal(approvalNotice(profileWith({})), "");
  assert.match(approvalNotice(profileWith({ gates: { approvals: "light" } })), /^tedy approval mode: light \(gates\.approvals\)/);
  assert.match(approvalNotice(profileWith({ gates: { approvals: "strict" } })), /^tedy approval mode: strict/);
  assert.match(approvalNotice(profileWith({ gates: { approvals: "nope" } })), /^tedy approval mode: strict/);
});

test("a batch is moves only when every item sets just status, assignee or accountable on one tracker item or updates a PR body", () => {
  assert.equal(movesOnly([MOVE, ["openproject.mjs", "set", "1", "--status", "Merged", "--apply"]]), true);
  assert.equal(movesOnly([["openproject.mjs", "set", "1", "--accountable", "Tedy", "--apply", "--lock", "3"]]), true);
  assert.equal(movesOnly([["openproject.mjs", "set", "1", "--accountable", "Tedy", "--estimate", "2", "--apply"]]), false);
  assert.equal(movesOnly([MOVE, ["github-write.mjs", "pr-body", "12", "--body-file", "b.md", "--repo", "o/r"]]), true);
  assert.equal(movesOnly([MOVE, COMMENT]), false);
  assert.equal(movesOnly([["openproject.mjs", "set", "1", "--subject", "x", "--apply"]]), false);
  assert.equal(movesOnly([["openproject.mjs", "set", "1", "--status", "Merged", "--estimate", "4", "--apply"]]), false);
  assert.equal(movesOnly([["openproject.mjs", "set", "1", "2", "--status", "Merged", "--apply"]]), false);
  assert.equal(movesOnly([["github-issues.mjs", "set", "7", "--assignee", "x", "--apply"]]), true);
  assert.equal(movesOnly([["github-issues.mjs", "set", "7", "--repo", "acme/other", "--status", "closed", "--apply"]]), false);
  assert.equal(movesOnly([["github-write.mjs", "set", "7", "--assignee", "x", "--apply"]]), false);
  assert.equal(movesOnly([]), false);
});

test("--moves runs a moves-only batch with no prompt in standard and light, and is refused in strict or for any other item", () => {
  const dir = batchIn([MOVE]);
  const summary = batchSummary(readBatch(join(dir, "batch.json")), dir, "vi");
  const command = `node /k/plugin/scripts/publish-batch.mjs batch.json --moves "${summary}"`;
  for (const mode of [undefined, "standard", "light"]) {
    assert.equal(gate(command, dir, mode), null, String(mode));
  }
  const strictDenied = gate(command, dir, "strict");
  assert.equal(strictDenied.permissionDecision, "deny");
  assert.match(strictDenied.permissionDecisionReason, /--moves runs without a prompt only when gates\.approvals is "standard" or "light"/);
  const wrong = gate(`node /k/plugin/scripts/publish-batch.mjs batch.json --moves "${summary.replace("Closed", "Open")}"`, dir, "light");
  assert.equal(wrong.permissionDecision, "deny");
  const mixed = batchIn([MOVE, COMMENT]);
  const mixedSummary = batchSummary(readBatch(join(mixed, "batch.json")), mixed, "vi");
  assert.equal(gate(`node /k/plugin/scripts/publish-batch.mjs batch.json --moves "${mixedSummary}"`, mixed, "light").permissionDecision, "deny");
  assert.equal(gate(`node /k/plugin/scripts/publish-batch.mjs batch.json --shows "${mixedSummary}"`, mixed, "light").permissionDecision, "ask");
});

test("publish-batch --summary prints the --moves form for a moves-only batch in standard and light, and --shows in strict", () => {
  const run = (dir, approvals) => execFileSync(process.execPath, [BATCH_ENTRY, "batch.json", "--summary"], { cwd: dir, encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profileWith({ language: { chat: "vi" }, gates: { approvals } }) } });
  assert.match(run(batchIn([MOVE]), "light"), /batch\.json --moves "/);
  assert.match(run(batchIn([MOVE]), "standard"), /batch\.json --moves "/);
  assert.match(run(batchIn([MOVE]), "strict"), /batch\.json --shows "/);
  assert.match(run(batchIn([MOVE, COMMENT]), "light"), /batch\.json --shows "/);
  let refused = "";
  try {
    execFileSync(process.execPath, [BATCH_ENTRY, "batch.json", "--moves", "x"], { cwd: batchIn([MOVE]), encoding: "utf8", stdio: "pipe", env: { ...process.env, TEDY_PROFILE_DIR: profileWith({ gates: { approvals: "strict" } }) } });
  } catch (error) {
    refused = String(error.stdout) + String(error.stderr);
  }
  assert.match(refused, /refused by publish-batch: nothing was written/);
});

test("the release script refuses a tag that is not vX.Y.Z, a clone off main or dirty, a tag not above plugin.json's version, and the release worktree itself", () => {
  const repo = tempDir("tedy-release-repo-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "plugin/.claude-plugin"), { recursive: true });
  writeFileSync(join(repo, "plugin/.claude-plugin/plugin.json"), JSON.stringify({ version: "1.2.3" }));
  git("add", ".");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "init");
  const elsewhere = tempDir("tedy-release-live-");
  const scan = { denylist: join(tempDir("tedy-release-deny-"), "public-denylist.txt") };
  writeFileSync(scan.denylist, "");
  assert.deepEqual(releaseProblems(repo, "v1.2.3", elsewhere, scan), []);
  assert.deepEqual(releaseProblems(repo, "1.2.3", elsewhere, scan), ["1.2.3 is not a vX.Y.Z tag"]);
  assert.deepEqual(releaseProblems(repo, "v1.2.4", elsewhere, scan), []);
  assert.match(releaseProblems(repo, "v1.2.2", elsewhere, scan).join(), /v1\.2\.2 is not above plugin\.json's 1\.2\.3/);
  assert.match(releaseProblems(repo, "v1.2.3", repo, scan).join(), /this is the release worktree/);
  writeFileSync(join(repo, "dirty.txt"), "x");
  assert.match(releaseProblems(repo, "v1.2.3", elsewhere, scan).join(), /the working tree is not clean/);
});

test("the release script is one approval: the profile guard asks for it, naming the push and the live-root move", () => {
  const reason = guard({ tool_name: "Bash", tool_input: { command: "node plugin/scripts/release.mjs v0.16.0" }, cwd: "/w/tedy-kit" });
  assert.match(String(reason), /releases the kit: tags, pushes main and the tag, and moves the release worktree/);
  assert.equal(guard({ tool_name: "Bash", tool_input: { command: "node plugin/scripts/release.mjs --check v0.16.0" }, cwd: "/w/tedy-kit" }), null);
  assert.equal(gate("node plugin/scripts/release.mjs v0.16.0", tempDir("tedy-release-cwd-")), null);
});
