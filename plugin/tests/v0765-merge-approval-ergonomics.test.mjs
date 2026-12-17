import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describeOneWayDoor, extractGhPrIntent, holdOrAllow, recordActionGrants } from "../lib/action-grant.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const OUTBOX_SCRIPT = new URL("../scripts/outbox.mjs", import.meta.url).pathname;
const PUBLISH_BATCH_SCRIPT = new URL("../scripts/publish-batch.mjs", import.meta.url).pathname;

function writeUserPrompt(file, content, timestamp = "2026-12-17T04:48:58.000Z") {
  writeFileSync(file, `${JSON.stringify({ type: "user", timestamp, message: { content } })}\n`);
}

test("userTurnAuthorized handles Vietnamese/English merge fillers, Unicode multi-PR lists, implied draft ready, workspace-child cd, separator boundaries, and T3 wrappers", () => {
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

  const vaMerge = extractGhPrIntent("merged luôn #1148 và #1149 giúp anh");
  assert.equal(vaMerge.merge.has("1148"), true);
  assert.equal(vaMerge.merge.has("1149"), true);

  const vaReady = extractGhPrIntent("ready #1148 và #1149");
  assert.equal(vaReady.ready.has("1148"), true);
  assert.equal(vaReady.ready.has("1149"), true);
  assert.equal(vaReady.merge.size, 0);

  const sepNewline = extractGhPrIntent("Đã merge #1148\nMerge #1149");
  assert.equal(sepNewline.merge.has("1148"), false);
  assert.equal(sepNewline.merge.has("1149"), true);

  const sepSemi = extractGhPrIntent("Don't merge #1148;merge #1149");
  assert.equal(sepSemi.merge.has("1148"), false);
  assert.equal(sepSemi.negatedMerge.has("1148"), true);
  assert.equal(sepSemi.merge.has("1149"), true);

  writeUserPrompt(
    tx,
    "<t3_code_instructions version=\"1\">Never auto-merge without consent. Stop and wait.</t3_code_instructions>\n\n#1152 merge luôn giúp anh nhé\n<t3_context version=\"1\">don't merge #1152</t3_context>",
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

  writeUserPrompt(tx, "merge #1153 đi em", "2026-12-17T05:05:00.000Z");
  const readyFirst = holdOrAllow(
    { session_id: "s-noburn", transcript_path: tx, cwd: childRepo, tool_name: "Bash", tool_input: { command: "gh pr ready 1153" } },
    "ready",
    { state },
  );
  assert.equal(readyFirst.allow, true);
  const pairAfterReady = holdOrAllow(
    { session_id: "s-noburn", transcript_path: tx, cwd: childRepo, tool_name: "Bash", tool_input: { command: "gh pr ready 1153 && gh pr merge 1153 --squash" } },
    "merge",
    { state },
  );
  assert.equal(pairAfterReady.allow, false, "pair must not re-run ready when ready was already consumed");
  const standaloneMergeAfter = holdOrAllow(
    { session_id: "s-noburn", transcript_path: tx, cwd: childRepo, tool_name: "Bash", tool_input: { command: "gh pr merge 1153 --squash" } },
    "merge",
    { state },
  );
  assert.equal(standaloneMergeAfter.allow, true, "failed pair must not burn standalone merge intent");
});

test("userTurnAuthorized fails closed on implicit prompts, questions, noun/past/conditional clauses, bare counts, repo smuggling, ancestor git repos, and bad pairs", () => {
  const state = tempDir("tedy-merge-adv-state-");
  const dir = tempDir("tedy-merge-adv-dir-");
  const repoA = join(dir, "repo-a");
  const repoB = join(dir, "repo-b");
  const nestedPkg = join(repoA, "packages");
  const nestedSubRepo = join(nestedPkg, "sub-repo");
  mkdirSync(join(repoA, ".git"), { recursive: true });
  mkdirSync(join(repoB, ".git"), { recursive: true });
  mkdirSync(join(nestedSubRepo, ".git"), { recursive: true });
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
    ["I merged #1146 yesterday, check CI", "gh pr merge 1146 --squash"],
    ["We merged #1146 into dev", "gh pr merge 1146 --squash"],
    ["Alice merged #1146", "gh pr merge 1146 --squash"],
    ["Merged pull request #1146 from org/branch", "gh pr merge 1146 --squash"],
    ["Fix PR #1148 merge conflicts", "gh pr merge 1148 --squash"],
    ["Check #1148 merge status", "gh pr merge 1148 --squash"],
    ["#1148 merge failed", "gh pr merge 1148 --squash"],
    ["#1148 merge commit broke staging", "gh pr merge 1148 --squash"],
    ["Xem lại PR #1148 merge bị lỗi CI", "gh pr merge 1148 --squash"],
    ["merge #1148 if CI passes", "gh pr merge 1148 --squash"],
    ["merge #1148 nếu CI xanh", "gh pr merge 1148 --squash"],
    ["merge #1148 sau khi review xong", "gh pr merge 1148 --squash"],
    ["merge #1148 when tests pass", "gh pr merge 1148 --squash"],
    ["có nên merge #1146 không?", "gh pr merge 1146 --squash"],
    ["merge #1146 không?", "gh pr merge 1146 --squash"],
    ["merge #1146 được không?", "gh pr merge 1146 --squash"],
    ["PR #1146 merge không?", "gh pr merge 1146 --squash"],
    ["merge #1146?", "gh pr merge 1146 --squash"],
    ["did you merge #1146?", "gh pr merge 1146 --squash"],
    ["merge #1146 được chưa?", "gh pr merge 1146 --squash"],
    ["PR #1146 merged", "gh pr merge 1146 --squash"],
    ["ready #1151 giúp anh", "gh pr merge 1151 --squash"],
    ["merge #1151 đi em. đừng merge #1151 nhé", "gh pr merge 1151 --squash"],
    ["merge #1151 đi em nhưng đừng ready #1151", "gh pr ready 1151"],
    ["merge #1148 2 phút nữa", "gh pr merge 2 --squash"],
    ["merge #1148 và 2 commit nữa", "gh pr merge 2 --squash"],
    ["merge #1148, 3 files changed", "gh pr merge 3 --squash"],
    ["merge #1148 + 2 fixes", "gh pr merge 2 --squash"],
    ["merge all 3 commits", "gh pr merge 3 --squash"],
    ["gộp tất cả 5 file", "gh pr merge 5 --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --repo org/repo-b --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --repo org/repo-a --repo org/repo-b --squash"],
    ["merge org/repo-a#1151", "gh pr merge 1151 --body --repo=org/repo-a --repo org/repo-b --squash"],
    ["merge #1151 đi em", 'gh pr merge 1151 --repo "$REPO" --squash'],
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
  for (const [label, cwd, command] of [
    ["sibling repo", repoA, `cd "${repoB}" && gh pr merge 1151 --squash`],
    ["nested repo inside ancestor .git", nestedPkg, `cd "${nestedSubRepo}" && gh pr merge 1151 --squash`],
    ["root cwd", "/", `cd "${repoA}" && gh pr merge 1151 --squash`],
    ["homedir cwd", homedir(), `cd "${join(homedir(), "nonexistent-child-repo")}" && gh pr merge 1151 --squash`],
    ["mismatched PR pair", repoA, "gh pr ready 1151 && gh pr merge 9999 --squash"],
    ["mismatched repo pair", repoA, "gh pr ready 1151 --repo org/a && gh pr merge 1151 --repo org/b --squash"],
    ["3-command chain", repoA, "gh pr ready 1151 && gh pr merge 1151 --squash && echo pwn"],
    ["input redirect in pair", repoA, "gh pr ready 1151 < /tmp/x && gh pr merge 1151 --squash"],
    ["empty command substitution in pair", repoA, 'gh pr ready 1151 && gh pr merge 1151 --body "$()"'],
  ]) {
    const verdict = holdOrAllow(
      { session_id: `s-cwd-${label}`, transcript_path: tx, cwd, tool_name: "Bash", tool_input: { command } },
      "merge",
      { state },
    );
    assert.equal(verdict.allow, false, `${label} must stay blocked`);
  }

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

test("outbox.mjs stage -- guards multi-command forms including env prefixes while allowing spaced executable paths, and publish-batch --summary notes mixed --moves only outside strict mode", () => {
  const state = tempDir("tedy-outbox-guard-state-");
  const cwd = tempDir("tedy-outbox-guard-cwd-");
  const profileStandard = tempDir("tedy-outbox-guard-prof-std-");
  const profileStrict = tempDir("tedy-outbox-guard-prof-strict-");
  writeFileSync(join(profileStandard, "config.json"), JSON.stringify({ language: { chat: "vi" }, gates: { approvals: "standard" } }));
  writeFileSync(join(profileStrict, "config.json"), JSON.stringify({ language: { chat: "vi" }, gates: { approvals: "strict" } }));

  for (const args of [
    ["stage", "--", "gh pr ready 66 --repo org/repo", "gh pr merge 66 --repo org/repo --squash"],
    ["stage", "--", "NODE_OPTIONS=--dns-result-order=ipv4first", "gh pr ready 66 --repo org/repo", "gh pr merge 66 --repo org/repo --squash"],
    ["stage", "--", "NODE_OPTIONS=--dns-result-order=ipv4first gh pr ready 66 --repo org/repo", "gh pr merge 66 --repo org/repo --squash"],
  ]) {
    const badStage = spawnSync(process.execPath, [OUTBOX_SCRIPT, ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, TEDY_STATE_DIR: state },
    });
    assert.equal(badStage.status, 2, `expected exit 2 for ${args.join(" ")}`);
    assert.match(badStage.stderr, /repeated --cmd/);
  }

  const spacedBinDir = join(cwd, "my tools");
  mkdirSync(spacedBinDir, { recursive: true });
  const spacedBin = join(spacedBinDir, "gh");
  writeFileSync(spacedBin, "#!/bin/sh\n");
  const validSpacedPath = spawnSync(process.execPath, [OUTBOX_SCRIPT, "stage", "--", spacedBin, "pr", "merge", "1151", "--repo", "org/repo", "--squash"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: state },
  });
  assert.equal(validSpacedPath.status, 0, validSpacedPath.stderr);
  assert.match(validSpacedPath.stdout, /Approval token: \[AP-[0-9a-f]{8}\]/);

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
  const summaryStd = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, mixedBatch, "--summary"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profileStandard },
  });
  assert.equal(summaryStd.status, 0, summaryStd.stderr);
  assert.match(summaryStd.stdout, /Approval token: \[AP-[0-9a-f]{8}\]/);
  assert.match(summaryStd.stdout, /1 of 2 item\(s\) are reversible --moves/);

  const summaryStrict = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, mixedBatch, "--summary"], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profileStrict },
  });
  assert.equal(summaryStrict.status, 0, summaryStrict.stderr);
  assert.match(summaryStrict.stdout, /Approval token: \[AP-[0-9a-f]{8}\]/);
  assert.doesNotMatch(summaryStrict.stdout, /reversible --moves/);
});
