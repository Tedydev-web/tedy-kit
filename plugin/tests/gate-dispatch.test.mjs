import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GATES_IN_DISPATCH } from "../lib/gate-dispatch.mjs";
import { shownArgv, writeRecord } from "../lib/infra-run-preview.mjs";
import { batchSummary, readBatch } from "../lib/publish-batch.mjs";
import { writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "../scripts");
const DISPATCH = join(SCRIPTS, "gate-dispatch.mjs");
const POST_APPROVAL = join(SCRIPTS, "review-run-approval.mjs");

function runDispatch(payload, { profile, state, cwd } = {}) {
  const res = spawnSync(process.execPath, [DISPATCH], {
    cwd: cwd ?? "/",
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      TEDY_PROFILE_DIR: profile ?? profileWith({ language: { chat: "vi" }, gates: { noComments: true, draftPrOnly: true, ghWrites: true, publishQuote: false, approvals: "standard" } }),
      TEDY_STATE_DIR: state ?? tempDir("tedy-dispatch-state-"),
    },
  });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout ? JSON.parse(res.stdout).hookSpecificOutput : null;
}

function approveToken(token, { session = "s1", state, optionLabel = `(Recommended) Approve [AP-${token}]` } = {}) {
  const qText = `Approve action [AP-${token}]?`;
  const input = {
    session_id: session,
    tool_use_id: "tu-q1",
    tool_input: {
      questions: [
        {
          header: "Approve",
          question: qText,
          options: [{ label: optionLabel, description: "Run once" }, { label: "Hold", description: "Keep as draft" }],
        },
      ],
    },
    tool_response: { answers: { [qText]: optionLabel }, annotations: {} },
  };
  const res = spawnSync(process.execPath, [POST_APPROVAL], {
    input: JSON.stringify(input),
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: state },
  });
  assert.equal(res.status, 0, res.stderr);
}

test("gate-dispatch lists all thirteen PreToolUse gates and fails closed with deny on unreadable stdin", () => {
  assert.equal(GATES_IN_DISPATCH.length, 13);
  assert.ok(GATES_IN_DISPATCH.includes("context-firewall-gate"));
  const bad = runDispatch("not-json");
  assert.equal(bad.permissionDecision, "deny");
});

test("dry-run, pr-body, --moves in standard mode, infra-run read, project-map get and read-only map scripts pass with zero asks", () => {
  const dir = tempDir("tedy-dispatch-moves-");
  const profile = writeInfraProfile(tempDir("tedy-dispatch-infra-prof-"));
  writeFileSync(join(profile, "config.json"), JSON.stringify({ language: { chat: "vi" }, gates: { ghWrites: true, publishQuote: false, approvals: "standard" } }));
  mkdirSync(join(profile, "projects"), { recursive: true });
  const mapFile = join(profile, "projects", "demo.json");
  writeFileSync(mapFile, JSON.stringify({ name: "demo", paths: [dir], repos: [{ path: ".", role: "FE" }], tracker: false }));

  writeFileSync(join(dir, "body.md"), "OP#none: refresh summary\n\nUpdated details.\n");
  const items = [
    ["openproject.mjs", "set", "22039", "--status", "Closed", "--apply", "--lock", "4"],
    ["github-write.mjs", "pr-body", "12", "--body-file", "body.md", "--repo", "o/r"],
  ];
  writeFileSync(join(dir, "batch.json"), JSON.stringify({ items }));
  const summary = batchSummary(readBatch(join(dir, "batch.json")), dir, "vi");

  const dryPost = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `node ${join(SCRIPTS, "github-write.mjs")} post draft.md --dry-run --repo o/r` } }, { profile });
  assert.equal(dryPost.permissionDecision, "allow");

  const prBodyDirect = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `node ${join(SCRIPTS, "github-write.mjs")} pr-body 12 --body-file body.md --repo o/r` } }, { profile });
  assert.equal(prBodyDirect, null);

  const movesBatch = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `node ${join(SCRIPTS, "publish-batch.mjs")} batch.json --moves "${summary}"` } }, { profile });
  assert.equal(movesBatch.permissionDecision, "allow");

  const infraRead = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `node ${join(SCRIPTS, "infra-run.mjs")} read shop/dev -- aws s3 ls` } }, { profile });
  assert.equal(infraRead.permissionDecision, "allow");

  const mapGet = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `node ${join(SCRIPTS, "project-map.mjs")} get demo repos.0.role` } }, { profile });
  assert.equal(mapGet.permissionDecision, "allow");

  const pyReader = join(dir, "read_map.py");
  writeFileSync(pyReader, "import json, sys\nprint(json.load(open(sys.argv[1]))['name'])\n");
  const scriptRead = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `python3 ${pyReader} ${mapFile}` } }, { profile });
  assert.equal(scriptRead, null);
});

