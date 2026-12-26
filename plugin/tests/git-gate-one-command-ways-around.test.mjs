import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { classify, evaluate } from "../gates/git-gate.mjs";
import { ALL_GATES_ON } from "../lib/hook-io.mjs";
import { commitRefusal } from "../lib/pushed-claude-settings.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const TOKEN = "ghp" + "_" + "A1b2C3d4E5".repeat(3);

function cloneOnFeature() {
  const root = tempDir("tedy-one-command-");
  const work = join(root, "work");
  const git = (...args) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q", "--bare", "-b", "main", join(root, "remote.git"));
  git("clone", "-q", join(root, "remote.git"), work);
  const inWork = (...args) => git("-C", work, ...args);
  const write = (path, text) => {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), text);
  };
  write("a.txt", "one\n");
  write("docs/a.md", "doc\n");
  write(".gitignore", "plans/\nignored/\n");
  inWork("add", "-A");
  inWork("commit", "-qm", "first");
  inWork("push", "-q", "-u", "origin", "HEAD:main");
  inWork("branch", "feat/y");
  inWork("checkout", "-q", "-b", "feat/x");
  inWork("push", "-q", "-u", "origin", "feat/x");
  return { root, work, git: inWork, write };
}

const kind = (result) => (result.allow ? "allow" : result.ask ? "ask" : "refuse");

test("a push after a switch to a protected branch in the same command is asked about", () => {
  const { root, work, git } = cloneOnFeature();
  for (const command of [
    "git checkout main && git push",
    "git checkout -q main && git merge -q --ff-only feat/x && git push -q",
    "git checkout main && git pull && git merge --no-ff feat/x && git push",
    "git switch main && git push origin HEAD",
    "git switch main; git push -u origin HEAD",
    "git checkout -B main && git push -u origin HEAD",
    "git checkout -qB main && git push -u origin HEAD",
    "git switch --force-create=main && git push -u origin HEAD",
    "git switch -C main feat/x && git push -u origin HEAD",
    "git checkout --track origin/main && git push",
    "git branch -M main && git push -u origin HEAD",
    "git branch -m feat/x main && git push",
    "git symbolic-ref HEAD refs/heads/main && git push origin HEAD",
    "git rebase feat/x main && git push",
    "git rebase --onto feat/x feat/y main && git push",
    "git rebase --whitespace fix feat/x main && git push",
    "git checkout main && git checkout . && git push",
    "git checkout main && git checkout --theirs a.txt && git push",
    "cd docs && git checkout main && git checkout a.md && git push",
    "git checkout main && cd docs && git checkout a.md && cd .. && git push",
    "git checkout feat/y && git checkout main && git push",
    "git checkout main && git checkout feat/y && git checkout - && git push",
    `cd ${root} && git -C work checkout main && git -C work push`,
    `(cd ${work} && git checkout main) && git push`,
    "git checkout dev && git push",
  ]) {
    const result = evaluate(command, work);
    assert.equal(kind(result), "ask", command);
    assert.match(result.reason, /it pushes to `(?:main|dev)`/, command);
  }
  git("checkout", "-q", "main");
  git("checkout", "-q", "feat/x");
  assert.equal(kind(evaluate("git checkout - && git push", work)), "ask");
  assert.equal(kind(evaluate("git switch @{-1} && git push origin HEAD", work)), "ask");
  mkdirSync(join(work, "main"));
  assert.equal(kind(evaluate("git checkout main && git push", work)), "ask", "a branch wins over a folder of its name");
  git("branch", "-q", "-D", "main");
  for (const command of ["git checkout main -- && git push", "git branch main origin/main && git checkout main && git push"]) assert.equal(kind(evaluate(command, work)), "ask", command);
  git("branch", "-q", "--set-upstream-to=origin/main", "feat/y");
  assert.equal(kind(evaluate("git checkout feat/y && git push", work)), "ask", "the new branch lands on main");
});

