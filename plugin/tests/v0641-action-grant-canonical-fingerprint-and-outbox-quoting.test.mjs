import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import dns from "node:dns";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  actionFingerprint,
  canonicalizeShellForFingerprint,
  describeOneWayDoor,
  holdOrAllow,
  recordActionGrants,
  stageAction,
  stageBundle,
} from "../lib/action-grant.mjs";
import { ensureIpv4FirstDns } from "../lib/api-request.mjs";
import { dispatchPreToolUse } from "../lib/gate-dispatch.mjs";
import { evaluateKillCriteria } from "../lib/kit-telemetry.mjs";
import { formatShellArg, joinShellArgs, loadOutbox } from "../lib/outbox.mjs";
import { runBatch, withIpv4FirstNodeOptions } from "../lib/publish-batch.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const REPO_ROOT = new URL("../../", import.meta.url).pathname;
const PUBLISH_BATCH_SCRIPT = new URL("../scripts/publish-batch.mjs", import.meta.url).pathname;
const OUTBOX_SCRIPT = new URL("../scripts/outbox.mjs", import.meta.url).pathname;

function approveClaude(session, token, state, now = Date.now()) {
  const q = `Duyệt chạy lệnh cửa một chiều? [AP-${token}]`;
  return recordActionGrants(
    {
      session_id: session,
      tool_use_id: `tu-${token}`,
      tool_input: {
        questions: [
          {
            question: q,
            options: [{ label: "(Recommended) Duyệt chạy ngay" }, { label: "Hoãn lại" }],
          },
        ],
      },
      tool_response: {
        answers: { [q]: "(Recommended) Duyệt chạy ngay" },
      },
    },
    { state, now },
  );
}

test("v0.64.1: publish-batch --summary grant unlocks wrapped NODE_OPTIONS ipv4first, 2>&1 | tail, cd &&, and single-quoted --shows without double-asking", () => {
  const state = tempDir("tedy-v0641-state-");
  const parent = tempDir("tedy-v0641-parent-");
  const repo = join(parent, "demo-app");
  mkdirSync(join(repo, "plans/drafts"), { recursive: true });
  writeFileSync(join(repo, "plans/drafts/reply.md"), "Cập nhật luật tích hợp BE #1051.\n");
  const batchRel = "plans/drafts/demo-be-issue-1051-261210.batch.json";
  writeFileSync(
    join(repo, batchRel),
    JSON.stringify({
      items: [["github-write.mjs", "reply", "1051", "42", "--body-file", "plans/drafts/reply.md", "--repo", "org/repo"]],
    }),
  );

  const env = { ...process.env, TEDY_STATE_DIR: state };
  delete env.TEDY_SESSION_ID;
  const sum = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, batchRel, "--summary"], {
    cwd: repo,
    encoding: "utf8",
    env,
  });
  assert.equal(sum.status, 0, sum.stderr);
  const tokenMatch = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(sum.stdout);
  assert.ok(tokenMatch, sum.stdout);
  const token = tokenMatch[1];
  const printedCmd = sum.stdout.split("\n").find((line) => line.startsWith("node ") && line.includes("--shows "));
  assert.ok(printedCmd, sum.stdout);

  const variants = [
    { cwd: repo, command: `NODE_OPTIONS=--dns-result-order=ipv4first ${printedCmd} 2>&1 | tail -10` },
    { cwd: repo, command: `NODE_OPTIONS="--dns-result-order=ipv4first" ${printedCmd} 2>&1 | tail -9` },
    { cwd: repo, command: `NODE_OPTIONS='--dns-result-order=ipv4first' ${printedCmd} | head -n 20` },
    { cwd: repo, command: `${printedCmd} 2>&1 | head -50 | tail -n +1` },
    { cwd: repo, command: `${printedCmd} |& tail -5` },
    { cwd: repo, command: `${printedCmd} 2>&1 | cat` },
    { cwd: repo, command: `${printedCmd} 2>&1 | wc -l` },
    { cwd: repo, command: `${printedCmd} 2>&1` },
    { cwd: parent, command: `cd ${repo} && NODE_OPTIONS=--dns-result-order=ipv4first ${printedCmd} 2>&1 | tail -8` },
    { cwd: parent, command: `cd -- "${repo}" && ${printedCmd} 2>&1 | tail -n 10` },
    { cwd: repo, command: printedCmd.replace(/--shows "([^"]+)"/, "--shows '$1'") },
  ];

  for (const [idx, variant] of variants.entries()) {
    const sumFresh = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, batchRel, "--summary"], {
      cwd: repo,
      encoding: "utf8",
      env,
    });
    assert.equal(sumFresh.status, 0, sumFresh.stderr);
    const freshToken = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(sumFresh.stdout)?.[1];
    assert.equal(freshToken, token);
    assert.deepEqual(approveClaude(`sess-${idx}`, freshToken, state), [freshToken]);

    const first = holdOrAllow(
      { session_id: `sess-${idx}`, cwd: variant.cwd, tool_name: "Bash", tool_input: { command: variant.command } },
      "publish",
      { state },
    );
    assert.equal(first.allow, true, `variant ${idx} should match approved grant: ${variant.command}`);
    assert.equal(first.via, "grant");

    const replay = holdOrAllow(
      { session_id: `sess-${idx}`, cwd: variant.cwd, tool_name: "Bash", tool_input: { command: variant.command } },
      "publish",
      { state },
    );
    assert.equal(replay.allow, false, `variant ${idx} grant must remain single-use`);
  }
});

