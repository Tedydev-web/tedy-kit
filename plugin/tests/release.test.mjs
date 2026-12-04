import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bumpVersion, release, releaseProblems, rollback } from "../lib/release.mjs";
import { releaseNotes, semverWarning } from "../lib/release-notes.mjs";
import { evaluate as guard } from "../gates/profile-guard-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const IDENTITY = ["-c", "user.email=t@example.com", "-c", "user.name=t"];
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });

function kitRepo(version = "1.2.3") {
  const repo = tempDir("tedy-release-kit-");
  const git = (...args) => execFileSync("git", ["-C", repo, ...IDENTITY, ...args], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  mkdirSync(join(repo, "plugin/.claude-plugin"), { recursive: true });
  writeFileSync(join(repo, "plugin/.claude-plugin/plugin.json"), `${JSON.stringify({ name: "tedy", version }, null, 2)}\n`);
  writeFileSync(join(repo, "README.md"), `/plugin marketplace add o/kit#v${version}\n\nThe \`#v${version}\` pins a release.\n`);
  git("add", ".");
  git("commit", "-q", "-m", "init");
  git("tag", "-a", `v${version}`, "-m", `v${version}`);
  return { repo, git };
}

test("bumpVersion writes the tag's version into plugin.json and every README pin, and commits it as the release build", () => {
  const { repo, git } = kitRepo();
  bumpVersion(repo, "v1.3.0");
  assert.equal(JSON.parse(readFileSync(join(repo, "plugin/.claude-plugin/plugin.json"), "utf8")).version, "1.3.0");
  assert.equal(readFileSync(join(repo, "README.md"), "utf8"), "/plugin marketplace add o/kit#v1.3.0\n\nThe `#v1.3.0` pins a release.\n");
  assert.equal(git("log", "-1", "--format=%s"), "build: release 1.3.0");
  assert.equal(git("status", "--porcelain"), "");
});

test("release notes group the commits since the last tag into breaking changes, features and fixes, leaving out the release build", () => {
  const { repo, git } = kitRepo();
  for (const subject of ["feat(map): mark the project folder", "fix(gates): ask before a weakening edit", "feat(skills)!: roles build a missing map", "docs(adr): record ADR 0037", "build: release 1.2.4"]) git("commit", "-q", "--allow-empty", "-m", subject);
  const notes = releaseNotes(repo, "v1.3.0");
  assert.equal(notes.previous, "v1.2.3");
  assert.equal(notes.level, "major");
  assert.equal(notes.text, ["v1.3.0", "", "Breaking:", "- skills: roles build a missing map", "", "Features:", "- map: mark the project folder", "", "Fixes:", "- gates: ask before a weakening edit", "", "Other:", "- adr: record ADR 0037", ""].join("\n"));
});

test("a BREAKING CHANGE footer counts as breaking, and the semver warning fires only when the tag bumps less than the commits need", () => {
  const { repo, git } = kitRepo("0.18.0");
  git("commit", "-q", "--allow-empty", "-m", "fix(release): add a rollback", "-m", "BREAKING CHANGE: the tag carries the notes");
  assert.equal(releaseNotes(repo, "v0.18.1").level, "major");
  assert.match(semverWarning("v0.18.0", "v0.18.1", "minor"), /v0\.18\.1 is a patch release, but the commits since v0\.18\.0 hold features/);
  assert.match(semverWarning("v1.4.0", "v1.5.0", "major"), /v1\.5\.0 is a minor release, but the commits since v1\.4\.0 hold breaking changes/);
  assert.equal(semverWarning("v0.18.0", "v0.19.0", "major"), null);
  assert.equal(semverWarning("v0.18.0", "v0.19.0", "minor"), null);
  assert.equal(semverWarning("v0.18.0", "v0.18.1", "patch"), null);
});

test("rollback moves the release worktree back to an existing tag and records it, and refuses a tag it does not have", () => {
  const { repo, git } = kitRepo();
  git("commit", "-q", "--allow-empty", "-m", "feat: next");
  git("tag", "-a", "v1.3.0", "-m", "v1.3.0");
  const live = tempDir("tedy-release-live-");
  const state = tempDir("tedy-release-state-");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", join(live, "wt"), "v1.3.0"]);
  rollback("v1.2.3", { repo, live: join(live, "wt"), state, fetch: false });
  assert.equal(execFileSync("git", ["-C", join(live, "wt"), "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), git("rev-parse", "v1.2.3^{commit}"));
  assert.equal(readFileSync(join(state, "release-tag"), "utf8"), "v1.2.3\n");
  assert.throws(() => rollback("v9.9.9", { repo, live: join(live, "wt"), state, fetch: false }), /no tag v9\.9\.9/);
});

test("the profile guard asks for a rollback with its own reason, naming the live-root move and no push", () => {
  const reason = guard({ tool_name: "Bash", tool_input: { command: "node plugin/scripts/release.mjs --rollback v0.17.0" }, cwd: "/w/tedy-kit" });
  assert.match(String(reason), /moves the release worktree the live plugin runs from back to an earlier tag/);
  assert.doesNotMatch(String(reason), /pushes/);
});

function published() {
  const { repo, git } = kitRepo();
  const origin = join(tempDir("tedy-release-origin-"), "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main", "v1.2.3");
  const live = join(tempDir("tedy-release-live-"), "live");
  execFileSync("git", ["clone", "-q", origin, live]);
  execFileSync("git", ["-C", live, "checkout", "-q", "--detach", "v1.2.3"]);
  git("commit", "-q", "--allow-empty", "-m", "feat: next");
  const remote = (ref) => execFileSync("git", ["-C", origin, "rev-parse", "--verify", "--quiet", ref], { encoding: "utf8" }).trim();
  const at = (dir) => execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  return { repo, git, origin, live, remote, at, state: tempDir("tedy-release-state-") };
}

const tagged = (git, tag) => git("tag", "--list", tag) === tag;

test("a release whose smoke run fails makes no tag, pushes nothing and leaves the live root where it was", () => {
  const { repo, git, live, remote, at, state } = published();
  const before = remote("main");
  const code = release("v1.3.0", { repo, live, state, smoke: () => { throw new Error("npm test failed"); } });
  assert.equal(code, 1);
  assert.equal(tagged(git, "v1.3.0"), false);
  assert.equal(remote("main"), before);
  assert.equal(at(live), git("rev-parse", "v1.2.3^{commit}"));
  assert.equal(existsSync(join(state, "release-tag")), false);
});

test("a release runs the smoke check on the commit it tags, then pushes main and the tag, moves the live root and records the tag last", () => {
  const { repo, git, live, remote, at, state } = published();
  const smoked = [];
  const code = release("v1.3.0", { repo, live, state, smoke: (dir) => smoked.push(at(dir)) });
  assert.equal(code, 0);
  assert.deepEqual(smoked, [git("rev-parse", "HEAD")]);
  assert.equal(git("rev-parse", "v1.3.0^{commit}"), git("rev-parse", "HEAD"));
  assert.equal(remote("main"), git("rev-parse", "HEAD"));
  assert.equal(remote("v1.3.0^{commit}"), git("rev-parse", "HEAD"));
  assert.equal(at(live), git("rev-parse", "HEAD"));
  assert.equal(readFileSync(join(state, "release-tag"), "utf8"), "v1.3.0\n");
});

test("the release check refuses a live root with local changes and a main that does not fast-forward origin", () => {
  const { repo, origin, live } = published();
  const scan = { denylist: join(tempDir("tedy-release-deny-"), "public-denylist.txt") };
  writeFileSync(scan.denylist, "");
  assert.deepEqual(releaseProblems(repo, "v1.3.0", live, scan), []);
  writeFileSync(join(live, "README.md"), "edited by hand\n");
  assert.match(releaseProblems(repo, "v1.3.0", live, scan).join("\n"), /the release worktree .* has local changes, so it would keep running old code after the push/);
  execFileSync("git", ["-C", live, "checkout", "-q", "--", "README.md"]);
  const other = join(tempDir("tedy-release-other-"), "other");
  execFileSync("git", ["clone", "-q", origin, other]);
  execFileSync("git", ["-C", other, ...IDENTITY, "commit", "-q", "--allow-empty", "-m", "fix: elsewhere"]);
  execFileSync("git", ["-C", other, "push", "-q", "origin", "main"]);
  assert.match(releaseProblems(repo, "v1.3.0", live, scan).join("\n"), /main does not fast-forward origin\/main; pull or rebase first/);
});

test("release syncs the Antigravity bundle, GEMINI.md and T3 provider links when geminiDir exists", () => {
  const { repo, live, state } = published();
  const realPlugin = new URL("../", import.meta.url).pathname;
  const root = tempDir("tedy-release-agy-");
  const gemini = join(root, ".gemini");
  const t3 = join(root, "providers");
  const profile = join(root, "profile");
  mkdirSync(gemini, { recursive: true });
  mkdirSync(join(t3, "p1", "config"), { recursive: true });
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "rules.md"), "# rules\n");

  const code = release("v1.3.0", {
    repo,
    live,
    state,
    gemini,
    t3Providers: t3,
    profile,
    agySourceDir: realPlugin,
    smoke: () => {},
  });
  assert.equal(code, 0);
  assert.equal(existsSync(join(gemini, "config", "plugins", "tedy", "plugin.json")), true);
  assert.equal(existsSync(join(t3, "p1", "config", "plugins", "tedy", "hooks.json")), true);
  assert.match(readFileSync(join(t3, "p1", "GEMINI.md"), "utf8"), /@\[tedy-rules\]\(/);
});
