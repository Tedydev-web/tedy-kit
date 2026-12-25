import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { auditWorktrees, collectPendingSummary, gitWaiting } from "../lib/pending.mjs";
import { mappedProfile, tempDir } from "./temp-dir-for-tests.mjs";

const HOOK = fileURLToPath(new URL("../scripts/session-hooks.mjs", import.meta.url));
const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const ID = ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "protocol.file.allow=always"];

function repository() {
  const home = tempDir("tedy-git-calls-");
  const root = join(home, "app");
  const remote = join(home, "remote.git");
  const git = (...args) => execFileSync(REAL_GIT, ["-C", root, ...ID, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  execFileSync(REAL_GIT, ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync(REAL_GIT, ["init", "-q", "-b", "main", root]);
  const put = (files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(root, name, ".."), { recursive: true });
      writeFileSync(join(root, name), text);
    }
  };
  const commit = (message, files = {}) => {
    put(files);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const push = () => git("push", "-q", "origin", "main");
  commit("first", { "a.txt": "a\n", "keep.txt": "1\n2\n3\n", "pic.bin": "\0one", "old name.txt": "moved\n", "run.sh": "#!/bin/sh\n" });
  git("remote", "add", "origin", remote);
  git("push", "-q", "-u", "origin", "main");
  const branch = (name, commits, from = "main") => {
    git("switch", "-q", "-c", name, from);
    for (const [n, change] of commits.entries()) {
      if (typeof change === "function") {
        change();
        commit(`${name} ${n}`);
      } else commit(`${name} ${n}`, change);
    }
    git("switch", "-q", "main");
  };
  const squash = (name) => {
    git("merge", "-q", "--squash", name);
    git("commit", "-q", "-m", `${name} (#1)`);
  };
  const worktree = (name) => git("worktree", "add", "-q", join(home, `wt-${name}`), name);
  return { home, root, git, commit, push, branch, squash, worktree };
}

function gitThat(home, first) {
  const bin = join(tempDir("tedy-git-bin-"), "bin");
  mkdirSync(bin);
  const log = join(home, "git.log");
  writeFileSync(log, "");
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "${log}"\n${first}\nexec "${REAL_GIT}" "$@"\n`);
  chmodSync(join(bin, "git"), 0o755);
  return { log, path: `${bin}${delimiter}${process.env.PATH}` };
}

function counted(home, run, { broken = "" } = {}) {
  const { log, path } = gitThat(home, broken ? `case " $* " in *" ${broken} "*) exit 1;; esac` : "");
  const before = process.env.PATH;
  process.env.PATH = path;
  try {
    const value = run();
    return { value, calls: readFileSync(log, "utf8").split("\n").filter(Boolean).length };
  } finally {
    process.env.PATH = before;
  }
}

const merges = (root) => Object.fromEntries(auditWorktrees(root, { transcriptPaths: [] }).map((wt) => [wt.branch, wt.squashMerged ? "squashed" : wt.merged ? "merged" : "open"]));

function mixedRepository() {
  const r = repository();
  const { root, git, commit, push, branch, squash, worktree } = r;
  branch("two-commits", [{ "keep.txt": "1\n2\n3\n4\n" }, { "b/new.txt": "new\n" }]);
  branch("odd-files", [() => {
    renameSync(join(root, "old name.txt"), join(root, "tên mới.txt"));
    writeFileSync(join(root, "pic.bin"), "\0two");
    writeFileSync(join(root, "no-newline.txt"), "x");
    chmodSync(join(root, "run.sh"), 0o755);
  }]);
  branch("same-files-other-text", [{ "keep.txt": "1\n2\n3\nother\n", "b/new.txt": "else\n" }]);
  branch("not-there", [{ "only-here.txt": "x\n" }]);
  branch("empty", [{}]);
  branch("twin", [{ "twin.txt": "t\n", "twin-2.txt": "t\n" }]);
  branch("twin-that-was-merged", [{ "twin.txt": "t\n" }, { "twin-2.txt": "t\n" }]);
  branch("plain-merge", [{ "m.txt": "m\n" }]);
  commit("between", { "z.txt": "z\n" });
  squash("two-commits");
  squash("odd-files");
  git("merge", "-q", "--no-ff", "-m", "merge twin", "twin-that-was-merged");
  git("merge", "-q", "--no-ff", "-m", "merge plain", "plain-merge");
  commit("nothing");
  git("switch", "-q", "--orphan", "elsewhere");
  commit("another root", { "root2.txt": "r\n" });
  git("switch", "-q", "main");
  git("merge", "-q", "--allow-unrelated-histories", "-m", "join", "elsewhere");
  push();
  for (const name of ["two-commits", "odd-files", "same-files-other-text", "not-there", "empty", "twin", "plain-merge"]) worktree(name);
  return r;
}

const EXPECTED = { "two-commits": "squashed", "odd-files": "squashed", "same-files-other-text": "open", "not-there": "open", empty: "open", twin: "squashed", "plain-merge": "merged" };

test("a worktree is called squash-merged when one commit of the base holds the same change, and only then", () => {
  const { root } = mixedRepository();
  assert.deepEqual(merges(root), EXPECTED);
});

test("the answer stays right when git cannot list many commits in one call", () => {
  const { home, root } = mixedRepository();
  assert.deepEqual(counted(home, () => merges(root), { broken: "--stdin" }).value, EXPECTED);
});

test("a submodule that moved in the branch but not in the base keeps the worktree from being called merged", () => {
  const { home, root, git, commit, push, branch, worktree } = repository();
  const other = join(home, "other");
  execFileSync(REAL_GIT, ["init", "-q", "-b", "main", other]);
  const inOther = (...args) => execFileSync(REAL_GIT, ["-C", other, ...ID, ...args], { encoding: "utf8" }).trim();
  inOther("commit", "-q", "--allow-empty", "-m", "one");
  git("submodule", "add", "-q", other, "sub");
  commit("submodule");
  push();
  inOther("commit", "-q", "--allow-empty", "-m", "two");
  branch("moves-the-submodule", [() => {
    execFileSync(REAL_GIT, ["-C", join(root, "sub"), ...ID, "pull", "-q"], { stdio: "ignore" });
    writeFileSync(join(root, "keep.txt"), "changed\n");
  }]);
  execFileSync(REAL_GIT, ["-C", join(root, "sub"), "checkout", "-q", "HEAD~1"], { stdio: "ignore" });
  commit("the same text, without the submodule", { "keep.txt": "changed\n" });
  push();
  worktree("moves-the-submodule");
  assert.deepEqual(merges(root), { "moves-the-submodule": "open" });
});

test("the user's own diff settings neither hide a squash merge nor make one up", () => {
  const { root, git, commit, push, branch, squash, worktree } = repository();
  const lines = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];
  const added = (at) => ({ "long.txt": `${lines.toSpliced(at, 0, "x").join("\n")}\n` });
  commit("long", { "long.txt": `${lines.join("\n")}\n` });
  branch("feature", [{ "keep.txt": "1\n2\n3\n4\n", "a.txt": "b\n" }]);
  branch("same-line-near-the-top", [added(2)]);
  commit("same line near the end", added(8));
  squash("feature");
  push();
  worktree("feature");
  worktree("same-line-near-the-top");
  const expected = { feature: "squashed", "same-line-near-the-top": "open" };
  assert.deepEqual(merges(root), expected);
  for (const [key, value] of [["diff.noprefix", "true"], ["diff.context", "0"], ["diff.algorithm", "histogram"], ["diff.renames", "copies"]]) git("config", key, value);
  assert.deepEqual(merges(root), expected);
});

test("no program that a repository names for its diffs is run", () => {
  const { home, root, git, commit, push, branch, squash, worktree } = repository();
  const ran = join(home, "ran");
  const program = join(home, "program");
  writeFileSync(program, `#!/bin/sh\necho "$0" >> "${ran}"\n`);
  chmodSync(program, 0o755);
  commit("attributes", { ".gitattributes": "*.txt diff=own\n" });
  branch("feature", [{ "keep.txt": "1\n2\n3\n4\n" }]);
  commit("between", { "z.txt": "z\n" });
  squash("feature");
  push();
  worktree("feature");
  for (const key of ["diff.external", "diff.own.command", "diff.own.textconv"]) git("config", key, program);
  assert.deepEqual(merges(root), { feature: "squashed" });
  assert.equal(existsSync(ran), false);
  git("diff-tree", "-p", "--ext-diff", "HEAD");
  assert.equal(existsSync(ran), true, "git runs it when it is let");
});