test("v0.64.1: dispatchPreToolUse still denies unquoted publish-batch under cd -- <repo> && even when an AP grant exists", async () => {
  const state = tempDir("tedy-v0641-quote-state-");
  const profile = tempDir("tedy-v0641-quote-profile-");
  writeFileSync(join(profile, "config.json"), JSON.stringify({ gates: { publishQuote: true } }));
  const parent = tempDir("tedy-v0641-quote-parent-");
  const repo = join(parent, "demo-repo");
  mkdirSync(join(repo, "plans/drafts"), { recursive: true });
  writeFileSync(join(repo, "plans/drafts/reply.md"), "Unshown reply body that must be caught by publishQuote.\n");
  const batchRel = "plans/drafts/demo.batch.json";
  writeFileSync(
    join(repo, batchRel),
    JSON.stringify({
      items: [["github-write.mjs", "reply", "1051", "42", "--body-file", "plans/drafts/reply.md", "--repo", "org/repo"]],
    }),
  );

  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profile };
  delete env.TEDY_SESSION_ID;
  const sum = spawnSync(process.execPath, [PUBLISH_BATCH_SCRIPT, batchRel, "--summary"], {
    cwd: repo,
    encoding: "utf8",
    env,
  });
  assert.equal(sum.status, 0, sum.stderr);
  const token = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(sum.stdout)?.[1];
  const printedCmd = sum.stdout.split("\n").find((line) => line.startsWith("node ") && line.includes("--shows "));
  assert.ok(token && printedCmd, sum.stdout);
  assert.deepEqual(approveClaude("s-quote-cd", token, state), [token]);

  const tx = join(parent, "tx.jsonl");
  writeFileSync(
    tx,
    `${JSON.stringify({ type: "assistant", timestamp: "2026-12-10T11:00:00Z", message: { content: [{ type: "text", text: "Nothing shown yet." }] } })}\n`,
  );
  const prevProfile = process.env.TEDY_PROFILE_DIR;
  process.env.TEDY_PROFILE_DIR = profile;
  let verdict;
  try {
    verdict = await dispatchPreToolUse(
      {
        session_id: "s-quote-cd",
        transcript_path: tx,
        cwd: parent,
        tool_name: "Bash",
        tool_input: { command: `cd -- "${repo}" && ${printedCmd}` },
      },
      { state, profile },
    );
  } finally {
    if (prevProfile === undefined) delete process.env.TEDY_PROFILE_DIR;
    else process.env.TEDY_PROFILE_DIR = prevProfile;
  }
  assert.equal(verdict.kind, "deny");
  assert.match(verdict.reason, /publishQuote/);
});

