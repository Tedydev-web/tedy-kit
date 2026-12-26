import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { findBareFigmaNodeIds, lintChatComment, lintComment } from "../lib/draft-prose-lint.mjs";
import { lintWorkPackage } from "../lib/task-lint.mjs";
import { stackedOwnReply } from "../lib/github-write.mjs";
import { replyTarget } from "../lib/gdoc-comments.mjs";
import { commitAttributionRefusal, dirtyTreePush, evaluate } from "../gates/git-gate.mjs";
import { fakeOpenProject, world } from "./fake-services-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const BASE_TASK = {
  type: "Task",
  subject: "[FE] Show limit pop-up",
  estimate: 4,
  description: [
    "## Goal",
    "Stop a Free account with 3 carts from creating a 4th (PRD EPIC 05 UC_CT_02).",
    "",
    "## Checklist",
    "- [ ] Show the upgrade pop-up when the user taps New cart at the limit.",
    "",
    "## AC",
    "- [ ] On Free with 3 carts, a 4th cart cannot be created.",
  ].join("\n"),
};

test("bare Figma node IDs are blocked across doc, figma, PR comments, and tracker tasks while preserving URLs, IPv6, ranges, and code", () => {
  assert.deepEqual(findBareFigmaNodeIds("Xem frame 14836:88085 và Figma 3411-6219."), ["14836:88085", "3411-6219"]);
  assert.deepEqual(findBareFigmaNodeIds("Xem [Figma](https://www.figma.com/design/abc/UI?node-id=14836-88085&m=dev) lúc 10:30."), []);
  assert.deepEqual(findBareFigmaNodeIds("Build fails on Node 18-20 and animation frame 1-5."), []);
  assert.deepEqual(findBareFigmaNodeIds("Check 2001:0db8:0000:0000:0370:7334 and 1.200:300."), []);

  const docProblems = lintChatComment("Đoạn này khác frame 14836:88085, chốt lại giúp e ạ.", "doc", "vi");
  assert.ok(docProblems.some((p) => p.includes("14836:88085")), docProblems.join("; "));
  assert.deepEqual(lintChatComment("Đoạn này khác [Figma](https://www.figma.com/design/abc/UI?node-id=14836-88085&m=dev), chốt lại giúp e ạ.", "doc", "vi"), []);

  const prProblems = lintComment("Nút bị lệch so với Figma 3411:6219 ạ.", "vi");
  assert.ok(prProblems.some((p) => p.includes("3411:6219")), prProblems.join("; "));
  assert.deepEqual(lintComment('Nút bị lệch so với [Figma](https://www.figma.com/design/abc/UI?node-id=3411-6219&m=dev) ạ.', "vi"), []);
  assert.deepEqual(lintComment("Build fails on Node 18-20.", "en"), []);
  assert.deepEqual(lintComment("Hàm `parse(14836:88085)` đang trả sai định dạng ạ.", "vi"), []);
});

test("Vietnamese chat comments block addressing PM/designer as 'e' including Unicode particles while allowing writer self-reference", () => {
  for (const bad of [
    "Chỗ này chốt lại nha e",
    "Màn này bỏ nút đó đúng ko e?",
    "Đã cập nhật chưa e?",
    "Đúng ko e ạ.",
    "Chốt lại nha e ạ",
    "Sửa lại chưa e nhé?",
    "Màn này bỏ nút đó ko e hả?",
    "@nam chỉnh lại giúp e nha e.",
    "@nam xem lại dòng này giúp nhé e!",
  ]) {
    const channel = bad.startsWith("@") ? "figma" : "doc";
    const problems = lintChatComment(bad, channel, "vi");
    assert.ok(problems.some((p) => p.includes('never address the PM or designer as "e"')), `${bad} -> ${problems.join("; ")}`);
  }
  for (const good of [
    "Chỗ này chỉnh lại giúp e nha.",
    "E thấy màn này chưa khớp với bản chốt, a xem lại giúp e ạ.",
    "Báo lại cho e biết nếu đổi rule nha.",
    "Nếu ko e sợ user bấm nhầm nút đóng ạ.",
    "@nam thêm giúp e dòng phụ này nha.",
  ]) {
    const channel = good.startsWith("@") ? "figma" : "doc";
    assert.deepEqual(lintChatComment(good, channel, "vi"), [], good);
  }
});