test("a change that differs from the base only in indentation, in one byte of an old encoding or inside a binary file is not called merged", () => {
  const { root, commit, push, branch, worktree } = repository();
  branch("tabs", [{ Makefile: "all:\n\techo one\n" }]);
  branch("latin", [{ "name.txt": Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]) }]);
  branch("picture", [{ "pic.bin": "\0two" }]);
  commit("spaces", { Makefile: "all:\n        echo one\n" });
  commit("another letter", { "name.txt": Buffer.from([0x63, 0x61, 0x66, 0xe8, 0x0a]) });
  commit("another picture", { "pic.bin": "\0three" });
  push();
  for (const name of ["tabs", "latin", "picture"]) worktree(name);
  assert.deepEqual(merges(root), { latin: "open", picture: "open", tabs: "open" });
});

test("commits on no remote are counted per branch, shared and merged ones included", () => {
  const { root, git, commit, push, branch, worktree } = repository();
  branch("three", [{ "1.txt": "1\n" }, { "2.txt": "2\n" }, { "3.txt": "3\n" }]);
  branch("on-top-of-three", [{ "4.txt": "4\n" }], "three");
  branch("side", [{ "5.txt": "5\n" }]);
  git("switch", "-q", "on-top-of-three");
  git("merge", "-q", "--no-ff", "-m", "join", "side");
  git("switch", "-q", "main");
  branch("published", [{ "6.txt": "6\n" }]);
  git("push", "-q", "-u", "origin", "published");
  branch("not-checked-out", [{ "7.txt": "7\n" }]);
  branch("same-as-main", []);
  for (const name of ["three", "on-top-of-three", "published", "same-as-main"]) worktree(name);
  assert.deepEqual(gitWaiting(root), ["on-top-of-three: 6 commits on no remote", "three: 3 commits on no remote"]);
  commit("local", { "8.txt": "8\n" });
  assert.deepEqual(gitWaiting(root), ["main: 1 commit on no remote", "on-top-of-three: 6 commits on no remote", "three: 3 commits on no remote"]);
  push();
  git("remote", "remove", "origin");
  assert.deepEqual(gitWaiting(root).at(0), "main: 2 commits on no remote", "without a remote every commit counts");
});