test("a switch that ends on another branch, a new branch, a path and another repository change nothing", () => {
  const { work, git } = cloneOnFeature();
  const other = cloneOnFeature().work;
  for (const command of [
    "git checkout feat/y && git push",
    "git checkout -b feat/z && git push -u origin HEAD",
    "git switch -c feat/z main && git push -u origin HEAD",
    "git checkout -b feat/z origin/main && git push -u origin HEAD",
    "git checkout main && git pull && git checkout feat/x && git push",
    "git checkout main && git pull && git checkout - && git push",
    "git checkout main -- a.txt && git push",
    "git checkout -- main && git push",
    "git checkout --detach main && git push origin HEAD",
    "git checkout a.txt && git push",
    "git checkout . && git push",
    "git rebase --empty drop main && git push",
    "git branch -m feat/y main && git push",
    "git branch main-copy && git push",
    "git branch -c main && git push",
    "git branch -d main && git push",
    `git -C ${other} checkout main && git push`,
    "git push && git checkout main",
    "git checkout main && git push origin feat/x",
    "echo git checkout main && git push",
  ]) {
    assert.equal(kind(evaluate(command, work)), "allow", command);
  }
  assert.equal(kind(evaluate("git checkout main && git push", work, { gates: { ...ALL_GATES_ON, pushExempt: [work] } })), "allow");
  git("checkout", "-q", "main");
  assert.equal(kind(evaluate("git checkout -b feat/z && git push -u origin HEAD", work)), "ask");
});

test("a push after a switch whose branch is not written out is refused without asking the user", () => {
  const { work } = cloneOnFeature();
  for (const command of ['git checkout "$BRANCH" && git push', "git switch $b && git push origin HEAD", "for b in main dev; do git checkout $b && git push; done", "git checkout `cat branch` && git push"]) {
    const result = evaluate(command, work);
    assert.equal(kind(result), "refuse", command);
    assert.match(result.reason, /may switch to a branch.*command of its own.*`git checkout -- <file>`/, command);
  }
  for (const command of ['git checkout "$BRANCH" && git push origin feat/x', 'git checkout "$BRANCH" && git checkout feat/x && git push']) assert.equal(kind(evaluate(command, work)), "allow", command);
  assert.equal(kind(evaluate('git checkout "$BRANCH" && git push', work, { gates: { ...ALL_GATES_ON, pushExempt: [work] } })), "allow");
});

const places = (result, ...parts) => {
  assert.equal(kind(result), "refuse", result.reason);
  assert.match(result.reason, /then the push as a command of its own/);
  assert.ok(!result.reason.includes(TOKEN));
  for (const part of parts) assert.ok(result.reason.includes(part), `${part} missing from: ${result.reason}`);
};

test("a commit and its push in one command are refused when the commit would carry a secret-looking value", () => {
  const { work, git, write } = cloneOnFeature();
  write("src/new.js", `first\nconst value = "${TOKEN}";\n`);
  for (const command of ["git add -A && git commit -m x && git push", "git add . && git commit -m x && git push", "git add src && git commit -m x && git push -u origin feat/x", "git add src/new.js; git commit -m x; git push", "git stage src/*.js && git commit -qm x && git push", "cd src && git add new.js && git commit -m x && git push", 'git add "$FILE" && git commit -m x && git push', "git add a.txt && git add -- src/new.js && git commit -m x && git push"]) {
    places(evaluate(command, work), "`src/new.js:2`");
  }
  for (const command of ["git add a.txt && git commit -m x && git push", "git commit -am x && git push", "git add -u && git commit -m x && git push", "git add -An && git commit -m x && git push"]) assert.equal(kind(evaluate(command, work)), "allow", command);
  rmSync(join(work, "src"), { recursive: true });
  write("a.txt", `one\ntwo\nconst value = "${TOKEN}";\n`);
  places(evaluate("git commit -am x && git push", work), "`a.txt:3`");
  git("add", "a.txt");
  places(evaluate("git commit -m x && git push", work), "`a.txt:3`");
  write("a.txt", "one\n");
  places(evaluate("git commit -m x && git push", work), "`a.txt:3`");
});