test("v0.64.1: leading cd && respects repo scope in userTurnAuthorized, annotates describeOneWayDoor, preserves caller cwd in outbox, and blocks symlink cd .. escape", () => {
  const state = tempDir("tedy-v0641-cd-state-");
  const parent = tempDir("tedy-v0641-cd-parent-");
  const repoA = join(parent, "my repo");
  const repoB = join(parent, "other-repo");
  const repoBSub = join(repoB, "sub");
  mkdirSync(repoA, { recursive: true });
  mkdirSync(repoBSub, { recursive: true });
  symlinkSync(repoBSub, join(repoA, "link"));

  const staged = stageAction(
    { session_id: "s-cd", cwd: repoA, tool_name: "Bash", tool_input: { command: "gh pr ready 32 --repo org/repo" } },
    "ready",
    { state },
  );
  assert.deepEqual(approveClaude("s-cd", staged.token, state), [staged.token]);

  const executed = holdOrAllow(
    {
      session_id: "s-cd",
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoA}" && gh pr ready 32 --repo org/repo 2>&1 | tail -5` },
    },
    "ready",
    { state },
  );
  assert.equal(executed.allow, true);
  assert.equal(executed.via, "grant");

  const stagedRepoB = stageAction(
    { session_id: "s-sym", cwd: repoB, tool_name: "Bash", tool_input: { command: "gh pr merge 10" } },
    "merge",
    { state },
  );
  assert.deepEqual(approveClaude("s-sym", stagedRepoB.token, state), [stagedRepoB.token]);
  assert.equal(
    holdOrAllow(
      { session_id: "s-sym", cwd: repoA, tool_name: "Bash", tool_input: { command: "cd link && cd .. && gh pr merge 10" } },
      "merge",
      { state },
    ).allow,
    false,
  );
  assert.equal(
    holdOrAllow(
      { session_id: "s-sym", cwd: repoA, tool_name: "Bash", tool_input: { command: "cd link/.. && gh pr merge 10" } },
      "merge",
      { state },
    ).allow,
    false,
  );

  const descWithRepo = describeOneWayDoor(
    {
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoA}" && NODE_OPTIONS=--dns-result-order=ipv4first gh pr merge 32 --repo org/repo --squash 2>&1 | tail -10` },
    },
    "",
    { state },
  );
  assert.equal(descWithRepo.summary, "Merge PR org/repo#32 (squash)");

  const descWithoutRepo = describeOneWayDoor(
    {
      cwd: repoA,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoB}" && gh pr merge 10` },
    },
    "",
    { state },
  );
  assert.match(descWithoutRepo.summary, new RegExp(`in ${repoB.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));

  const tx = join(parent, "intent.jsonl");
  writeFileSync(tx, `${JSON.stringify({ type: "user", timestamp: new Date().toISOString(), message: { content: "merge PR 32 đi em" } })}\n`);
  const crossDirNoRepo = holdOrAllow(
    {
      session_id: "s-intent-cross-norepo",
      transcript_path: tx,
      cwd: repoA,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoB}" && gh pr merge 32 --squash` },
    },
    "merge",
    { state },
  );
  assert.equal(crossDirNoRepo.allow, false);

  const byIntent = holdOrAllow(
    {
      session_id: "s-intent-cd",
      transcript_path: tx,
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoA}" && gh pr merge 32 --repo org/repo --squash 2>&1 | tail -5` },
    },
    "merge",
    { state },
  );
  assert.equal(byIntent.allow, true);
  assert.equal(byIntent.via, "user-intent");

  const smuggledIntent = holdOrAllow(
    {
      session_id: "s-intent-smuggle",
      transcript_path: tx,
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoA}" && gh pr merge 32 --repo org/repo --squash | tee /tmp/out` },
    },
    "merge",
    { state },
  );
  assert.equal(smuggledIntent.allow, false);

  const outboxState = tempDir("tedy-v0641-outbox-scope-");
  const autoTx = join(parent, "auto.jsonl");
  writeFileSync(autoTx, `${JSON.stringify({ type: "user", timestamp: "2026-12-10T11:05:00Z", message: { content: "run until done" } })}\n`);
  const parkedFromParent = holdOrAllow(
    {
      session_id: "sess-parent",
      transcript_path: autoTx,
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd "${repoA}" && gh pr ready 32 --repo org/repo` },
    },
    "",
    { state: outboxState },
  );
  assert.equal(parkedFromParent.allow, false);
  const cleanEnv = { ...process.env, TEDY_STATE_DIR: outboxState };
  delete cleanEnv.TEDY_SESSION_ID;
  const parentSummary = spawnSync(process.execPath, [OUTBOX_SCRIPT, "summary"], { cwd: parent, encoding: "utf8", env: cleanEnv });
  assert.equal(parentSummary.status, 0, parentSummary.stderr);
  assert.match(parentSummary.stdout, new RegExp(`\\[AP-${parkedFromParent.token}\\]`));

  const siblingState = tempDir("tedy-v0641-sibling-scope-");
  const parkedDotDot = holdOrAllow(
    {
      session_id: "sess-repo-a",
      transcript_path: autoTx,
      cwd: repoA,
      tool_name: "Bash",
      tool_input: { command: "cd .. && gh pr ready 33 --repo org/repo" },
    },
    "",
    { state: siblingState },
  );
  assert.equal(parkedDotDot.allow, false);
  const siblingSummary = spawnSync(process.execPath, [OUTBOX_SCRIPT, "summary"], {
    cwd: repoB,
    encoding: "utf8",
    env: { ...cleanEnv, TEDY_STATE_DIR: siblingState },
  });
  assert.equal(siblingSummary.status, 0, siblingSummary.stderr);
  assert.match(siblingSummary.stdout, /outbox: empty/);
});

test("v0.64.1: outbox.mjs stage -- preserves quoting for spaced, Unicode, bang, and env-assigned arguments, and stageBundle consumes anyOf groups atomically", () => {
  assert.equal(formatShellArg("gh"), "gh");
  assert.equal(formatShellArg("plans/drafts/op-triage.batch.json"), "plans/drafts/op-triage.batch.json");
  assert.equal(formatShellArg("Đăng 1 mục dưới tên anh: 1) WP #23061 comment"), '"Đăng 1 mục dưới tên anh: 1) WP #23061 comment"');
  assert.equal(formatShellArg("Ship it!"), '"Ship it!"');
  assert.equal(formatShellArg(""), '""');
  assert.equal(formatShellArg('say "$HOME"'), "'say \"$HOME\"'");
  assert.equal(formatShellArg("it's $1"), "'it'\\''s $1'");
  assert.equal(joinShellArgs(["gh pr merge 12 --repo org/repo"]), "gh pr merge 12 --repo org/repo");
  assert.equal(joinShellArgs(["gh", "pr", "merge", "88", "--repo", "org/repo"]), "gh pr merge 88 --repo org/repo");
  assert.equal(joinShellArgs(["FOO=hello world", "gh", "pr", "merge", "10", "--body", "Ship it!"]), 'FOO="hello world" gh pr merge 10 --body "Ship it!"');

  const state = tempDir("tedy-v0641-outbox-state-");
  const cwd = tempDir("tedy-v0641-outbox-cwd-");
  mkdirSync(join(cwd, "plans/drafts"), { recursive: true });
  const batchRel = "plans/drafts/op-triage-261210.batch.json";
  writeFileSync(join(cwd, batchRel), JSON.stringify({ items: [["openproject.mjs", "comment", "23061", "--body", "ok"]] }));

  const summaryText = "Đăng 1 mục dưới tên anh: 1) WP #23061 comment!";
  const env = { ...process.env, TEDY_STATE_DIR: state };
  delete env.TEDY_SESSION_ID;
  const staged = spawnSync(
    process.execPath,
    [OUTBOX_SCRIPT, "stage", "--cwd", cwd, "--", "node", PUBLISH_BATCH_SCRIPT, batchRel, "--shows", summaryText],
    { cwd, encoding: "utf8", env },
  );
  assert.equal(staged.status, 0, staged.stderr);
  const token = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(staged.stdout)?.[1];
  assert.ok(token, staged.stdout);
  assert.deepEqual(approveClaude("s-outbox-q", token, state), [token]);

  const quotedExec = `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows "${summaryText}"`;
  const allowed = holdOrAllow(
    { session_id: "s-outbox-q", cwd, tool_name: "Bash", tool_input: { command: `${quotedExec} 2>&1 | tail -10` } },
    summaryText,
    { state },
  );
  assert.equal(allowed.allow, true);
  assert.equal(allowed.via, "grant");

  const bundleState = tempDir("tedy-v0641-bundle-state-");
  const cmdDouble = `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows "${summaryText}"`;
  const cmdSingle = `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows '${summaryText}'`;
  const extraFp = actionFingerprint({ cwd, tool_name: "Bash", tool_input: { command: cmdSingle } }, { state: bundleState }).fingerprint;
  const recA = stageAction(
    { session_id: "s-bundle", cwd, tool_name: "Bash", tool_input: { command: cmdDouble } },
    summaryText,
    { state: bundleState, extraFingerprints: [extraFp], anyOf: true },
  );
  const recB = stageAction(
    { session_id: "s-bundle", cwd, tool_name: "Bash", tool_input: { command: "gh pr ready 99 --repo org/repo" } },
    "ready",
    { state: bundleState },
  );
  const bundle = stageBundle([recA, recB], { session: "s-bundle", state: bundleState });
  assert.deepEqual(approveClaude("s-bundle", bundle.token, bundleState), [bundle.token]);

  assert.equal(holdOrAllow({ session_id: "s-bundle", cwd, tool_name: "Bash", tool_input: { command: cmdSingle } }, summaryText, { state: bundleState }).allow, true);
  assert.equal(loadOutbox("s-bundle", { state: bundleState }).some((item) => item.fingerprint === recA.fingerprint), false);
  assert.equal(holdOrAllow({ session_id: "s-bundle", cwd, tool_name: "Bash", tool_input: { command: cmdDouble } }, summaryText, { state: bundleState }).allow, false);
  assert.equal(holdOrAllow({ session_id: "s-bundle", cwd, tool_name: "Bash", tool_input: { command: "gh pr ready 99 --repo org/repo" } }, "ready", { state: bundleState }).allow, true);
});

test("v0.64.1 adversarial: env smuggling, unsafe pipes, repeated tail counts, redirects, chaining, cd tricks, quoting edge cases, and file tampering all fail closed", () => {
  const state = tempDir("tedy-v0641-adv-state-");
  const parent = tempDir("tedy-v0641-adv-parent-");
  const repo = join(parent, "repo-a");
  const other = join(parent, "repo-b");
  mkdirSync(repo, { recursive: true });
  mkdirSync(other, { recursive: true });
  const draft = join(repo, "reply.md");
  writeFileSync(draft, "Approved text\n");
  const batchRel = "batch.json";
  writeFileSync(
    join(repo, batchRel),
    JSON.stringify({ items: [["github-write.mjs", "reply", "10", "20", "--body-file", "reply.md", "--repo", "org/repo"]] }),
  );

  const baseCmd = `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows "Đăng 1 mục"`;
  const baseFp = actionFingerprint({ cwd: repo, tool_name: "Bash", tool_input: { command: baseCmd } }, { state }).fingerprint;

  const attacks = [
    { cwd: repo, command: `NODE_OPTIONS=--require=/tmp/evil.js ${baseCmd}` },
    { cwd: repo, command: `NODE_OPTIONS="--dns-result-order=ipv4first --import=/tmp/evil.js" ${baseCmd}` },
    { cwd: repo, command: `NODE_OPTIONS="--dns-result-order=ipv4first -r /tmp/evil.js" ${baseCmd}` },
    { cwd: repo, command: `GH_HOST=evil.example ${baseCmd}` },
    { cwd: repo, command: `LD_PRELOAD=/tmp/evil.so ${baseCmd}` },
    { cwd: repo, command: `PATH=/tmp/evil:$PATH ${baseCmd}` },
    { cwd: repo, command: `NODE_OPTIONS=--dns-result-order=ipv4first && ${baseCmd}` },
    { cwd: repo, command: `${baseCmd} 2>&1 | tee /tmp/exfil` },
    { cwd: repo, command: `${baseCmd} | tee /tmp/exfil | tail -10` },
    { cwd: repo, command: `${baseCmd} | sh` },
    { cwd: repo, command: `${baseCmd} | tail -10 | sh` },
    { cwd: repo, command: `${baseCmd} | tail -f` },
    { cwd: repo, command: `${baseCmd} | tail --follow` },
    { cwd: repo, command: `${baseCmd} | tail /etc/passwd` },
    { cwd: repo, command: `${baseCmd} | tail -- -10` },
    { cwd: repo, command: `${baseCmd} | tail -n 5 +123` },
    { cwd: repo, command: `${baseCmd} | tail -5 +1` },
    { cwd: repo, command: `${baseCmd} | tail +1 +2` },
    { cwd: repo, command: `${baseCmd} | head -n 5 /etc/passwd` },
    { cwd: repo, command: `${baseCmd} | cat /etc/passwd` },
    { cwd: repo, command: `${baseCmd} | wc -l /etc/passwd` },
    { cwd: repo, command: `${baseCmd} > /tmp/out` },
    { cwd: repo, command: `${baseCmd} > /tmp/out 2>&1` },
    { cwd: repo, command: `${baseCmd} 2>&1 > /tmp/out` },
    { cwd: repo, command: `${baseCmd} &>/tmp/out 2>&1` },
    { cwd: repo, command: `${baseCmd} | tail -10 > /tmp/out` },
    { cwd: repo, command: `${baseCmd} 2>/dev/null` },
    { cwd: repo, command: `${baseCmd}; rm -rf /` },
    { cwd: repo, command: `${baseCmd} && gh pr merge 99` },
    { cwd: repo, command: `${baseCmd} || tail -10` },
    { cwd: repo, command: `${baseCmd} & tail -10` },
    { cwd: repo, command: `${baseCmd} | tail -10 $(id)` },
    { cwd: parent, command: `cd ${other} && ${baseCmd}` },
    { cwd: parent, command: `cd $DIR && ${baseCmd}` },
    { cwd: parent, command: `cd - && ${baseCmd}` },
    { cwd: parent, command: `cd ~/repo && ${baseCmd}` },
    { cwd: parent, command: `cd ${parent}/* && ${baseCmd}` },
    { cwd: parent, command: `cd ${repo}; ${baseCmd}` },
    { cwd: parent, command: `cd ${repo} || ${baseCmd}` },
    { cwd: parent, command: `cd ${repo} > /tmp/pwn && ${baseCmd}` },
    { cwd: parent, command: `cd "${repo}/$EVIL" && ${baseCmd}` },
    { cwd: parent, command: `NODE_OPTIONS=--dns-result-order=ipv4first cd ${repo} && ${baseCmd}` },
    { cwd: repo, command: `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows "Đăng 1 mục | tail -10"` },
    { cwd: repo, command: `node ${PUBLISH_BATCH_SCRIPT} ${batchRel} --shows "Đăng 1 mục 2>&1"` },
  ];

  for (const attack of attacks) {
    const fp = actionFingerprint({ cwd: attack.cwd, tool_name: "Bash", tool_input: { command: attack.command } }, { state }).fingerprint;
    assert.notEqual(fp, baseFp, `attack must NOT match approved base fingerprint: ${attack.command}`);
  }

  assert.equal(canonicalizeShellForFingerprint('echo "${VAR:-a|tail -5}"', repo).command, 'echo "${VAR:-a|tail -5}"');
  assert.equal(canonicalizeShellForFingerprint('echo "${MSG:-it\'s ok}" 2>&1 | tail -5', repo).command, 'echo "${MSG:-it\'s ok}"');
  assert.equal(canonicalizeShellForFingerprint('echo "${MSG:-1) ok}" 2>&1 | tail -5', repo).command, 'echo "${MSG:-1) ok}"');
  assert.equal(canonicalizeShellForFingerprint('echo "foo $(echo "bar") baz" 2>&1 | tail -5', repo).command, 'echo "foo $(echo "bar") baz"');
  assert.equal(canonicalizeShellForFingerprint('echo "unclosed | tail -5', repo).command, 'echo "unclosed | tail -5');
  assert.equal(canonicalizeShellForFingerprint("cat <<EOF\nhello | tail -5\nEOF", repo).command, "cat <<EOF\nhello | tail -5\nEOF");

  const commentSubshell = "echo $(echo ok # (\n) ; evil # ) | tail -5";
  assert.equal(canonicalizeShellForFingerprint(commentSubshell, repo).command, commentSubshell);

  const subshellHeredoc = "gh pr merge 10 --body \"$(cat <<'EOF'\nDon't merge\nEOF\n)\" 2>&1 | tail -5";
  assert.equal(canonicalizeShellForFingerprint(subshellHeredoc, repo).command, subshellHeredoc);

  const cdSemi = canonicalizeShellForFingerprint(`cd ${repo} && echo 1; echo 2`, parent);
  assert.equal(cdSemi.command, `cd ${repo} && echo 1; echo 2`);
  assert.equal(cdSemi.cwd, parent);

  const cdOr = canonicalizeShellForFingerprint(`cd ${repo} && echo 1 || echo 2`, parent);
  assert.equal(cdOr.command, `cd ${repo} && echo 1 || echo 2`);
  assert.equal(cdOr.cwd, parent);

  const cdHeredoc = canonicalizeShellForFingerprint(`cd ${repo} && cat <<EOF\nhi\nEOF`, parent);
  assert.equal(cdHeredoc.command, `cd ${repo} && cat <<EOF\nhi\nEOF`);
  assert.equal(cdHeredoc.cwd, parent);

  const staged = stageAction({ session_id: "s-tamper-cd", cwd: repo, tool_name: "Bash", tool_input: { command: baseCmd } }, "publish", { state });
  assert.deepEqual(approveClaude("s-tamper-cd", staged.token, state), [staged.token]);
  writeFileSync(draft, "Tampered after approval\n");
  const deniedAfterTamper = holdOrAllow(
    {
      session_id: "s-tamper-cd",
      cwd: parent,
      tool_name: "Bash",
      tool_input: { command: `cd ${repo} && NODE_OPTIONS=--dns-result-order=ipv4first ${baseCmd} 2>&1 | tail -10` },
    },
    "publish",
    { state },
  );
  assert.equal(deniedAfterTamper.allow, false);
});

test("v0.64.1: api-request defaults DNS order to ipv4first without overriding explicit flags, and publish-batch propagates NODE_OPTIONS and execArgv to child writers", () => {
  assert.equal(dns.getDefaultResultOrder(), "ipv4first");
  assert.equal(ensureIpv4FirstDns({ NODE_OPTIONS: "--dns-result-order=verbatim" }, []), false);
  assert.equal(ensureIpv4FirstDns({ NODE_OPTIONS: '"--dns-result-order" verbatim' }, []), false);
  assert.equal(ensureIpv4FirstDns({}, ["--dns-result-order=verbatim"]), false);
  assert.equal(ensureIpv4FirstDns({ NODE_OPTIONS: "--require=/tmp/fix--dns-result-order" }, []), true);
  assert.equal(ensureIpv4FirstDns({ NODE_OPTIONS: "--max-old-space-size=2048" }, []), true);

  assert.equal(withIpv4FirstNodeOptions("", []), "--dns-result-order=ipv4first");
  assert.equal(withIpv4FirstNodeOptions(undefined, []), "--dns-result-order=ipv4first");
  assert.equal(withIpv4FirstNodeOptions("--max-old-space-size=2048", []), "--max-old-space-size=2048 --dns-result-order=ipv4first");
  assert.equal(withIpv4FirstNodeOptions("--require=/tmp/fix--dns-result-order", []), "--require=/tmp/fix--dns-result-order --dns-result-order=ipv4first");
  assert.equal(withIpv4FirstNodeOptions("--dns-result-order=verbatim", []), "--dns-result-order=verbatim");
  assert.equal(withIpv4FirstNodeOptions('"--dns-result-order" verbatim', []), '"--dns-result-order" verbatim');
  assert.equal(withIpv4FirstNodeOptions("", ["--dns-result-order=verbatim"]), "--dns-result-order=verbatim");
  assert.equal(withIpv4FirstNodeOptions("", ["--dns-result-order", "verbatim"]), "--dns-result-order=verbatim");

  const scriptsDir = tempDir("tedy-v0641-batch-scripts-");
  const outFile = join(scriptsDir, "captured-env.txt");
  writeFileSync(
    join(scriptsDir, "github-write.mjs"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(outFile)}, process.env.NODE_OPTIONS || "");\n`,
  );
  const chunks = [];
  const cleanEnv = { ...process.env };
  delete cleanEnv.NODE_OPTIONS;
  const code = runBatch([["github-write.mjs", "reply", "1", "2"]], {
    shows: "ok",
    summary: "ok",
    scriptsDir,
    out: { write: (s) => chunks.push(s) },
    state: tempDir("tedy-v0641-batch-state-"),
    env: cleanEnv,
    execArgv: [],
  });
  assert.equal(code, 0, chunks.join(""));
  assert.equal(readFileSync(outFile, "utf8"), "--dns-result-order=ipv4first");

  const codeVerbatim = runBatch([["github-write.mjs", "reply", "1", "2"]], {
    shows: "ok",
    summary: "ok",
    scriptsDir,
    out: { write: () => {} },
    state: tempDir("tedy-v0641-batch-state2-"),
    env: cleanEnv,
    execArgv: ["--dns-result-order=verbatim"],
  });
  assert.equal(codeVerbatim, 0);
  assert.equal(readFileSync(outFile, "utf8"), "--dns-result-order=verbatim");
});

test("v0.64.1: decision-points, pm SKILL, and review-pr draft-format omit redundant outbox.mjs stage after publish-batch --summary, and ADR 0092 telemetry is registered", () => {
  const dp = readFileSync(join(REPO_ROOT, "plugin/shared/decision-points.md"), "utf8");
  const df = readFileSync(join(REPO_ROOT, "plugin/skills/review-pr/references/draft-format.md"), "utf8");
  const pm = readFileSync(join(REPO_ROOT, "plugin/skills/pm/SKILL.md"), "utf8");
  assert.doesNotMatch(dp, /and `outbox\.mjs stage -- <the --shows command>`/);
  assert.doesNotMatch(dp, /or stage and approve `\[AP-<8hex>\]`/);
  assert.doesNotMatch(df, /and `outbox\.mjs stage -- <the --shows command>`/);
  assert.doesNotMatch(pm, /otherwise stage `\[AP-<8hex>\]` with `outbox\.mjs stage`/);
  assert.match(dp, /do not run a redundant `outbox\.mjs stage --`/);

  const telemetry = evaluateKillCriteria(REPO_ROOT, { state: tempDir("tedy-v0641-tel-state-"), profile: tempDir("tedy-v0641-tel-prof-") });
  assert.ok(telemetry.standing.some((entry) => entry.adr === "0092"), "missing ADR 0092 standing kill criterion");
});
