import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describeOneWayDoor, extractGhPrIntent, holdOrAllow, recordActionGrants } from "../lib/action-grant.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const OUTBOX_SCRIPT = new URL("../scripts/outbox.mjs", import.meta.url).pathname;
const PUBLISH_BATCH_SCRIPT = new URL("../scripts/publish-batch.mjs", import.meta.url).pathname;

function writeUserPrompt(file, content, timestamp = "2026-12-17T04:48:58.000Z") {
  writeFileSync(file, `${JSON.stringify({ type: "user", timestamp, message: { content } })}\n`);
}

test("userTurnAuthorized handles Vietnamese/English merge fillers, multi-PR lists, implied draft ready, workspace-child cd, and T3 wrappers", () => {
  const state = tempDir("tedy-merge-ux-state-");
  const workspace = tempDir("tedy-merge-ux-ws-");
  const childRepo = join(workspace, "app-fe");
  mkdirSync(join(childRepo, ".git"), { recursive: true });
  const tx = join(workspace, "session.jsonl");

  writeUserPrompt(tx, "merged luôn #1148 #1149 và update status task cho tôi đi", "2026-12-17T03:49:55.000Z");

  for (const pr of ["1148", "1149"]) {
    const ready = holdOrAllow(
      {
        session_id: "s-multi",
        transcript_path: tx,
        cwd: workspace,
        tool_name: "Bash",
        tool_input: { command: `cd "${childRepo}" && gh pr ready ${pr} 2>&1 | tail -1` },
      },
      "ready",
      { state },
    );
    assert.equal(ready.allow, true, `ready #${pr} should pass via implied merge user-intent`);
    assert.equal(ready.via, "user-intent");

    const merge = holdOrAllow(
      {
        session_id: "s-multi",
        transcript_path: tx,
        cwd: childRepo,
        tool_name: "Bash",
        tool_input: { command: `gh pr merge ${pr} --squash --match-head-commit abc1234 2>&1` },
      },
      "merge",
      { state },
    );
    assert.equal(merge.allow, true, `merge #${pr} should pass via user-intent`);
    assert.equal(merge.via, "user-intent");

    const replayMerge = holdOrAllow(
      {
        session_id: "s-multi",
        transcript_path: tx,
        cwd: childRepo,
        tool_name: "Bash",
        tool_input: { command: `gh pr merge ${pr} --squash --match-head-commit abc1234 2>&1` },
      },
      "merge",
      { state },
    );
    assert.equal(replayMerge.allow, false, `replaying merge #${pr} in the same turn must hold`);
  }

  writeUserPrompt(
    tx,
    "<t3_code_instructions>Never auto-merge without consent. Stop and wait.</t3_code_instructions>\n\n#1152 merge luôn giúp anh nhé\n<t3_context version=\"1\">don't merge #1152</t3_context>",
    "2026-12-17T05:00:00.000Z",
  );
  const t3Wrapped = holdOrAllow(
    {
      session_id: "s-t3",
      transcript_path: tx,
      cwd: childRepo,
      tool_name: "Bash",
      tool_input: { command: "gh pr ready 1152 && gh pr merge 1152 --squash" },
    },
    "merge",
    { state },
  );
  assert.equal(t3Wrapped.allow, true);
  assert.equal(t3Wrapped.via, "user-intent");
  assert.equal(t3Wrapped.target, "pr-ready-merge:1152");
});