test("task-lint blocks bare node IDs, draft slug leaks, backend closing lines, and impl leaks (including backticked) while allowing decimal ratios and Bug paths", () => {
  const withSlug = lintWorkPackage({ ...BASE_TASK, description: `${BASE_TASK.description}\nDepends on task-fe-cart-popup.` });
  assert.ok(withSlug.some((f) => f.severity === "BLOCK" && f.rule === "draft-slug-leak"));

  const withBacktickedSlug = lintWorkPackage({ ...BASE_TASK, description: `${BASE_TASK.description}\nDepends on \`task-fe-cart-popup\`.` });
  assert.ok(withBacktickedSlug.some((f) => f.severity === "BLOCK" && f.rule === "draft-slug-leak"));

  const withQuotedSlug = lintWorkPackage({ ...BASE_TASK, description: `${BASE_TASK.description}\nCopy says "task-fe-cart-popup".` });
  assert.ok(!withQuotedSlug.some((f) => f.rule === "draft-slug-leak"));

  const withClosing = lintWorkPackage({
    ...BASE_TASK,
    description: BASE_TASK.description.replace("## AC", "- [ ] Raised with the backend team.\n\n## AC"),
  });
  assert.ok(withClosing.some((f) => f.severity === "BLOCK" && f.rule === "checklist-backend-closing"));

  const withImpl = lintWorkPackage({
    ...BASE_TASK,
    description: `${BASE_TASK.description}\nCall \`GET /api/v1/carts\` via \`fetchCarts()\`.`,
  });
  assert.ok(withImpl.some((f) => f.severity === "BLOCK" && f.rule === "desc-impl-leak"));

  const withBacktickBareId = lintWorkPackage({
    ...BASE_TASK,
    description: `${BASE_TASK.description}\nSee \`14836:88085\`.`,
  });
  assert.ok(withBacktickBareId.some((f) => f.severity === "BLOCK" && f.rule === "design-ref-bare"));

  const withDecimalRatios = lintWorkPackage({
    ...BASE_TASK,
    description: `${BASE_TASK.description}\nShow rating 4.5/5.0 and "1.5/2.0 GB" on iOS 17.0/18.0 (animation frame 1-5).`,
  });
  assert.deepEqual(withDecimalRatios.filter((f) => f.severity === "BLOCK"), []);

  const bugWithPath = lintWorkPackage({
    type: "Bug",
    subject: "[Bug] Cart: crash on empty list",
    description: "## Problem\nCrash in src/cart/list.tsx.\n\n## Expected\nEmpty state shows.\n\n## AC\n- [ ] Opening an empty cart shows the empty state.",
  });
  assert.ok(!bugWithPath.some((f) => f.severity === "BLOCK" && f.rule === "desc-impl-leak"));
});

test("openproject.mjs comment and comment-edit refuse bare Figma node IDs and allow valid URLs or code spans", async () => {
  const op = await fakeOpenProject();
  try {
    const w = world({ opUrl: op.url });
    w.file("bare.md", "Please check frame 14836:88085 before implementing.\n");
    const cmt = await w.run("openproject", ["comment", "21298", "--body-file", "bare.md"]);
    assert.equal(cmt.code, 1);
    assert.match(cmt.out, /refused: bare Figma node id\(s\) 14836:88085/);

    const edit = await w.run("openproject", ["comment-edit", "9", "--body-file", "bare.md"]);
    assert.equal(edit.code, 1);
    assert.match(edit.out, /refused: bare Figma node id\(s\) 14836:88085/);

    w.file("clean.md", "Tested on Node 18-20 and `parse(14836:88085)`.\n");
    const ok = await w.run("openproject", ["comment", "21298", "--body-file", "clean.md"]);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, /run again with --apply/);
  } finally {
    op.server.close();
  }
});

