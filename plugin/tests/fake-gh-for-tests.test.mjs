import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runWithFakeGh } from "./fake-gh-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const caller = join(tempDir("tedy-ghcaller-"), "call-gh.mjs");
writeFileSync(caller, `import { spawnSync } from "node:child_process";\nconst r = spawnSync("gh", process.argv.slice(2), { encoding: "utf8" });\nprocess.stdout.write(r.stdout);\nprocess.stderr.write(r.stderr);\nprocess.exit(r.status ?? 1);\n`);

test("the fake gh fails a call it has no fixture for, so a test cannot pass on an empty default", () => {
  const run = runWithFakeGh(caller, ["label", "list"]);
  assert.equal(run.status, 1);
  assert.match(run.out, /fake gh: no fixture for: label list/);
});

test("the fake gh answers an unmatched call with the fixture's default when the test sets one", () => {
  const run = runWithFakeGh(caller, ["label", "list"], { fixture: { default: "bug\n" } });
  assert.equal(run.status, 0);
  assert.equal(run.out, "bug\n");
});
