import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actionFingerprint, holdOrAllow, recordActionGrants } from "../lib/action-grant.mjs";
import { unusableApproval } from "../lib/approval-question.mjs";
import { listUndo, popUndo, recordUndo } from "../lib/undo.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const OUTBOX_SCRIPT = new URL("../scripts/outbox.mjs", import.meta.url).pathname;

test("approval hashes follow the batch positional even after flags and redirects", () => {
  const cwd = tempDir("tedy-batch-flags-");
  const draft = join(cwd, "note.md");
  writeFileSync(join(cwd, "batch.json"), JSON.stringify({ items: [["github-write.mjs", "post", "note.md"]] }));
  for (const args of ['--shows "summary" 2>&1 batch.json', '--moves "summary" batch.json 2> /dev/null', 'batch.json --shows "summary"']) {
    const input = { cwd, tool_name: "Bash", tool_input: { command: `node /k/publish-batch.mjs ${args}` } };
    writeFileSync(draft, "original");
    const before = actionFingerprint(input).fingerprint;
    assert.equal(actionFingerprint(input).fingerprint, before);
    writeFileSync(draft, "modified");
    assert.notEqual(actionFingerprint(input).fingerprint, before, args);
  }
});

test("unstaged one-way door auto-stages an AP token, denies, and passes once AskUserQuestion approves the exact payload", () => {
  const state = tempDir("tedy-grant-state-");
  const cwd = tempDir("tedy-grant-cwd-");
  const draft = join(cwd, "draft.md");
  writeFileSync(draft, "PR #1051 comment body\n");
  const batch = join(cwd, "batch.json");
  writeFileSync(batch, JSON.stringify({ items: [["github-write.mjs", "post", "draft.md", "--repo", "org/repo"]] }));
  const input = {
    session_id: "sess-1",
    cwd,
    tool_name: "Bash",
    tool_input: { command: `node /k/plugin/scripts/publish-batch.mjs ${batch} --shows "summary"` },
  };
  const first = holdOrAllow(input, "Đăng 1 mục dưới tên anh: 1) PR #1051 review", { state, now: 1_000 });
  assert.equal(first.allow, false);
  assert.match(first.reason, /\[AP-[0-9a-f]{8}\]/);

  const minted = recordActionGrants(
    {
      session_id: "sess-1",
      tool_use_id: "tu-1",
      tool_input: {
        questions: [
          {
            question: `Duyệt đăng bình luận? [AP-${first.token}]`,
            options: [{ label: "Thực thi ngay (Recommended)" }, { label: "Hoãn lại" }],
          },
        ],
      },
      tool_response: {
        answers: { [`Duyệt đăng bình luận? [AP-${first.token}]`]: "Thực thi ngay (Recommended)" },
      },
    },
    { state, now: 2_000 },
  );
  assert.deepEqual(minted, [first.token]);

  const second = holdOrAllow(input, "Đăng 1 mục dưới tên anh: 1) PR #1051 review", { state, now: 3_000 });
  assert.equal(second.allow, true);
  assert.equal(second.via, "grant");

  const replayed = holdOrAllow(input, "Đăng 1 mục dưới tên anh: 1) PR #1051 review", { state, now: 4_000 });
  assert.equal(replayed.allow, false);
});

