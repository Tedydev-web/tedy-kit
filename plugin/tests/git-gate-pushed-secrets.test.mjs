import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { pushedSecrets } from "../lib/pushed-claude-settings.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const FILLER = "A1b2C3d4E5".repeat(3);
const SECRETS = {
  "a GitHub token": "ghp" + "_" + FILLER,
  "a fine-grained GitHub token": "github" + "_pat_" + FILLER,
  "a Telegram bot token in an address": "https://api.telegram.org/bot" + "123456789:AA" + "Zq9X-w_7Kp2".repeat(3) + "/getMe",
  "a Telegram bot token whose colon is encoded": "https://api.telegram.org/bot" + "123456789%3AAA" + "Zq9X-w_7Kp2".repeat(3) + "/getMe",
  "a private key": "-----BEGIN " + "RSA PRIVATE KEY-----",
  "a quoted password": "pass" + 'word: "' + FILLER + '"',
};

function workRepo() {
  const root = tempDir("tedy-pushed-secrets-");
  const work = join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "feat", join(root, "remote.git")]);
  execFileSync("git", ["clone", "-q", join(root, "remote.git"), work], { stdio: "ignore" });
  const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const commit = (path, text) => {
    const file = join(work, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    git("add", "-A");
    git("commit", "-qm", `change ${path}`);
    return git("rev-parse", "--short", "HEAD").trim();
  };
  commit("a.txt", "one\ntwo\nthree\nfour\n");
  git("push", "-q", "-u", "origin", "feat");
  return { root, work, git, commit };
}

const asked = (result, ...parts) => {
  assert.equal(result.allow, false);
  assert.equal(result.ask, true, result.reason);
  for (const part of parts) assert.ok(result.reason.includes(part), `${part} missing from: ${result.reason}`);
};

test("a push that adds a secret-looking value to any file asks, naming the file, line and commit and never the value", () => {
  for (const [shape, secret] of Object.entries(SECRETS)) {
    for (const path of ["src/config.js", "docs/setup.md"]) {
      const { work, commit } = workRepo();
      const sha = commit(path, `first line\nsecond line\nconst value = ${secret};\n`);
      for (const command of ["git push", "git push -u origin feat", "git push origin HEAD:feat"]) {
        const result = evaluate(command, work);
        asked(result, `\`${path}:3\` (commit ${sha})`, "secret-looking");
        assert.ok(!result.reason.includes(secret) && !result.reason.includes(FILLER), `${shape}: ${result.reason}`);
      }
    }
  }
});

test("a .gitattributes line that turns diffs off does not hide a secret from the push scan", () => {
  for (const attribute of ["*.js -diff", "*.js binary"]) {
    const { work, commit } = workRepo();
    commit(".gitattributes", `${attribute}\n`);
    const sha = commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
    asked(evaluate("git push", work), `\`src/config.js:1\` (commit ${sha})`, "secret-looking");
  }
});

test("a file that only an attribute makes readable is still read, beside one that an attribute hides", () => {
  const { work, commit } = workRepo();
  commit(".gitattributes", "*.sql diff\n*.js -diff\n");
  const seed = commit("seed.sql", Buffer.from(`-- first\ninsert ${SECRETS["a GitHub token"]};\n`, "utf16le").toString("latin1"));
  const code = commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
  asked(evaluate("git push", work), `\`seed.sql:2\` (commit ${seed})`, `\`src/config.js:1\` (commit ${code})`);
});

test("a file that is binary by its content is not read as text, and an attribute kept outside the commits does not hide one that is text", () => {
  const { root, work, git, commit } = workRepo();
  commit("font.woff2", Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`${SECRETS["a GitHub token"]}\n`), Buffer.alloc(16)]));
  assert.equal(evaluate("git push", work).allow, true);
  writeFileSync(join(root, "attributes"), "*.js -diff\n");
  git("config", "core.attributesFile", join(root, "attributes"));
  const sha = commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
  asked(evaluate("git push", work), `\`src/config.js:1\` (commit ${sha})`, "secret-looking");
});

test("the name in a push is read as a commit: a branch named like a folder, a tag behind the word tag, and a branch that this very command creates", () => {
  const { work, git, commit } = workRepo();
  git("checkout", "-q", "-b", "docs");
  const sha = commit("docs/a.js", `const value = ${SECRETS["a GitHub token"]};\n`);
  git("tag", "v1");
  for (const command of ["git push -u origin docs", "git push origin tag v1", "git checkout -b fix/new && git push -u origin fix/new"]) asked(evaluate(command, work), `\`docs/a.js:1\` (commit ${sha})`);
});