test("a changed file that the commit does not take is left alone", () => {
  const { work, write } = cloneOnFeature();
  write("a.txt", `one\nconst value = "${TOKEN}";\n`);
  write("docs/a.md", "doc\nmore\n");
  for (const command of ["git add docs/a.md && git commit -m x && git push", "git add docs && git commit -q -m 'a b' && git push", "git commit -m x docs/a.md && git push", "git commit -F msg --author a.txt -- docs/a.md && git push", "cd docs && git add a.md && git commit -m x && git push", "git commit --allow-empty -m a.txt && git push"]) assert.equal(kind(evaluate(command, work)), "allow", command);
  for (const command of ["git add docs/a.md a.txt && git commit -m x && git push", "git add . && git commit -m x && git push", "git add -u && git commit -m x && git push", 'git add "$FILE" && git commit -m x && git push', "git add docs && git commit -qam x && git push", "git add {a.txt,docs} && git commit -m x && git push", "git commit -mtest -a && git push", "git commit -mtest a.txt && git push", "git commit --all -m x && git push", "git commit -m x a.txt && git push", "git commit -m x -- a.txt && git push", "git commit -qm x -o a.txt && git push", "cd docs && git add ../a.txt && git commit -m x && git push"]) places(evaluate(command, work), "`a.txt:2`");
});

test("a commit that is not made, not pushed or made in another repository is not read", () => {
  const { root, work, write } = cloneOnFeature();
  const other = cloneOnFeature();
  write("src/new.js", `const value = "${TOKEN}";\n`);
  other.write("src/new.js", `const value = "${TOKEN}";\n`);
  for (const command of ["git add -A && git commit -m x && git push --dry-run", "git add -A && git commit --dry-run && git push", `git -C ${other.work} add -A && git commit --allow-empty -m x && git push`, `git -C ${other.work} commit -qam x && git push`]) assert.equal(kind(evaluate(command, work)), "allow", command);
  places(evaluate(`cd ${root} && git -C work add -A && git -C work commit -m x && git -C work push`, work), "`src/new.js:1`");
});

test("the end of a merge is not read, and a picked commit with a conflict names the right file", () => {
  const { work, git, write } = cloneOnFeature();
  const conflict = (verb) => {
    try {
      git(...verb);
    } catch {
      write("a.txt", "both\n");
      write("docs/a.md", `both\nconst value = "${TOKEN}";\n`);
      return;
    }
    assert.fail("no conflict");
  };
  write("a.txt", "x\n");
  write("docs/a.md", "x\n");
  git("commit", "-qam", "x");
  git("checkout", "-q", "feat/y");
  write("a.txt", "y\n");
  write("docs/a.md", "y\n");
  git("commit", "-qam", "y");
  git("checkout", "-q", "feat/x");
  conflict(["merge", "-q", "feat/y"]);
  assert.equal(kind(evaluate("git add -A && git commit --no-edit && git push", work)), "allow");
  for (const command of ["git merge --abort && git add -A && git commit -m x && git push", "git reset --merge && git add -A && git commit -m x && git push", "git add a.txt && git commit --no-edit && git add -A && git commit -m x && git push"]) places(evaluate(command, work), "`docs/a.md:2`");
  git("merge", "--abort");
  conflict(["cherry-pick", "feat/y"]);
  places(evaluate("git add -A && git commit --no-edit && git push", work), "`docs/a.md:2`");
});

test("what is too large to read is sent back, and a file that git takes for binary is read", () => {
  const { work, git, write } = cloneOnFeature();
  const here = { dir: work, words: ["add", "-A"] };
  const refusal = (...limits) => commitRefusal(work, [here], () => true, ...limits);
  write("new.txt", `${"fine\n".repeat(400)}`);
  assert.equal(refusal(10_000), null);
  assert.match(refusal(1_000), /too large to scan/);
  assert.equal(refusal(10_000, 1), null);
  assert.match(refusal(10_000, 0), /too large to scan/);
  git("add", "-A");
  assert.match(refusal(1_000), /too large to scan/);
  write(".gitattributes", "*.txt -diff\n");
  write("a.txt", `one\nconst value = "${TOKEN}";\n`);
  places(evaluate("git commit -qam x && git push", work), "`a.txt:2`");
});

test("a commit and its push in one command pass when what the commit takes is clean", () => {
  const { work, write } = cloneOnFeature();
  assert.equal(kind(evaluate("git commit --allow-empty -m x && git push", work)), "allow");
  write("a.txt", "one\ntwo\n");
  write("src/new.js", "export const value = process.env.TOKEN;\n");
  write("ignored/token.txt", `${TOKEN}\n`);
  symlinkSync(join(work, "ignored", "token.txt"), join(work, "link"));
  for (const command of ["git add -A && git commit -m x && git push", "git add -A && git commit -m x", `git add ignored && git commit -m x && git push`]) assert.equal(kind(evaluate(command, work)), "allow", command);
  places(evaluate("git add -f ignored/token.txt && git commit -m x && git push", work), "`ignored/token.txt:1`");
});