test("mutating a referenced draft file after AskUserQuestion approval invalidates the grant", () => {
  const state = tempDir("tedy-tamper-state-");
  const cwd = tempDir("tedy-tamper-cwd-");
  const draft = join(cwd, "reply.md");
  writeFileSync(draft, "Original approved reply\n");
  const batch = join(cwd, "batch.json");
  writeFileSync(batch, JSON.stringify({ items: [["github-write.mjs", "reply", "1051", "99", "--body-file", "reply.md", "--repo", "org/repo"]] }));
  const input = {
    session_id: "sess-tamper",
    cwd,
    tool_name: "Bash",
    tool_input: { command: `node /k/plugin/scripts/publish-batch.mjs ${batch} --shows "summary"` },
  };
  const held = holdOrAllow(input, "summary", { state, now: 1_000 });
  const q = `Approve reply? [AP-${held.token}]`;
  recordActionGrants(
    {
      session_id: "sess-tamper",
      tool_input: { questions: [{ question: q, options: [{ label: "(Recommended) Approve" }, { label: "Cancel" }] }] },
      tool_response: { answers: { [q]: "(Recommended) Approve" } },
    },
    { state, now: 2_000 },
  );
  writeFileSync(draft, "Tampered reply text!\n");
  const afterTamper = holdOrAllow(input, "summary", { state, now: 3_000 });
  assert.equal(afterTamper.allow, false);

  const redirDraft = join(cwd, "reply-redir.md");
  writeFileSync(redirDraft, "Original redirected reply\n");
  const redirBatch = join(cwd, "batch-redir.json");
  writeFileSync(redirBatch, JSON.stringify({ items: [["github-write.mjs", "reply", "1051", "99", "--body-file", "reply-redir.md", "--repo", "org/repo"]] }));
  const redirInput = {
    session_id: "sess-tamper-redir",
    cwd,
    tool_name: "Bash",
    tool_input: { command: `node /k/plugin/scripts/publish-batch.mjs 2>&1 ${redirBatch} --shows "summary"` },
  };
  const redirHeld = holdOrAllow(redirInput, "summary", { state, now: 4_000 });
  const redirQ = `Approve reply? [AP-${redirHeld.token}]`;
  recordActionGrants(
    {
      session_id: "sess-tamper-redir",
      tool_input: { questions: [{ question: redirQ, options: [{ label: "(Recommended) Approve" }, { label: "Cancel" }] }] },
      tool_response: { answers: { [redirQ]: "(Recommended) Approve" } },
    },
    { state, now: 5_000 },
  );
  writeFileSync(redirDraft, "Tampered redirected reply!\n");
  const redirAfterTamper = holdOrAllow(redirInput, "summary", { state, now: 6_000 });
  assert.equal(redirAfterTamper.allow, false);
});

test("reject options, free-text Other answers, timeouts, and Antigravity ask_question answers are handled accurately", () => {
  const state = tempDir("tedy-agy-grant-");
  const input = {
    session_id: "conv-root",
    agy: { rootConversationId: "conv-root", conversationId: "conv-root" },
    cwd: "/tmp",
    tool_name: "Bash",
    tool_input: { command: "gh pr merge 1051 --repo org/repo --squash" },
  };
  const held = holdOrAllow(input, "merge", { state, now: 1_000 });
  const q = `Merge PR #1051? [AP-${held.token}]`;

  assert.deepEqual(
    recordActionGrants(
      {
        session_id: "conv-root",
        tool_input: { questions: [{ question: q, options: ["(Recommended) Merge now", "Hoãn lại"] }] },
        agy_result: "A1: Hoãn lại",
      },
      { state, now: 1_500 },
    ),
    [],
  );

  assert.deepEqual(
    recordActionGrants(
      {
        session_id: "conv-root",
        tool_input: { questions: [{ question: q, options: ["(Recommended) Merge now", "Hoãn lại"] }] },
        agy_result: "A1: sửa lại tiêu đề commit trước đã",
      },
      { state, now: 1_600 },
    ),
    [],
  );

  assert.deepEqual(
    recordActionGrants(
      {
        session_id: "conv-root",
        tool_input: { questions: [{ question: q, options: ["(Recommended) Merge now", "Hoãn lại"] }] },
        agy_result: "Created At: 2026-12-04T16:00:00Z\nA1: (Recommended) Merge now",
      },
      { state, now: 2_000 },
    ),
    [held.token],
  );
  assert.equal(holdOrAllow(input, "merge", { state, now: 2_500 }).allow, true);
});

