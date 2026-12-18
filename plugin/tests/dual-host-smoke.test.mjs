import "./test-isolation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { runContractCheck } from "../lib/dual-host-smoke.mjs";

const CLI = new URL("../scripts/dual-host-smoke.mjs", import.meta.url).pathname;

test("dual-host-smoke check verifies symmetric Claude and Antigravity hook contracts end to end", () => {
  const result = runContractCheck({ validateBins: false });
  assert.equal(result.ok, true, JSON.stringify(result, null, 2));
  const names = result.checks.map((c) => c.name);
  assert.deepEqual(names, [
    "no-comments-symmetry",
    "clean-push-auto-allow-symmetry",
    "one-way-grant-unlock-symmetry",
    "compaction-role-recovery-symmetry",
    "codex-hook-and-bundle-symmetry",
  ]);
});

test("dual-host-smoke CLI prints help on --help, exits 0 on check --no-bins, and exits 2 on bad usage", () => {
  const help = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /usage: dual-host-smoke\.mjs/);

  const check = spawnSync(process.execPath, [CLI, "check", "--no-bins"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
  assert.equal(JSON.parse(check.stdout).ok, true);

  const bad = spawnSync(process.execPath, [CLI, "unknown"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
});
