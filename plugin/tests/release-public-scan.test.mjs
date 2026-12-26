import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { publicScanKnownRatchetErrors } from "../lib/kit-governance-checks.mjs";
import { releaseNotes } from "../lib/release-notes.mjs";
import { releaseProblems } from "../lib/release.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

function repoWith(files) {
  const repo = tempDir("tedy-release-scan-repo-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q", "-b", "main");
  const all = { "plugin/.claude-plugin/plugin.json": JSON.stringify({ version: "1.2.3" }), ...files };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(join(repo, path, ".."), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git("add", ".");
  git("-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "init");
  return repo;
}

const denylist = join(tempDir("tedy-release-scan-deny-"), "public-denylist.txt");
writeFileSync(denylist, "zebracorp\n");
const live = tempDir("tedy-release-scan-live-");

test("a release stops on a public-scan hit that is not in docs/public-scan-known.txt, naming the file and rule", () => {
  const repo = repoWith({ "notes.md": "made for zebracorp\n" });
  assert.match(releaseProblems(repo, "v1.2.3", live, { denylist }).join("\n"), /notes\.md.*denylist#1/);
});

test("a release passes a hit listed in docs/public-scan-known.txt and stops when a file has more hits of the rule than listed", () => {
  const known = { "docs/public-scan-known.txt": "notes.md denylist#1 1\n" };
  assert.deepEqual(releaseProblems(repoWith({ ...known, "notes.md": "made for zebracorp\n" }), "v1.2.3", live, { denylist }), []);
  const more = releaseProblems(repoWith({ ...known, "notes.md": "made for zebracorp\nzebracorp again\n" }), "v1.2.3", live, { denylist });
  assert.match(more.join("\n"), /notes\.md.*denylist#1.*2.*1/);
  const malformed = releaseProblems(repoWith({ "docs/public-scan-known.txt": "notes.md denylist#1 many\n", "notes.md": "made for zebracorp\n" }), "v1.2.3", live, { denylist });
  assert.match(malformed.join("\n"), /public-scan-known\.txt:1 is not/);
  assert.match(malformed.join("\n"), /notes\.md denylist#1 1 time/);
});

test("a release stops when the profile has no public-scan denylist", () => {
  const repo = repoWith({});
  const missing = join(tempDir("tedy-release-scan-nodeny-"), "public-denylist.txt");
  assert.match(releaseProblems(repo, "v1.2.3", live, { denylist: missing }).join("\n"), /no public-scan denylist/);
  assert.match(releaseProblems(repo, "v1.2.3", live).join("\n"), /no public-scan denylist/);
});

function talking(repo) {
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args], { encoding: "utf8" }).trim();
  const say = (...parts) => {
    const file = join(tempDir("tedy-release-scan-message-"), "message.txt");
    writeFileSync(file, `${parts.join("\n\n")}\n`);
    git("commit", "-q", "--allow-empty", "-F", file);
    return `commit:${git("rev-parse", "HEAD").slice(0, 12)}`;
  };
  return { git, say };
}

const named = (problems) => problems.map((line) => line.split(" ").slice(0, 2).join(" ")).sort();

test("a release reads the commit messages since the last tag, and a commit named in docs/public-scan-known.txt passes", () => {
  const repo = repoWith({});
  const { git, say } = talking(repo);
  const problems = () => releaseProblems(repo, "v1.2.4", live, { denylist });
  say("fix: a page for Zebracorp");
  git("tag", "-a", "v1.2.3", "-m", "v1.2.3");
  say("fix: pin the action", `At ${"0f".repeat(20)}, reviewed.`);
  assert.deepEqual(problems(), []);
  const told = say("fix: a button", "Zebracorp asked for it.\n\nzebracorp again");
  const mailed = say("fix: a form", `Reported by jo@${"shop"}.test`);
  assert.deepEqual(named(problems()), [`${mailed} email`, `${told} denylist#1`].sort());
  assert.match(problems()[0], /notes of the tag/);
  assert.doesNotMatch(problems().join("\n"), /zebracorp|shop\.test/i);
  mkdirSync(join(repo, "docs"));
  writeFileSync(join(repo, "docs/public-scan-known.txt"), `${told} denylist#1 1\n${mailed} email 1\n`);
  git("add", ".");
  say("build: accept two messages");
  assert.deepEqual(problems(), []);
  assert.deepEqual(publicScanKnownRatchetErrors(repo), []);
});

test("no part of a message is left out: its first line, a merged branch, what follows a control byte, more than a megabyte", () => {
  const repo = repoWith({});
  const { git, say } = talking(repo);
  git("tag", "-a", "v1.2.3", "-m", "v1.2.3");
  const first = say("fix: the page of zebracorp", "A button was cut.");
  git("checkout", "-q", "-b", "side");
  const side = say("fix: a path", `Seen in ${["", "home", "someone", "notes"].join("/")}, with ${["ghp", "a1B2c3D4".repeat(5)].join("_")}`);
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "Merge branch side", "side");
  const cut = [say("fix: a byte", "a \x1f zebracorp"), say("fix: a byte", "a \x1e zebracorp"), say("fix: a byte", "\x1ezebracorp\x1fjo")];
  const found = [`${first} denylist#1`, `${side} home-path`, `${side} secret`, ...cut.map((commit) => `${commit} denylist#1`)].sort();
  const problems = () => releaseProblems(repo, "v1.2.4", live, { denylist });
  assert.deepEqual(named(problems()), found);
  mkdirSync(join(repo, "docs"));
  writeFileSync(join(repo, "docs/public-scan-known.txt"), `${side} secret 1\n`);
  git("add", ".");
  const long = say("build: accept one of two", `${"word ".repeat(12)}\n`.repeat(20_000), "zebracorp");
  const left = [...found.filter((hit) => hit !== `${side} secret`), `${long} denylist#1`].sort();
  assert.deepEqual(named(problems()), left);
  assert.match(releaseNotes(repo, "v1.2.4").text, /accept one of two/);
  const withoutDenylist = releaseProblems(repo, "v1.2.4", live, { denylist: join(repo, "missing"), allowMissingDenylist: true });
  assert.deepEqual(named(withoutDenylist), [`${side} home-path`]);
  git("tag", "-a", "v1.2.4", "-m", "v1.2.4");
  assert.deepEqual(named(problems().filter((line) => line.startsWith("commit:"))), left);
});

test("a line for a commit in docs/public-scan-known.txt is held to its form, and a file whose name looks like one is still counted", () => {
  const good = "commit:0123456789ab denylist#1 1";
  const bad = ["commit:0123456789ab denylist#1 2", "commit:01234567 email 1", `commit:${"0123456789".repeat(4)} email 1`, "commit:0123456789AB email 1", "commit: 0123456789ab email 1", "commit:nonsense email 1", "commit:0123456789ab"];
  const repo = repoWith({ "docs/public-scan-known.txt": `${[good, ...bad, "commits.md email 1", "cap:table.md email 1"].join("\n")}\n`, "commits.md": "a\n", "cap:table.md": "a\n" });
  const errors = publicScanKnownRatchetErrors(repo, []);
  assert.deepEqual(errors.filter((line) => line.includes("is not")), bad.map((_, at) => `docs/public-scan-known.txt:${at + 2} is not "commit:<12 hex> <rule> 1"`));
  assert.deepEqual(["commits.md", "cap:table.md"].map((file) => errors.filter((line) => line.includes(file)).length), [1, 1]);
  assert.equal(errors.length, bad.length + 2);
});