test("stackedOwnReply blocks consecutive self-replies including unanswered own root comments and unsorted arrays", () => {
  const ownRootOnly = [{ id: 100, body: "Root comment ạ.", user: { login: "me" }, created_at: "2026-12-17T01:00:00Z" }];
  assert.equal(stackedOwnReply(ownRootOnly, 100, "me"), 100);
  assert.equal(stackedOwnReply(ownRootOnly, 100, "teammate"), null);

  const unsorted = [
    { id: 102, in_reply_to_id: 100, body: "Follow up ạ.", user: { login: "me" }, created_at: "2026-12-17T03:00:00Z" },
    { id: 100, body: "Root comment ạ.", user: { login: "me" }, created_at: "2026-12-17T01:00:00Z" },
    { id: 101, in_reply_to_id: 100, body: "Fixed", user: { login: "teammate" }, created_at: "2026-12-17T02:00:00Z" },
  ];
  assert.equal(stackedOwnReply(unsorted, 100, "me"), 102);
  assert.equal(stackedOwnReply(unsorted, 102, "ME"), 102);
  assert.equal(stackedOwnReply(unsorted, 100, ""), null);

  const answered = [
    ...unsorted,
    { id: 103, in_reply_to_id: 100, body: "Done now", user: { login: "teammate" }, created_at: "2026-12-17T04:00:00Z" },
  ];
  assert.equal(stackedOwnReply(answered, 100, "me"), null);
});

test("gdoc-comments replyTarget rejects missing or resolved threads and accepts open threads", () => {
  const comments = [
    { id: "open-1", resolved: false, content: "Check copy?" },
    { id: "closed-2", resolved: true, content: "Already resolved" },
  ];
  assert.equal(replyTarget(comments, "open-1").id, "open-1");
  assert.throws(() => replyTarget(comments, "missing-9"), /no comment missing-9 in the Doc/);
  assert.throws(() => replyTarget(comments, "closed-2"), /thread closed-2 is already resolved/);
});

test("git-gate blocks commit Co-Authored-By / AI attribution trailers across flags, trailers, files, heredocs, and stdin while allowing clean commits", () => {
  const dir = tempDir("tedy-commit-attr-");
  const msgFile = join(dir, "msg.txt");
  writeFileSync(msgFile, "fix(kit): tighten lint\n\nCo-Authored-By: Claude <noreply@example.com>\n");

  const plainFile = join(dir, "plain-msg.txt");
  writeFileSync(plainFile, "fix(kit): the text of an earlier commit\n");

  const hugeFile = join(dir, "huge-msg.txt");
  writeFileSync(hugeFile, `fix(kit): big body\n\n${"x".repeat(70000)}\n\nCo-Authored-By: Claude <noreply@example.com>\n`);

  for (const cmd of [
    'git commit -m "fix(kit): x\n\nCo-Authored-By: Someone <dev@example.com>"',
    'git commit -m"" -m "Co-Authored-By: Claude <noreply@example.com>"',
    'git commit -m "fix: x" --trailer "Co-Authored-By: Claude <noreply@example.com>"',
    `git commit -F "${msgFile}"`,
    `git commit -F${msgFile}`,
    `git commit -aF${hugeFile}`,
    "git commit -F - <<'EOF'\nfix(kit): x\n  EOF\nCo-Authored-By: Claude <noreply@example.com>\nEOF",
    "git commit -F - <<\\EOF\nfix(kit): x\n\nGenerated with Claude Code\nEOF",
    'git commit -F - <<< "fix: x\\nCo-Authored-By: Claude <noreply@example.com>"',
    'printf "fix: x\\nCo-Authored-By: Claude <noreply@example.com>\\n" | git commit -F -',
    `cat <<'EOF' > /tmp/wave-a-msg-pending.txt\nfix: x\n\nCo-Authored-By: Claude <noreply@example.com>\nEOF\ngit commit -F /tmp/wave-a-msg-pending.txt`,
    `cat > ${plainFile} <<'EOF'\nfix: x\n\nCo-Authored-By: Claude <noreply@example.com>\nEOF\ngit commit -F ${plainFile}`,
    `cat >${plainFile}<<'EOF'\nfix: x\n\nCo-Authored-By: Claude <noreply@example.com>\nEOF\ngit commit -F ${plainFile}`,
    `cat <<'EOF' >"${plainFile}"\nfix: x\n\nCo-Authored-By: Claude <noreply@example.com>\nEOF\ngit commit -F ${plainFile}`,
    `tee -a ${plainFile} <<'EOF' >/dev/null\n\nCo-Authored-By: Claude <noreply@example.com>\nEOF\ngit commit -F ${plainFile}`,
    "git commit -am 'fix: x\\n\\n🤖 Generated with Antigravity'",
  ]) {
    const res = evaluate(cmd, dir);
    assert.equal(res.allow, false, cmd);
    assert.match(res.reason, /Co-Authored-By|AI attribution/, cmd);
  }

  for (const ok of [
    'git commit -m "fix(evals): require execution evidence for frozen Claude task replays"',
    'git commit --amend --no-edit',
    "cat <<'TEST' > notes.txt\nCo-Authored-By: fixture <dev@example.com>\nTEST\ngit commit -F - <<'MSG'\nfix(tests): add fixture\nMSG",
  ]) {
    assert.equal(commitAttributionRefusal(ok, dir, ok), null, ok);
  }

  for (const ok of [
    "git commit -q -F plain-msg.txt && cat > doc.md <<'EOF'\nCo-Authored-By: fixture <dev@example.com>\nEOF",
    "cat > old/plain-msg.txt <<'EOF'\nCo-Authored-By: fixture <dev@example.com>\nEOF\ngit commit -q -F plain-msg.txt",
    "cat > bad-plain-msg.txt <<'EOF'\nCo-Authored-By: fixture <dev@example.com>\nEOF\ngit commit -q -F plain-msg.txt",
    "cat > plain-msg.txt.bak <<'EOF'\nCo-Authored-By: fixture <dev@example.com>\nEOF\ngit commit -q -F plain-msg.txt",
    "grep -vf - plain-msg.txt <<'EOF' > clean.txt\nCo-Authored-By: fixture <dev@example.com>\nEOF\ngit commit -q -F plain-msg.txt",
  ]) {
    assert.equal(evaluate(ok, dir).allow, true, ok);
  }
});