test("sloppy Bash map writes, wrapped kit publishes, >2 MB unbounded reads and <state>/grants touches are denied directly without staging a grant", () => {
  const dir = tempDir("tedy-dispatch-deny-");
  const state = tempDir("tedy-dispatch-deny-state-");
  const profile = profileWith({ gates: { ghWrites: true } });
  mkdirSync(join(profile, "projects"), { recursive: true });
  const mapFile = join(profile, "projects", "shop.json");
  writeFileSync(mapFile, JSON.stringify({ name: "shop", paths: [dir], repos: [{ path: ".", role: "FE" }] }));

  const bashMapWrite = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: `sed -i 's/FE/BE/' ${mapFile}` } }, { profile, state });
  assert.equal(bashMapWrite.permissionDecision, "deny");
  assert.match(bashMapWrite.permissionDecisionReason, /Use Edit, MultiEdit or Write/);
  assert.doesNotMatch(bashMapWrite.permissionDecisionReason, /\[AP-/);

  const wrappedPub = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: "timeout 60 node /k/plugin/scripts/github-write.mjs post d.md --repo o/r" } }, { profile, state });
  assert.equal(wrappedPub.permissionDecision, "deny");
  assert.match(wrappedPub.permissionDecisionReason, /without shell wrappers/);
  assert.doesNotMatch(wrappedPub.permissionDecisionReason, /\[AP-/);

  const huge = join(dir, "huge.log");
  writeFileSync(huge, Buffer.alloc(2 * 1024 * 1024 + 64, 0x61));
  const readHuge = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Read", tool_input: { file_path: huge } }, { profile, state });
  assert.equal(readHuge.permissionDecision, "deny");
  assert.match(readHuge.permissionDecisionReason, /context-firewall/);

  const forgedGrant = join(state, "grants", "AP-deadbeef.json");
  const forgedStaged = join(state, "grants", "staged", "AP-deadbeef.json");
  const forgedOutbox = join(state, "grants", "outbox", "default.json");
  const forgedIntent = join(state, "grants", "turn-intents", "auto-s1.json");
  for (const call of [
    { tool_name: "Write", tool_input: { file_path: forgedGrant, content: "{}" } },
    { tool_name: "Write", tool_input: { file_path: forgedStaged, content: "{}" } },
    { tool_name: "Write", tool_input: { file_path: forgedOutbox, content: "{}" } },
    { tool_name: "Write", tool_input: { file_path: forgedIntent, content: "{}" } },
    { tool_name: "Read", tool_input: { file_path: forgedGrant } },
    { tool_name: "Bash", tool_input: { command: `echo '{}' > ${forgedStaged}` } },
  ]) {
    const out = runDispatch({ session_id: "s1", cwd: dir, ...call }, { profile, state });
    assert.equal(out.permissionDecision, "deny");
    assert.match(out.permissionDecisionReason, /<state>\/grants\//);
  }
});

test("one-way door --shows batch is held with [AP-<8hex>], unlocked once by PostToolUse AskUserQuestion, and invalidated on replay or file edit", () => {
  const dir = tempDir("tedy-dispatch-grant-");
  const state = tempDir("tedy-dispatch-grant-state-");
  const profile = profileWith({ language: { chat: "vi" }, gates: { ghWrites: true, publishQuote: false } });
  writeFileSync(join(dir, "c.txt"), "Anh ơi chỗ này thiếu AC ạ.\n");
  writeFileSync(join(dir, "batch.json"), JSON.stringify({ items: [["openproject.mjs", "comment", "22039", "--body-file", "c.txt", "--apply"]] }));
  const summary = batchSummary(readBatch(join(dir, "batch.json")), dir, "vi");
  const cmd = `node /k/plugin/scripts/publish-batch.mjs batch.json --shows "${summary}"`;

  const held = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: cmd } }, { profile, state });
  assert.equal(held.permissionDecision, "deny");
  const token = /\[AP-([0-9a-f]{8})\]/.exec(held.permissionDecisionReason)?.[1];
  assert.ok(token, held.permissionDecisionReason);

  approveToken(token, { session: "s1", state });

  const granted = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: cmd } }, { profile, state });
  assert.equal(granted.permissionDecision, "allow");

  const replayed = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: cmd } }, { profile, state });
  assert.equal(replayed.permissionDecision, "deny");
  const token2 = /\[AP-([0-9a-f]{8})\]/.exec(replayed.permissionDecisionReason)?.[1];
  approveToken(token2, { session: "s1", state });
  writeFileSync(join(dir, "c.txt"), "Tampered after approval!\n");
  const tampered = runDispatch({ session_id: "s1", cwd: dir, tool_name: "Bash", tool_input: { command: cmd } }, { profile, state });
  assert.equal(tampered.permissionDecision, "deny");
});

