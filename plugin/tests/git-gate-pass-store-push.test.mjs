import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate } from "../gates/git-gate.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

function repoOn(branch) {
  const root = tempDir("tedy-pass-store-push-");
  const work = join(root, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", branch, join(root, "remote.git")]);
  execFileSync("git", ["clone", "-q", join(root, "remote.git"), work], { stdio: "ignore" });
  const git = (...args) => execFileSync("git", ["-C", work, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  writeFileSync(join(work, "entry.gpg"), "fake ciphertext\n");
  git("add", "-A");
  git("commit", "-qm", "Add given password for entry to store.");
  return { root, work };
}

function withStore(root, check) {
  const profile = process.env.TEDY_PROFILE_DIR;
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "infra.json"), JSON.stringify({ pass: { root } }));
  try {
    check();
  } finally {
    rmSync(join(profile, "infra.json"), { force: true });
  }
}

test("a push of the pass store asks on any branch, because it publishes the store's secrets, while another repo's feature push does not", () => {
  const store = repoOn("feat");
  const other = repoOn("feat");
  withStore(`${store.work}/`, () => {
    for (const [command, cwd] of [["git push", store.work], ["git push origin feat", store.work], [`git -C ${store.work} push`, other.root]]) {
      const verdict = evaluate(command, cwd);
      assert.equal(verdict?.ask, true, command);
      assert.match(verdict.reason, new RegExp(`pushes the pass store at ${store.work.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`), command);
      assert.match(verdict.reason, /Allow it only if the user approved this secret change/, command);
    }
    const plain = evaluate("git push", other.work);
    assert.ok(!plain || plain.allow || !/pass store/.test(plain.reason ?? ""), JSON.stringify(plain));
  });
});

test("with no infra.json a feature push stays unasked, and an unreadable infra.json makes a push ask, since the gate cannot rule out the pass store", () => {
  const repo = repoOn("feat");
  const verdict = evaluate("git push", repo.work);
  assert.ok(!verdict || verdict.allow || !/pass store/.test(verdict.reason ?? ""), JSON.stringify(verdict));
  const profile = process.env.TEDY_PROFILE_DIR;
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "infra.json"), "{ not json");
  try {
    const broken = evaluate("git push", repo.work);
    assert.equal(broken?.ask, true, JSON.stringify(broken));
    assert.match(broken.reason, /infra\.json could not be read, so the gate cannot tell whether this push publishes the pass store/);
  } finally {
    rmSync(join(profile, "infra.json"), { force: true });
  }
});
