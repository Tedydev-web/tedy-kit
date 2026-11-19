import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { envNames, formatEnvNames } from "../lib/pr-env-names.mjs";
import { commitFile, git } from "./git-sibling-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = fileURLToPath(new URL("../scripts/pr-env-names.mjs", import.meta.url));

function reviewRepo(change) {
  const dir = tempDir("tedy-env-names-");
  git(dir, "init", "-q", "-b", "main");
  commitFile(dir, "apps/family/.env.example", "VITE_API_URL=\nVITE_OLD_FLAG=\n");
  commitFile(dir, "apps/family/src/api.ts", "export const url = import.meta.env.VITE_API_URL;\nexport const flag = import.meta.env.VITE_OLD_FLAG;\nconst mode = import.meta.env.MODE;\n");
  commitFile(dir, "server/.env.example", "DATABASE_URL=\n");
  commitFile(dir, "server/src/db.ts", "const url = process.env.DATABASE_URL;\nconst legacy = process.env.LEGACY_TOKEN;\n");
  git(dir, "checkout", "-q", "-b", "pr");
  change(dir);
  return dir;
}

const scope = (result, folder) => result.scopes.find((entry) => entry.folder === folder);

test("a new read missing from the nearest example, a name added but read nowhere and a name no longer read are each listed for the author", () => {
  const dir = reviewRepo((repo) => {
    commitFile(repo, "apps/family/src/api.ts", "export const url = import.meta.env.VITE_API_URL;\nexport const bot = import.meta.env['VITE_BOT_NAME'];\n");
    commitFile(repo, "apps/family/.env.example", "VITE_API_URL=\nVITE_OLD_FLAG=\nexport VITE_UNUSED=1\n");
  });
  const family = scope(envNames(dir, "main", "pr"), "apps/family");
  assert.deepEqual(family.newReads, ["VITE_BOT_NAME"]);
  assert.deepEqual(family.missing, [{ name: "VITE_BOT_NAME", file: "apps/family/src/api.ts" }]);
  assert.deepEqual(family.addedUnused, ["VITE_UNUSED"]);
  assert.deepEqual(family.stale, ["VITE_OLD_FLAG"]);
  assert.deepEqual(family.storeCheck, ["VITE_BOT_NAME", "VITE_UNUSED"]);
});

test("a gap that was already there before the PR is not blamed on it, and platform names are ignored", () => {
  const dir = reviewRepo((repo) => commitFile(repo, "README.md", "docs\n"));
  const result = envNames(dir, "main", "pr");
  assert.deepEqual(result.scopes, []);
  assert.match(formatEnvNames(result), /no env name change seen/);
});

test("removing a name from the example while the code still reads it is listed as missing", () => {
  const dir = reviewRepo((repo) => commitFile(repo, "server/.env.example", "\n"));
  const server = scope(envNames(dir, "main", "pr"), "server");
  assert.deepEqual(server.removedFromExample, ["DATABASE_URL"]);
  assert.deepEqual(server.missing, [{ name: "DATABASE_URL", file: "server/src/db.ts" }]);
});

test("a read outside any example folder lands in its own group, and test files are not counted as reads", () => {
  const dir = reviewRepo((repo) => {
    commitFile(repo, "scripts/seed.ts", "const key = process.env.SEED_KEY;\n");
    commitFile(repo, "server/src/db.test.ts", "process.env.TEST_ONLY = '1';\n");
  });
  const result = envNames(dir, "main", "pr");
  assert.deepEqual(scope(result, "(no example)").newReads, ["SEED_KEY"]);
  assert.equal(scope(result, "server"), undefined);
  assert.match(formatEnvNames(result), /read with no \.env example in its folder or above, checked against every example:\n {2}read but missing from the example \(author\): SEED_KEY \(scripts\/seed\.ts\)/);
});

test("the CLI prints the groups and refuses a missing ref", () => {
  const dir = reviewRepo((repo) => commitFile(repo, "server/src/mail.ts", "const host = process.env.SMTP_HOST;\n"));
  const ok = spawnSync(process.execPath, [SCRIPT, "main", "pr"], { cwd: dir, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /server\/\.env example:\n {2}read but missing from the example \(author\): SMTP_HOST \(server\/src\/mail\.ts\)/);
  assert.match(ok.stdout, /new names to check in each environment's store \(user\): SMTP_HOST/);
  const bad = spawnSync(process.execPath, [SCRIPT, "main", "nope"], { cwd: dir, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /nope is not a commit/);
});

test("in a monorepo a shared package's reads count for every app example, so moving a read into it is not stale", () => {
  const dir = reviewRepo((repo) => {
    commitFile(repo, "apps/family/src/api.ts", "export const flag = import.meta.env.VITE_OLD_FLAG;\n");
    commitFile(repo, "packages/core/src/client.ts", "export const url = import.meta.env.VITE_API_URL;\nexport const ws = import.meta.env.VITE_SOCKET_URL;\n");
  });
  const result = envNames(dir, "main", "pr");
  assert.equal(scope(result, "apps/family"), undefined);
  const shared = scope(result, "(no example)");
  assert.deepEqual(shared.missing, [{ name: "VITE_SOCKET_URL", file: "packages/core/src/client.ts" }]);
  assert.deepEqual(shared.storeCheck, []);
});

test("names a CI or the hosting build provides (Jenkins, GitHub Actions, Amplify) are not leads for the author or the store", () => {
  const dir = reviewRepo((repo) => commitFile(repo, "scripts/ci/comment.mjs", "const run = [process.env.BUILD_NUMBER, process.env.BUILD_URL, process.env.JOB_NAME, process.env.GITHUB_SHA, process.env.AWS_BRANCH, process.env.SLACK_HOOK];\n"));
  const shared = scope(envNames(dir, "main", "pr"), "(no example)");
  assert.deepEqual(shared.newReads, ["SLACK_HOOK"]);
});