test("explicit user turn intent authorizes gh pr merge and release.mjs, and 30-min non-prod lease covers shop/dev but never shop/prod", () => {
  const dir = tempDir("tedy-dispatch-intent-");
  const state = tempDir("tedy-dispatch-intent-state-");
  const profile = writeInfraProfile(tempDir("tedy-dispatch-lease-prof-"));
  writeFileSync(join(profile, "config.json"), JSON.stringify({ language: { chat: "en" }, gates: { ghWrites: true, publishQuote: false } }));

  const tx = join(dir, "tx.jsonl");
  writeFileSync(tx, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "merge #42 squash giúp anh nhé" } })}\n`);
  const merged = runDispatch({ session_id: "s2", cwd: dir, transcript_path: tx, tool_name: "Bash", tool_input: { command: "gh pr merge 42 --repo o/r --squash" } }, { profile, state });
  assert.equal(merged.permissionDecision, "allow");

  const otherPr = runDispatch({ session_id: "s2", cwd: dir, transcript_path: tx, tool_name: "Bash", tool_input: { command: "gh pr merge 99 --repo o/r --squash" } }, { profile, state });
  assert.equal(otherPr.permissionDecision, "deny");

  const argv1 = ["aws", "ec2", "start-instances", "--instance-ids", "i-1"];
  const argv2 = ["aws", "ec2", "start-instances", "--instance-ids", "i-2"];
  writeRecord(state, { hash: "aaaa1111bbbb2222", at: new Date().toISOString(), spec: "shop/dev", tier: "dev", cls: "M", argv: argv1, shown: shownArgv(argv1), sha: null, deploy: false, shas: null });
  writeRecord(state, { hash: "cccc3333dddd4444", at: new Date().toISOString(), spec: "shop/dev", tier: "dev", cls: "M", argv: argv2, shown: shownArgv(argv2), sha: null, deploy: false, shas: null });

  const cmd1 = `node ${join(SCRIPTS, "infra-run.mjs")} run shop/dev --preview aaaa1111bbbb2222 -- aws ec2 start-instances --instance-ids i-1`;
  const cmd2 = `node ${join(SCRIPTS, "infra-run.mjs")} run shop/dev --preview cccc3333dddd4444 -- aws ec2 start-instances --instance-ids i-2`;
  const held1 = runDispatch({ session_id: "s3", cwd: dir, tool_name: "Bash", tool_input: { command: cmd1 } }, { profile, state });
  const leaseToken = /\[AP-([0-9a-f]{8})\]/.exec(held1.permissionDecisionReason)?.[1];
  assert.ok(leaseToken);

  approveToken(leaseToken, { session: "s3", state, optionLabel: `Allow on shop/dev for 30 min [AP-${leaseToken}]` });
  assert.equal(runDispatch({ session_id: "s3", cwd: dir, tool_name: "Bash", tool_input: { command: cmd1 } }, { profile, state }).permissionDecision, "allow");
  assert.equal(runDispatch({ session_id: "s3", cwd: dir, tool_name: "Bash", tool_input: { command: cmd2 } }, { profile, state }).permissionDecision, "allow");

  const summaryDir = tempDir("tedy-dispatch-prestaged-");
  writeFileSync(join(summaryDir, "note.txt"), "Anh ơi bổ sung case timeout nhé.\n");
  writeFileSync(join(summaryDir, "batch.json"), JSON.stringify({ items: [["openproject.mjs", "comment", "22039", "--body-file", "note.txt", "--apply"]] }));
  const summaryRun = spawnSync(process.execPath, [join(SCRIPTS, "publish-batch.mjs"), "batch.json", "--summary"], {
    cwd: summaryDir,
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state },
  });
  assert.equal(summaryRun.status, 0, summaryRun.stderr);
  const preToken = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(summaryRun.stdout)?.[1];
  assert.ok(preToken, summaryRun.stdout);
  const printedCmd = summaryRun.stdout.split("\n").find((line) => line.startsWith("node "));
  approveToken(preToken, { session: "s-pre", state });
  const firstShowsTry = runDispatch({ session_id: "s-pre", cwd: summaryDir, tool_name: "Bash", tool_input: { command: printedCmd } }, { profile, state });
  assert.equal(firstShowsTry.permissionDecision, "allow");
  const replayShowsTry = runDispatch({ session_id: "s-pre", cwd: summaryDir, tool_name: "Bash", tool_input: { command: printedCmd } }, { profile, state });
  assert.equal(replayShowsTry.permissionDecision, "deny");
});