test("a branch that this very command creates is read from where it starts, and a name that git does not know sends nothing", () => {
  const { work, git, commit } = workRepo();
  git("checkout", "-q", "-b", "wip");
  commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
  commit(".claude/settings.local.json", "{}\n");
  git("push", "-q", "origin", "origin/feat:refs/heads/release");
  git("fetch", "-q", "origin");
  for (const start of ["git checkout -q -b fix/new origin/feat", "git switch -q -c fix/new origin/feat", "git branch fix/new origin/feat", "git worktree add -q -b fix/new ../new origin/feat", "git checkout -q --no-track -b fix/new origin/feat && git cherry-pick wip"]) {
    assert.equal(evaluate(`${start} && git push -u origin fix/new`, work).allow, true, start);
  }
  assert.equal(evaluate("git checkout -q release && git push origin release", work).allow, true);
  assert.equal(evaluate("git push origin nosuch", work).allow, true);
  git("checkout", "-q", "release");
  assert.equal(evaluate("git checkout -b fix/new && git push -u origin fix/new", work).allow, true);
  for (const start of ["git checkout -b fix/new wip", "git switch -c fix/new wip", "git branch fix/new wip", "git branch -m wip fix/new", "git worktree add -b fix/new ../new wip"]) {
    const result = evaluate(`${start} && git push -u origin fix/new`, work);
    assert.equal(result.allow, false, start);
    assert.match(result.reason, /settings\.local\.json/, start);
  }
});

test("a setting of the user or a folder below the top does not hide a commit from the push scan", () => {
  for (const setting of ["log.showRoot=false", "diff.relative=true", "core.bigFileThreshold=1", "diff.interHunkContext=9"]) {
    const { work, git, commit } = workRepo();
    git("checkout", "-q", "--orphan", "first");
    mkdirSync(join(work, "sub"));
    const sha = commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
    git("config", ...setting.split("="));
    asked(evaluate("cd sub && git push -u origin first", work), `\`src/config.js:1\` (commit ${sha})`);
    commit(".claude/settings.local.json", "{}\n");
    assert.match(evaluate("cd sub && git push -u origin first", work).reason, /is refused because its commits add or change `\.claude\/settings\.local\.json`/, setting);
  }
});

test("the place is right beside unchanged lines, in a name with a blank, and in a commit that git shows as another one", () => {
  const { work, git, commit } = workRepo();
  git("config", "diff.interHunkContext", "9");
  const token = SECRETS["a GitHub token"];
  const near = commit("a.txt", `ONE\ntwo\nthree\nfour\nkey ${token}\n`);
  const blank = commit("my notes.md", `token ${token}\n`);
  asked(evaluate("git push", work), `\`a.txt:5\` (commit ${near})`, `\`my notes.md:1\` (commit ${blank})`);
  git("push", "-q", "origin", "feat");
  const kept = commit("kept.js", `const value = ${token};\n`);
  git("replace", "HEAD", "HEAD~1");
  git("reset", "-q", "--hard");
  asked(evaluate("git push", work), `\`kept.js:1\` (commit ${kept})`);
});

test("a hidden file that is too large to read does not hide the places found before it", () => {
  const { work, commit } = workRepo();
  commit(".gitattributes", "*.sql -diff\n");
  const sha = commit("src/config.js", `const value = ${SECRETS["a GitHub token"]};\n`);
  commit("dump.sql", "insert into t values (1);\n".repeat(2000));
  const question = pushedSecrets([], work, [], 20000);
  assert.ok(question.includes(`\`src/config.js:1\` (commit ${sha})`), question);
  assert.match(question, /too large to scan/);
});

test("a push that only deletes branches on the remote sends nothing, so the scan has nothing to say", () => {
  const { work, git, commit } = workRepo();
  commit("src/config.js", `const value = "${SECRETS["a GitHub token"]}";\n`);
  for (const args of [["origin", "--delete", "old"], ["-d", "origin", "old"], ["origin", ":old"], ["origin", "+:old"]]) assert.equal(pushedSecrets(args, work), null, args.join(" "));
  for (const args of [["origin", ":old", "feat"], ["origin", ":"], ["-o", "-d", "origin", "feat"], ["origin", ":/change:refs/heads/x"], ["--delete", "--no-delete", "origin", "feat"]]) assert.match(pushedSecrets(args, work), /src\/config\.js:1/, args.join(" "));
  git("checkout", "-q", "-b", "clean", "origin/feat");
  for (const flag of ["--all", "--branches", "--mirror"]) assert.match(pushedSecrets([flag, "origin"], work), /src\/config\.js:1/, flag);
});