test("a commit and its push in one command are refused when the commit would carry a person's local settings", () => {
  const { work, git, write } = cloneOnFeature();
  write(".claude/settings.local.json", "{}\n");
  places(evaluate("git add -A && git commit -m x && git push", work), "`.claude/settings.local.json`", "Take it out in a command of its own");
  git("add", "-A");
  places(evaluate("git commit -m x && git push", work), "`.claude/settings.local.json`");
  assert.equal(kind(evaluate("git commit -m x", work)), "allow");
});

test("a first commit is read before there is any HEAD", () => {
  const root = tempDir("tedy-one-command-first-");
  execFileSync("git", ["init", "-q", "-b", "feat/first", root]);
  writeFileSync(join(root, "config.js"), `const value = "${TOKEN}";\n`);
  places(evaluate("git add -A && git commit -m x && git push -u origin feat/first", root), "`config.js:1`");
  execFileSync("git", ["-C", root, "add", "-A"]);
  places(evaluate("git commit -m x && git push -u origin feat/first", root), "`config.js:1`");
});

function cloneWithTree() {
  const made = cloneOnFeature();
  const tree = join(made.root, "work-wt-y");
  made.git("worktree", "add", "-q", tree, "feat/y");
  const inTree = (path, body) => {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), body);
  };
  return { ...made, tree, inTree };
}

test("removing a worktree is refused while its plans folder holds files the main checkout does not have", () => {
  const { root, work, tree, inTree, write } = cloneWithTree();
  for (const command of [`git worktree remove ${tree}`, "git worktree remove ../work-wt-y", "git worktree remove --force ../work-wt-y"]) assert.equal(kind(evaluate(command, work)), "allow", command);
  inTree("plans/drafts/a.md", "draft\n");
  inTree("plans/b c.md", "[ ] item\n");
  for (const command of [`git worktree remove ${tree}`, "git worktree remove ../work-wt-y", "git worktree remove --force ../work-wt-y", "git worktree remove -f -f ../work-wt-y", "git worktree remove -- ../work-wt-y", "git worktree remove work-wt-y", `cd ${root} && git -C work worktree remove work-wt-y`, `git worktree remove "${tree}/"`]) {
    const result = evaluate(command, work);
    assert.equal(kind(result), "refuse", command);
    assert.match(result.reason, /2 file\(s\)/);
    assert.ok(result.reason.includes("`plans/b c.md`") && result.reason.includes(join(work, "plans")), result.reason);
  }
  for (const command of ["git worktree remove -h", "git worktree remove ../no-such-tree", "git worktree list", `echo git worktree remove ${tree}`]) assert.equal(kind(evaluate(command, work)), "allow", command);
  write("plans/drafts/a.md", "draft\n");
  write("plans/b c.md", "[x] item\n");
  const differs = evaluate(`git worktree remove ${tree}`, work).reason;
  assert.match(differs, /1 file\(s\) .*does not have, or has with other content.*under another name/);
  write("plans/b c.md", "[ ] item\n");
  for (const command of [`git worktree remove ${tree}`, 'git worktree remove "$TREE"']) assert.equal(kind(evaluate(command, work)), "allow", command);
  rmSync(join(tree, "plans"), { recursive: true });
  symlinkSync(join(work, "plans"), join(tree, "plans"));
  appendFileSync(join(work, "plans", "b c.md"), "more\n");
  assert.equal(kind(evaluate(`git worktree remove ${tree}`, work)), "allow");
});