test("userTurnAuthorized fails closed on implicit PR-less prompts, unrelated task IDs, past/conditional/question phrasing, ready-only intent, negation precedence, and repo mismatches", () => {
  const state = tempDir("tedy-merge-adv-state-");
  const dir = tempDir("tedy-merge-adv-dir-");
  const repoA = join(dir, "repo-a");
  const repoB = join(dir, "repo-b");
  mkdirSync(join(repoA, ".git"), { recursive: true });
  mkdirSync(join(repoB, ".git"), { recursive: true });
  const tx = join(dir, "adv.jsonl");

  const blockedPrompts = [
    ["merged luôn và update status task cho tôi đi", "gh pr merge 1151 --squash"],
    ["merged luôn và update status task #21882 cho tôi đi", "gh pr merge 21882 --squash"],
    ["PR #1146 đã merged rồi, kiểm tra giúp tôi", "gh pr merge 1146 --squash"],
    ["đã merge #1146 rồi, giờ kiểm tra giúp tôi", "gh pr merge 1146 --squash"],
    ["sau khi merge #1146 thì báo tôi", "gh pr merge 1146 --squash"],
    ["nếu merge #1146 thì có conflict không?", "gh pr merge 1146 --squash"],
    ["if we merge #1146, what happens?", "gh pr merge 1146 --squash"],
    ["already merged #1146 yesterday", "gh pr merge 1146 --squash"],
    ["có nên merge #1146 không?", "gh pr merge 1146 --squash"],
    ["merge #1146 được chưa?", "gh pr merge 1146 --squash"],
    ["PR #1146 merged", "gh pr merge 1146 --squash"],
    ["ready #1151 giúp anh", "gh pr merge 1151 --squash"],
    ["merge #1151 đi em. đừng merge #1151 nhé", "gh pr merge 1151 --squash"],
    ["merge #1151 đi em nhưng đừng ready #1151", "gh pr ready 1151"],
    ["merge #1148 2 phút nữa", "gh pr merge 2 --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --repo org/repo-b --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --squash"],
  ];

  blockedPrompts.forEach(([prompt, command], idx) => {
    writeUserPrompt(tx, prompt, `2026-12-17T06:00:${String(idx).padStart(2, "0")}.000Z`);
    const verdict = holdOrAllow(
      { session_id: `s-adv-${idx}`, transcript_path: tx, cwd: repoA, tool_name: "Bash", tool_input: { command } },
      "merge",
      { state },
    );
    assert.equal(verdict.allow, false, `prompt "${prompt}" must NOT authorize "${command}"`);
  });

  writeUserPrompt(tx, "merge org/repo-a#1151 đi em", "2026-12-17T06:10:00.000Z");
  const qualifiedMatch = holdOrAllow(
    { session_id: "s-qual-ok", transcript_path: tx, cwd: repoA, tool_name: "Bash", tool_input: { command: "gh pr merge 1151 --repo org/repo-a --squash" } },
    "merge",
    { state },
  );
  assert.equal(qualifiedMatch.allow, true);

  writeUserPrompt(tx, "merge #1151 đi em", "2026-12-17T06:11:00.000Z");
  const siblingSwitch = holdOrAllow(
    { session_id: "s-sib", transcript_path: tx, cwd: repoA, tool_name: "Bash", tool_input: { command: `cd "${repoB}" && gh pr merge 1151 --squash` } },
    "merge",
    { state },
  );
  assert.equal(siblingSwitch.allow, false, "sibling repo switch without --repo must stay blocked");

  const mismatchedPair = holdOrAllow(
    { session_id: "s-mismatch", transcript_path: tx, cwd: repoA, tool_name: "Bash", tool_input: { command: "gh pr ready 1151 && gh pr merge 9999 --squash" } },
    "merge",
    { state },
  );
  assert.equal(mismatchedPair.allow, false, "ready #1151 && merge #9999 must never pass");

  const extraCommandPair = holdOrAllow(
    { session_id: "s-extra", transcript_path: tx, cwd: repoA, tool_name: "Bash", tool_input: { command: "gh pr ready 1151 && gh pr merge 1151 --squash && echo pwn" } },
    "merge",
    { state },
  );
  assert.equal(extraCommandPair.allow, false, "3-command chain must fail closed");

  const intentParsed = extractGhPrIntent("merge #1148, #1149 nhưng đừng merge #1150");
  assert.equal(intentParsed.merge.has("1148"), true);
  assert.equal(intentParsed.merge.has("1149"), true);
  assert.equal(intentParsed.merge.has("1150"), false);
  assert.equal(intentParsed.negatedMerge.has("1150"), true);
});