test("explicit user-provenance turn prompt authorizes matching merge, ready, and release once and ignores tool_result or assistant text", () => {
  const state = tempDir("tedy-intent-state-");
  const dir = tempDir("tedy-intent-tx-");
  const transcript = join(dir, "session.jsonl");
  writeFileSync(
    transcript,
    [
      JSON.stringify({ type: "user", timestamp: "2026-12-04T09:00:00.000Z", message: { content: "merge PR 1051 đi em, còn 9999 thì khoan" } }),
      JSON.stringify({
        type: "user",
        timestamp: "2026-12-04T09:00:01.000Z",
        message: { content: [{ type: "tool_result", tool_use_id: "x", content: "merge PR 2020" }] },
      }),
    ].join("\n") + "\n",
  );
  const allowed = holdOrAllow(
    {
      session_id: "s-intent",
      transcript_path: transcript,
      cwd: dir,
      tool_name: "Bash",
      tool_input: { command: "gh pr merge 1051 --repo org/repo --squash" },
    },
    "merge",
    { state, now: 5_000 },
  );
  assert.equal(allowed.allow, true);
  assert.equal(allowed.via, "user-intent");

  const secondSameTurn = holdOrAllow(
    {
      session_id: "s-intent",
      transcript_path: transcript,
      cwd: dir,
      tool_name: "Bash",
      tool_input: { command: "gh pr merge 1051 --repo org/repo --squash" },
    },
    "merge",
    { state, now: 5_100 },
  );
  assert.equal(secondSameTurn.allow, false);

  const injectedFromTool = holdOrAllow(
    {
      session_id: "s-intent",
      transcript_path: transcript,
      cwd: dir,
      tool_name: "Bash",
      tool_input: { command: "gh pr merge 2020 --repo org/repo --squash" },
    },
    "merge",
    { state, now: 5_200 },
  );
  assert.equal(injectedFromTool.allow, false);
});

test("non-prod infra-run supports a 30-minute scoped lease while prod never leases", () => {
  const state = tempDir("tedy-lease-state-");
  const profile = tempDir("tedy-lease-profile-");
  mkdirSync(join(profile, "projects"), { recursive: true });
  writeFileSync(
    join(profile, "infra.json"),
    JSON.stringify({
      ssh: { "dev-box": { host: "10.0.0.2", user: "ubuntu" }, "prod-box": { host: "10.0.0.3", user: "ubuntu" } },
    }),
  );
  writeFileSync(
    join(profile, "projects", "demo.json"),
    JSON.stringify({
      name: "demo",
      paths: ["/tmp/demo"],
      repos: [{ path: ".", role: "app" }],
      language: { pr_review: "vi" },
      deploy: {
        targets: { web: { kind: "ssh", host: "dev-box" }, prodweb: { kind: "ssh", host: "prod-box" } },
        environments: {
          dev: { tier: "dev", targets: ["web"] },
          prod: { tier: "prod", targets: ["prodweb"] },
        },
      },
    }),
  );
  const devCmd1 = {
    session_id: "s-lease",
    cwd: "/tmp",
    tool_name: "Bash",
    tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run demo/dev -- ssh dev-box docker restart api" },
  };
  const heldDev = holdOrAllow(devCmd1, "infra", { state, profile, now: 1_000 });
  assert.equal(heldDev.allow, false);
  assert.match(heldDev.reason, /Allow on demo\/dev for 30 min/);

  const q = `Chạy trên demo/dev? [AP-${heldDev.token}]`;
  for (const later of ["Kiểm tra lại sau 30 phút", "Để sau, trong phiên này", "Mở lease không cần thiết", "Allowlist mất 30 phút để cập nhật", "Duyệt lệnh khác", "Mở lại PR sau 30 phút", "Cho phép xem diff trong 30 phút", "Duyệt 1 lần, đừng cho phép demo/dev 30 phút", "Yes, 30 min lease"]) {
    assert.deepEqual(recordActionGrants({ session_id: "s-lease", tool_input: { questions: [{ question: q, options: [{ label: "Chạy 1 lần (Recommended)" }, { label: later }] }] }, tool_response: { answers: { [q]: later } } }, { state, now: 1_500 }), [], later);
  }
  const offered = (label) => unusableApproval({ session_id: "s-lease", tool_input: { questions: [{ question: q, options: [{ label: "Chạy 1 lần (Recommended)" }, { label }, { label: "Để sau" }] }] } }, { state, now: 1_500 });
  for (const label of ["Yes, 30 min lease", "Chạy và cho phép 30 phút tiếp theo", "Mở lại PR sau 30 phút"]) assert.match(offered(label), /"Allow on demo\/dev for 30 min"/, label);
  for (const label of ["Allow on demo/dev for 30 min", "Chạy và mở demo/dev thêm 30 phút", "Không mở lease", "Chạy và xem log"]) assert.equal(offered(label), null, label);
  const longer = "Cho phép 30 phút trên app/dev";
  assert.deepEqual(recordActionGrants({ session_id: "s-lease", tool_input: { questions: [{ question: q, multiSelect: true, options: [{ label: "Chạy 1 lần" }, { label: longer }] }] }, tool_response: { answers: { [q]: longer } } }, { state, now: 1_500 }), []);
  const once = tempDir("tedy-lease-once-");
  const heldOnce = holdOrAllow(devCmd1, "infra", { state: once, profile, now: 1_000 });
  const onceText = `Chạy trên demo/dev? [AP-${heldOnce.token}]`;
  const onceLabel = "Chạy release script này (Recommended)";
  assert.deepEqual(recordActionGrants({ session_id: "s-lease", tool_input: { questions: [{ question: onceText, options: [{ label: onceLabel }, { label: "Hủy" }] }] }, tool_response: { answers: { [onceText]: onceLabel } } }, { state: once, now: 2_000 }), [heldOnce.token]);
  assert.equal(holdOrAllow(devCmd1, "infra", { state: once, profile, now: 2_500 }).via, "grant");
  assert.equal(holdOrAllow(devCmd1, "infra", { state: once, profile, now: 2_600 }).allow, false);

  recordActionGrants(
    {
      session_id: "s-lease",
      tool_input: { questions: [{ question: q, options: [{ label: "Chạy 1 lần (Recommended)" }, { label: "Cho phép trên demo/dev trong 30 phút" }, { label: "Hủy" }] }] },
      tool_response: { answers: { [q]: "Cho phép trên demo/dev trong 30 phút" } },
    },
    { state, now: 2_000 },
  );
  assert.equal(holdOrAllow(devCmd1, "infra", { state, profile, now: 2_500 }).allow, true);
  const devCmd2 = {
    session_id: "s-lease",
    cwd: "/tmp",
    tool_name: "Bash",
    tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run demo/dev -- ssh dev-box docker restart worker" },
  };
  const leased = holdOrAllow(devCmd2, "infra", { state, profile, now: 60_000 });
  assert.equal(leased.allow, true);
  assert.equal(leased.via, "lease");

  const prodCmd = {
    session_id: "s-lease",
    cwd: "/tmp",
    tool_name: "Bash",
    tool_input: { command: "node /k/plugin/scripts/infra-run.mjs run demo/prod -- ssh prod-box docker restart api" },
  };
  assert.equal(holdOrAllow(prodCmd, "infra", { state, profile, now: 60_000 }).allow, false);
});

