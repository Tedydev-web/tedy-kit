import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { HOST_SESSION_MARKERS } from "./test-isolation.mjs";

const isolation = fileURLToPath(new URL("./test-isolation.mjs", import.meta.url));

test("test-isolation clears every host session marker a live Claude, T3 or Antigravity session exports", () => {
  const leaked = Object.fromEntries(HOST_SESSION_MARKERS.map((name) => [name, `leaked-${name.toLowerCase()}`]));
  const probe = `await import(${JSON.stringify(isolation)}); process.stdout.write(JSON.stringify(${JSON.stringify(HOST_SESSION_MARKERS)}.filter((name) => process.env[name] !== undefined)));`;
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    env: { ...process.env, ...leaked },
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(JSON.parse(res.stdout), []);
});

test("the marker list covers the host identity variables kit code reads", () => {
  for (const name of ["CLAUDE_CODE_ENTRYPOINT", "TEDY_SESSION_ID", "T3CODE_THREAD_ID", "CLAUDE_CODE_SESSION_ID", "ANTIGRAVITY_CONVERSATION_ID"]) {
    assert.ok(HOST_SESSION_MARKERS.includes(name), name);
  }
});