test("same-PR ready && merge pairs stage one clear AP card and standalone ready hold hints bundling", () => {
  const state = tempDir("tedy-pair-stage-");
  const cwd = tempDir("tedy-pair-cwd-");
  const pairInput = {
    session_id: "s-pair",
    cwd,
    tool_name: "Bash",
    tool_input: { command: "gh pr ready 1151 --repo org/repo && gh pr merge 1151 --repo org/repo --squash --match-head-commit deadbeef" },
  };
  const desc = describeOneWayDoor(pairInput, "merge", { state });
  assert.equal(desc.summary, "Mark PR org/repo#1151 ready and merge (squash)");

  const held = holdOrAllow(pairInput, "merge", { state, now: 1_000 });
  assert.equal(held.allow, false);
  assert.match(held.reason, /Mark PR org\/repo#1151 ready and merge \(squash\)/);

  const q = `Duyệt ready và squash-merge PR #1151? [AP-${held.token}]`;
  const minted = recordActionGrants(
    {
      session_id: "s-pair",
      tool_input: { questions: [{ question: q, options: [{ label: "(Recommended) Ready & merge PR #1151" }, { label: "Hoãn" }] }] },
      tool_response: { answers: { [q]: "(Recommended) Ready & merge PR #1151" } },
    },
    { state, now: 2_000 },
  );
  assert.deepEqual(minted, [held.token]);
  assert.equal(holdOrAllow(pairInput, "merge", { state, now: 3_000 }).allow, true);

  const readyOnly = holdOrAllow(
    { session_id: "s-ready-hint", cwd, tool_name: "Bash", tool_input: { command: "gh pr ready 1151 --repo org/repo" } },
    "ready",
    { state, now: 4_000 },
  );
  assert.equal(readyOnly.allow, false);
  assert.match(readyOnly.reason, /outbox\.mjs stage --cmd/);
  assert.match(readyOnly.reason, /so the user confirms once instead of twice/);
});

test("outbox.mjs stage -- rejects multi-command quoted strings loudly and publish-batch --summary notes mixed --moves batches", () => {
  const state = tempDir("tedy-outbox-guard-state-");
  const cwd = tempDir("tedy-outbox-guard-cwd-");
  const profile = tempDir("tedy-outbox-guard-profile-");
  writeFileSync(join(profile, "config.json"), JSON.stringify({ language: { chat: "vi" }, gates: { approvals: "standard" } }));

  const badStage = spawnSync(
    process.execPath,
    [OUTBOX_SCRIPT, "stage", "--", "gh pr ready 66 --repo org/repo", "gh pr merge 66 --repo org/repo --squash"],
    { cwd, encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } },
  );
  assert.equal(badStage.status, 2);
  assert.match(badStage.stderr, /repeated --cmd/);

  const goodSingle = spawnSync(
    process.execPath,
    [OUTBOX_SCRIPT, "stage", "--", "gh pr ready 66 --repo org/repo && gh pr merge 66 --repo org/repo --squash"],
    { cwd, encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } },
  );
  assert.equal(goodSingle.status, 0, goodSingle.stderr);
  assert.match(goodSingle.stdout, /Mark PR org\/repo#66 ready and merge \(squash\)/);

  const taskFile = join(cwd, "twin-bug.json");
  writeFileSync(taskFile, JSON.stringify({ items: [{ subject: "[Bug] Example", type: "Bug" }] }));
  const mixedBatch = join(cwd, "mixed.json");
  writeFileSync(
    mixedBatch,
    JSON.stringify({
      items: [
        ["openproject.mjs", "set", "21882", "--status", "Fixed (Dev Done)", "--apply", "--lock", "6"],
        ["openproject.mjs", "apply", taskFile, "--project", "183"],
      ],
    }),
  );
  const summaryRun = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, mixedBatch, "--summary"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile },
  });
  assert.equal(summaryRun.status, 0, summaryRun.stderr);
  assert.match(summaryRun.stdout, /Approval token: \[AP-[0-9a-f]{8}\]/);
  assert.match(summaryRun.stdout, /1 of 2 item\(s\) are reversible --moves/);
});