test("the counts stay right when git cannot list all of them in one call", () => {
  const { home, root, branch, worktree } = repository();
  branch("three", [{ "1.txt": "1\n" }, { "2.txt": "2\n" }, { "3.txt": "3\n" }]);
  branch("one", [{ "4.txt": "4\n" }]);
  worktree("three");
  worktree("one");
  assert.deepEqual(counted(home, () => gitWaiting(root), { broken: "--branches" }).value, ["one: 1 commit on no remote", "three: 3 commits on no remote"]);
});

test("more branches and more commits on the base do not start more git processes", () => {
  const cost = (branches, commits) => {
    const { home, root, git, commit, push, branch, worktree } = repository();
    branch("open", [{ "o.txt": "o\n" }]);
    for (let n = 0; n < branches; n += 1) git("branch", `local-${n}`, "open");
    for (let n = 0; n < commits; n += 1) commit(`base ${n}`, { "z.txt": `${n}\n` });
    push();
    worktree("open");
    for (let n = 0; n < branches; n += 1) git("config", `branch.local-${n}.remote`, "origin");
    for (let n = 0; n < branches; n += 1) git("config", `branch.local-${n}.merge`, "refs/heads/main");
    return counted(home, () => [gitWaiting(root), merges(root)]);
  };
  const small = cost(1, 2);
  const large = cost(9, 24);
  assert.equal(large.value[0].length, small.value[0].length + 8);
  assert.deepEqual(large.value[1], small.value[1]);
  assert.equal(large.calls, small.calls);
});

test("the time limit holds inside one repository, and the list says how many worktrees it left out", (t) => {
  const { root, git, home } = repository();
  for (let n = 0; n < 5; n += 1) git("worktree", "add", "-q", "-b", `w${n}`, join(home, `w${n}`));
  for (let n = 0; n < 5; n += 1) writeFileSync(join(home, `w${n}`, "a.txt"), "changed\n");
  const map = { name: "shop", paths: [root] };
  assert.equal(collectPendingSummary(map, { offline: true }).hazardousWorktrees.length, 5);
  const start = Date.now();
  let checks = 0;
  t.mock.method(Date, "now", () => start + (checks += 1) * 1000);
  const cut = collectPendingSummary(map, { offline: true, budgetMs: 6000 });
  t.mock.restoreAll();
  const done = cut.hazardousWorktrees.length;
  assert.ok(done > 0 && done < 5, `${done} worktrees read`);
  assert.deepEqual(cut.unchecked, [`. worktrees: ${5 - done} not checked, the session-start time budget ran out`]);
});

test("after a compaction the active role comes back at once, however slow git is", () => {
  const { root, git, home } = repository();
  for (let n = 0; n < 12; n += 1) git("worktree", "add", "-q", "-b", `w${n}`, join(home, `w${n}`));
  mkdirSync(join(root, "plans", "drafts"), { recursive: true });
  writeFileSync(join(root, "plans", "drafts", "ask-the-pm.md"), "Ask the PM about the fee\n");
  const transcript = join(home, "t.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ type: "user", message: { role: "user", content: "<command-message>tedy:dev</command-message>\n<command-name>/tedy:dev</command-name>" } })}\n`);
  const out = spawnSync(process.execPath, [HOOK, "role-reminder"], {
    cwd: root,
    encoding: "utf8",
    timeout: 7000,
    input: JSON.stringify({ session_id: "slow", cwd: root, hook_event_name: "SessionStart", source: "compact", transcript_path: transcript }),
    env: { ...process.env, PATH: gitThat(home, "sleep 0.1").path, TEDY_PROFILE_DIR: mappedProfile(root) },
  });
  assert.equal(out.status, 0, "the hook ended by itself");
  const text = JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  assert.match(text, /Active role before compaction: \/tedy:dev/);
  assert.match(text, /Waiting on the user in this project/);
});
