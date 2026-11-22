import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bumpVersion, rollback } from "../lib/release.mjs";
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