test("a push of many names asks git once about all of them", () => {
  const { root, work, git, commit } = workRepo();
  commit("src/config.js", `const value = "${SECRETS["a GitHub token"]}";\n`);
  const names = Array.from({ length: 12 }, (_, at) => `topic-${at}`);
  for (const name of names) git("branch", name, "origin/feat");
  git("branch", "last");
  const path = process.env.PATH;
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const log = join(root, "calls");
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "git"), `#!/bin/sh\necho call >> "${log}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${join(root, "bin")}${delimiter}${path}`;
  try {
    assert.match(pushedSecrets(["origin", ...names, "no-such-name", "last"], work), /src\/config\.js:1/);
  } finally {
    process.env.PATH = path;
  }
  const calls = readFileSync(log, "utf8").split("\n").length - 1;
  assert.ok(calls <= 4, `${calls} git processes`);
});

test("one very long line does not hold up the push scan", () => {
  const { work, commit } = workRepo();
  commit(".gitattributes", "*.data.js -diff\n");
  commit("a.data.js", `export default "${"aB3-dE5_".repeat(60_000)}";\n${"-eyJabcdefghij".repeat(8_000)}\n`);
  const started = process.hrtime.bigint();
  assert.equal(evaluate("git push", work).allow, true);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 2000, `${ms} ms`);
});

test("the line number is the one in the commit that added the value, also inside an existing file", () => {
  const { work, commit } = workRepo();
  const sha = commit("a.txt", `one\ntwo\nkey ${SECRETS["a GitHub token"]}\nthree\nfour\n`);
  asked(evaluate("git push", work), `\`a.txt:3\` (commit ${sha})`);
});

test("a value added and removed again within the pushed commits still asks and names the commit that added it", () => {
  const { work, commit } = workRepo();
  const sha = commit("notes.md", `token ${SECRETS["a GitHub token"]}\n`);
  commit("notes.md", "nothing here\n");
  asked(evaluate("git push", work), `\`notes.md:1\` (commit ${sha})`);
});

test("a push with no secret-looking value, a long hex digest, or a value the remote already has goes through", () => {
  const { work, git, commit } = workRepo();
  commit("b.txt", `plain text\nsha256 ${"0123456789abcdef".repeat(4)}\n`);
  assert.equal(evaluate("git push", work).allow, true);
  commit("src/config.js", `const value = "${SECRETS["a GitHub token"]}";\n`);
  git("push", "-q", "origin", "feat");
  commit("c.txt", "c\n");
  assert.equal(evaluate("git push", work).allow, true);
});

test("more than five places are counted, not listed, and one place is named once", () => {
  const { work, commit } = workRepo();
  commit("many.txt", Array.from({ length: 7 }, (_, at) => `line ${at} ${SECRETS["a GitHub token"]}`).join("\n") + "\n");
  const result = evaluate("git push", work);
  asked(result, "`many.txt:5`", "and 2 more");
  assert.ok(!result.reason.includes("`many.txt:6`"), result.reason);
});

test("a push that is risky for another reason keeps that reason beside the secret one", () => {
  const { work, commit } = workRepo();
  commit("src/config.js", `const value = "${SECRETS["a GitHub token"]}";\n`);
  const plain = evaluate("git push --force origin feat", workRepo().work);
  assert.equal(plain.ask, true, plain.reason);
  const result = evaluate("git push --force origin feat", work);
  asked(result, "`src/config.js:1`", plain.reason);
});

test("commits too large to read ask instead of passing unscanned, and a folder that is no repository does not ask", () => {
  const { work, commit } = workRepo();
  commit("big.txt", "x".repeat(20000) + "\n");
  const question = pushedSecrets([], work, [], 1024);
  assert.match(question, /too large to scan for secret-looking values/);
  assert.equal(pushedSecrets([], work), null);
  assert.equal(pushedSecrets([], tempDir("tedy-no-repo-")), null);
});
