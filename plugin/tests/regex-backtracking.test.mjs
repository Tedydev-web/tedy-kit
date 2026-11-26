import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";

const PROBE = fileURLToPath(new URL("./regex-backtracking-probe.mjs", import.meta.url));

test("no gate regex passes 1,000 ms of CPU time at 200,000 crafted characters or keeps growing far faster than linear up to 800,000", () => {
  const run = spawnSync(process.execPath, [PROBE], { encoding: "utf8", timeout: 300_000 });
  assert.equal(run.signal, null, "the probe did not finish within 300 s");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), []);
});

test("the probe measures a shape over the limit again across a sixteen-fold span: quadratic growth is reported, a slow run seen once is not", () => {
  const fixture = join(tempDir("tedy-growth-probe-"), "targets.mjs");
  writeFileSync(
    fixture,
    `const spin = (ms) => {
  const start = process.cpuUsage();
  for (;;) {
    const used = process.cpuUsage(start);
    if ((used.user + used.system) / 1000 >= ms) return;
  }
};
let calls = 0;
export default {
  "grows every time": (text) => spin(4 * (text.length / 50_000) ** 2),
  "slow once": (text) => {
    calls += 1;
    spin(calls <= 6 && text.length > 100_000 ? 96 : (6 * text.length) / 50_000);
  },
};
`,
  );
  const run = spawnSync(process.execPath, [PROBE], { encoding: "utf8", timeout: 120_000, env: { ...process.env, GROWTH_PROBE_TARGETS: fixture } });
  assert.equal(run.status, 0, run.stderr);
  const slow = JSON.parse(run.stdout);
  assert.equal(slow.length, 1, run.stdout);
  assert.match(slow[0], /^grows every time \/ .*: grows \d+\.\dx from 50000 to 800000 characters .*, above 128x$/);
});