test("git-gate blocks dirty tracked pushes per repo root and ignores shell comments, dry-run commits, and cross-repo commits", () => {
  const makeRepo = (prefix) => {
    const repo = tempDir(prefix);
    const git = (args) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git(["init", "-q", "-b", "feat/clean-test"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    git(["add", "app.ts"]);
    git(["commit", "-q", "-m", "feat: init"]);
    return repo;
  };
  const dirtyRepo = makeRepo("tedy-dirty-push-");
  const cleanRepo = makeRepo("tedy-clean-other-");

  writeFileSync(join(dirtyRepo, "untracked-draft.md"), "draft\n");
  assert.equal(dirtyTreePush(["origin", "feat/clean-test"], dirtyRepo), null);
  assert.equal(evaluate("git push -u origin feat/clean-test", dirtyRepo).allow, true);

  writeFileSync(join(dirtyRepo, "app.ts"), "export const a = 2;\n");
  const refused = evaluate("git push -u origin feat/clean-test", dirtyRepo);
  assert.equal(refused.allow, false);
  assert.match(refused.reason, /tracked file\(s\) have uncommitted changes/);
  assert.match(refused.reason, /app\.ts/);

  assert.equal(evaluate("# git commit\ngit push -u origin feat/clean-test", dirtyRepo).allow, false);
  assert.equal(evaluate("git commit --dry-run && git push -u origin feat/clean-test", dirtyRepo).allow, false);
  assert.equal(evaluate(`git -C ${cleanRepo} commit --allow-empty -m "ok" && git -C ${dirtyRepo} push -u origin feat/clean-test`, dirtyRepo).allow, false);

  assert.equal(evaluate("git push --dry-run origin feat/clean-test", dirtyRepo).allow, true);
  assert.equal(evaluate("git add app.ts && git commit -m 'fix: a=2' && git push -u origin feat/clean-test", dirtyRepo).allow, true);
});