test("a removal whose path or folder the gate cannot read is sent back while any worktree holds such files", () => {
  const { root, work, tree, inTree } = cloneWithTree();
  const elsewhere = tempDir("tedy-one-command-elsewhere-");
  const unread = ['git worktree remove "$TREE"', "for t in ../work-wt-*; do git worktree remove --force $t; done", `git worktree remove ${root}/work-wt-$NAME`, 'cd "$R" && git worktree remove ../work-wt-y', 'cd "$(git rev-parse --show-toplevel)" && git worktree remove ../work-wt-y', "cd - && git worktree remove ../work-wt-y", 'git -C "$MAIN/work" worktree remove --force "$MAIN/wt"'];
  for (const command of unread) assert.equal(kind(evaluate(command, work)), "allow", command);
  inTree("plans/a.md", "draft\n");
  for (const command of unread) {
    const result = evaluate(command, work);
    assert.equal(kind(result), "refuse", command);
    assert.ok(result.reason.includes("Write its path out in full") && result.reason.includes(tree), result.reason);
  }
  mkdirSync(join(work, "work-wt-y"));
  execFileSync("git", ["init", "-q", join(work, "work-wt-y")]);
  for (const [command, cwd] of [["git worktree remove work-wt-y", work], [`git -C "$MAIN" worktree remove --force ${tree}`, work], [`cd "$R" && git worktree remove ${tree}`, elsewhere], [`git -C ${work} worktree remove ../work-wt-y`, elsewhere]]) {
    const result = evaluate(command, cwd);
    assert.equal(kind(result), "refuse", command);
    assert.match(result.reason, /would delete 1 file\(s\)/);
  }
});

test("changed and staged files, a repository inside plans and a very long list count as files that go", () => {
  const { work, git, tree, inTree } = cloneWithTree();
  const inside = (...args) => git("-C", tree, ...args);
  const reason = () => evaluate("git worktree remove --force ../work-wt-y", work).reason;
  inTree("plans/a.md", "draft\n");
  inside("add", "-f", "plans/a.md");
  assert.match(reason(), /1 file\(s\) .*`plans\/a\.md`/);
  inside("commit", "-qm", "plan");
  assert.equal(reason(), undefined);
  inTree("plans/a.md", "changed\n");
  assert.match(reason(), /1 file\(s\) .*`plans\/a\.md`/);
  rmSync(join(tree, "plans/a.md"));
  assert.equal(reason(), undefined);
  inside("checkout", "-q", "--", "plans");
  execFileSync("git", ["init", "-q", join(tree, "plans", "clone")]);
  mkdirSync(join(work, "plans", "clone"), { recursive: true });
  assert.match(reason(), /1 file\(s\) .*`plans\/clone\/`/);
  rmSync(join(tree, "plans", "clone"), { recursive: true });
  const long = "x".repeat(200);
  for (let n = 0; n < 5_500; n += 1) inTree(`plans/r/${long}-${n}`, "");
  assert.match(reason(), /5500 file\(s\)/);
});

test("a plans folder of the main checkout that links into the worktree is no second copy", () => {
  const { work, tree, inTree } = cloneWithTree();
  inTree("plans/a.md", "draft\n");
  symlinkSync(join(tree, "plans"), join(work, "plans"));
  assert.match(evaluate("git worktree remove ../work-wt-y", work).reason, /would delete 1 file\(s\)/);
});

test("without a main checkout the refusal does not send the files into the git folder", () => {
  const { root, git } = cloneOnFeature();
  const bare = join(root, "remote.git");
  const tree = join(root, "bare-wt");
  git("-C", bare, "worktree", "add", "-q", "-b", "w", tree, "main");
  mkdirSync(join(tree, "plans"));
  writeFileSync(join(tree, "plans", "a.md"), "draft\n");
  const result = evaluate(`git -C ${bare} worktree remove ${tree}`, root);
  assert.equal(kind(result), "refuse");
  assert.match(result.reason, /Move them to a checkout that stays/);
  assert.ok(!result.reason.includes(bare), result.reason);
});

test("gh commands that only read a repository's files or its events count as reads", () => {
  for (const command of ["gh event listen --resource https://github.com/o/r/pull/1 --event com.github.pull_request.head.changed.v1", "gh event subscription list", "gh event subscription view 12", "gh repo read-file README.md --repo o/r", "gh repo read-dir docs -R o/r --json name"]) {
    assert.equal(classify(command, "/w").kind, "read", command);
    assert.equal(kind(evaluate(command, "/w")), "allow", command);
  }
  for (const command of ["gh event subscription create --resource x", "gh event subscription delete 12", "gh repo delete o/r", "gh repo edit o/r --visibility public", "gh auth-status x", "gh event"]) assert.notEqual(classify(command, "/w").kind, "read", command);
});
