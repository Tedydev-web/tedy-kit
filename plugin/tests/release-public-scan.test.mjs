import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