test("outbox stage bundles multiple commands into one AP token that unlocks every staged command once", () => {
  const state = tempDir("tedy-outbox-cli-");
  const cwd = tempDir("tedy-outbox-cwd-");
  const staged = spawnSync(
    process.execPath,
    [
      OUTBOX_SCRIPT,
      "stage",
      "--session",
      "s-batch",
      "--cwd",
      cwd,
      "--cmd",
      "gh pr merge 1050 --repo org/repo --squash",
      "--cmd",
      "gh pr merge 1049 --repo org/repo --squash",
    ],
    { encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } },
  );
  assert.equal(staged.status, 0, staged.stderr);
  const bundleMatch = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(staged.stdout);
  assert.ok(bundleMatch, staged.stdout);
  const bundleToken = bundleMatch[1];

  const q = `Duyệt 2 mục trong Outbox? [AP-${bundleToken}]`;
  recordActionGrants(
    {
      session_id: "s-batch",
      tool_input: { questions: [{ question: q, options: [{ label: "Thực thi tất cả (Recommended)" }, { label: "Hoãn" }] }] },
      tool_response: { answers: { [q]: "Thực thi tất cả (Recommended)" } },
    },
    { state },
  );
  assert.equal(holdOrAllow({ session_id: "s-batch", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1050 --repo org/repo --squash" } }, "", { state }).allow, true);
  assert.equal(holdOrAllow({ session_id: "s-batch", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1049 --repo org/repo --squash" } }, "", { state }).allow, true);
  assert.equal(holdOrAllow({ session_id: "s-batch", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1050 --repo org/repo --squash" } }, "", { state }).allow, false);
});

test("undo records and pops reversible pr-body, pr-base, and git-stash actions cleanly", () => {
  const state = tempDir("tedy-undo-state-");
  const calls = [];
  const rec = recordUndo({ kind: "pr-base", pr: "1051", repo: "org/repo", previousBase: "main", summary: "PR #1051 base main -> dev", cwd: "/tmp" }, { state, now: 10_000 });
  assert.equal(listUndo({ state }).length, 1);
  const popped = popUndo(rec.id, {
    state,
    exec: (prog, args) => {
      calls.push([prog, args]);
      return "";
    },
  });
  assert.match(popped.message, /restored PR org\/repo#1051 base to main/);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["gh", ["pr", "edit", "1051", "--base", "main", "--repo", "org/repo"]]);
  assert.equal(listUndo({ state }).length, 0);

  let restoredBodyText = "";
  const bodyRec = recordUndo({ kind: "pr-body", repo: "org/repo", pr: "1051", previousBody: "OP#22039\n\nOriginal body", summary: "PR org/repo#1051 body", cwd: "/tmp" }, { state, now: 11_000 });
  const poppedBody = popUndo(bodyRec.id, {
    state,
    exec: (prog, args) => {
      calls.push([prog, args]);
      const bodyFileAt = args.indexOf("--body-file");
      if (bodyFileAt !== -1) restoredBodyText = String(spawnSync(process.execPath, ["-e", "import fs from 'node:fs'; process.stdout.write(fs.readFileSync(process.argv[1], 'utf8'))", args[bodyFileAt + 1]], { encoding: "utf8" }).stdout);
      return "";
    },
  });
  assert.match(poppedBody.message, /restored PR org\/repo#1051 body/);
  assert.equal(restoredBodyText, "OP#22039\n\nOriginal body");

  const trackerCalls = [];
  const setRec = recordUndo(
    { kind: "tracker-set", script: "openproject.mjs", args: ["set", "22039", "--status", "In progress", "--assignee", "none", "--apply", "--lock", "5"], summary: "OP #22039 status Closed -> In progress", cwd: "/tmp" },
    { state, now: 12_000 },
  );
  const poppedSet = popUndo(setRec.id, {
    state,
    exec: (prog, args) => {
      trackerCalls.push([prog, args]);
      return "";
    },
  });
  assert.match(poppedSet.message, /reverted OP #22039/);
  assert.equal(trackerCalls.length, 1);
  assert.equal(trackerCalls[0][0], process.execPath);
  assert.deepEqual(trackerCalls[0][1].slice(1), ["set", "22039", "--status", "In progress", "--assignee", "none", "--apply", "--lock", "5"]);
});

test("negated user prompts never auto-authorize merge, ready or release, and --repo before <pr> parses the PR number accurately", () => {
  const state = tempDir("tedy-negated-intent-");
  const dir = tempDir("tedy-negated-tx-");
  const tx = join(dir, "session.jsonl");
  for (const negated of [
    "đừng merge PR 1051 nhé",
    "không merge #1051",
    "ko gộp PR #1051",
    "do not merge #1051",
    "don't merge PR 1051",
    "merge PR 1051 thì khoan",
    "chưa ready PR #1051",
    "khoan phát hành v0.42.0",
    "do not release v0.42.0",
  ]) {
    writeFileSync(tx, `${JSON.stringify({ type: "user", timestamp: `2026-12-04T10:00:00Z-${negated}`, message: { content: negated } })}\n`);
    assert.equal(
      holdOrAllow({ session_id: "s-neg", transcript_path: tx, cwd: dir, tool_name: "Bash", tool_input: { command: "gh pr merge --repo org/repo 1051 --squash" } }, "merge", { state }).allow,
      false,
      negated,
    );
    assert.equal(
      holdOrAllow({ session_id: "s-neg", transcript_path: tx, cwd: dir, tool_name: "Bash", tool_input: { command: "gh pr ready --repo org/repo 1051" } }, "ready", { state }).allow,
      false,
      negated,
    );
    assert.equal(
      holdOrAllow({ session_id: "s-neg", transcript_path: tx, cwd: dir, tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/release.mjs v0.42.0" } }, "release", { state }).allow,
      false,
      negated,
    );
  }

  writeFileSync(tx, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "merge #1051 đi em" } })}\n`);
  const repoFirst = holdOrAllow(
    { session_id: "s-pos", transcript_path: tx, cwd: dir, tool_name: "Bash", tool_input: { command: "gh pr merge --repo org/repo 1051 --squash" } },
    "merge",
    { state },
  );
  assert.equal(repoFirst.allow, true);
  assert.equal(repoFirst.via, "user-intent");
});

test("outbox summary resolves the active session without --session or TEDY_SESSION_ID, and outbox stage accepts --", () => {
  const state = tempDir("tedy-outbox-auto-sess-");
  const cwd = tempDir("tedy-outbox-auto-cwd-");
  const tx = join(cwd, "auto.jsonl");
  writeFileSync(tx, `${JSON.stringify({ type: "user", timestamp: "2026-12-04T11:00:00Z", message: { content: "run until done" } })}\n`);
  const parked = holdOrAllow(
    { session_id: "real-claude-uuid-77", transcript_path: tx, cwd, tool_name: "Bash", tool_input: { command: "git push origin main" } },
    "",
    { state },
  );
  assert.equal(parked.allow, false);
  assert.match(parked.reason, /Push: git push origin main/);

  const cleanEnv = { ...process.env, TEDY_STATE_DIR: state };
  delete cleanEnv.TEDY_SESSION_ID;
  const summaryRun = spawnSync(process.execPath, [OUTBOX_SCRIPT, "summary"], { cwd, encoding: "utf8", env: cleanEnv });
  assert.equal(summaryRun.status, 0, summaryRun.stderr);
  assert.match(summaryRun.stdout, new RegExp(`\\[AP-${parked.token}\\]`));

  const dashStage = spawnSync(process.execPath, [OUTBOX_SCRIPT, "stage", "--cwd", cwd, "--", "gh", "pr", "merge", "88", "--repo", "org/repo"], { cwd, encoding: "utf8", env: cleanEnv });
  assert.equal(dashStage.status, 0, dashStage.stderr);
  assert.match(dashStage.stdout, /Merge PR org\/repo#88/);

  const delayedState = tempDir("tedy-delayed-answer-");
  const delayedInput = { session_id: "s-dinner", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 77 --repo org/repo --squash" } };
  const heldBeforeDinner = holdOrAllow(delayedInput, "merge", { state: delayedState, now: 1_000 });
  const twoDaysLater = 1_000 + 48 * 60 * 60 * 1000;
  const qDelayed = `Duyệt merge #77? [AP-${heldBeforeDinner.token}]`;
  const mintedAfterWeekend = recordActionGrants(
    {
      session_id: "s-dinner",
      tool_input: { questions: [{ question: qDelayed, options: [{ label: "(Recommended) Merge" }, { label: "Hoãn" }] }] },
      tool_response: { answers: { [qDelayed]: "(Recommended) Merge" } },
    },
    { state: delayedState, now: twoDaysLater },
  );
  assert.deepEqual(mintedAfterWeekend, [heldBeforeDinner.token]);
  assert.equal(holdOrAllow(delayedInput, "merge", { state: delayedState, now: twoDaysLater + 5_000 }).allow, true);

  const syncTx = join(cwd, "sync-intent.jsonl");
  writeFileSync(syncTx, `${JSON.stringify({ type: "user", timestamp: "2026-12-04T12:00:00Z", message: { content: "publish-approval ask" } })}\n`);
  const syncAllowed = holdOrAllow(
    { session_id: "s-sync", transcript_path: syncTx, cwd, tool_name: "Bash", tool_input: { command: "node /k/plugin/scripts/profile.mjs publish-approval ask" } },
    "profile",
    { state: delayedState },
  );
  assert.equal(syncAllowed.allow, true);
  assert.equal(syncAllowed.via, "user-intent");
});
