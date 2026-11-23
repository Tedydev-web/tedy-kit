import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";

const MODULE = new URL("../lib/hook-io.mjs", import.meta.url).href;
const REVIEWER_GATE = fileURLToPath(new URL("../gates/reviewer-gate.mjs", import.meta.url));
const { MAX_GATE_LOG_BYTES } = await import(MODULE);
const rows = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const filler = (count) => Array.from({ length: count }, (_, at) => JSON.stringify({ at: "2026-01-01T00:00:00.000Z", hook: "old", decision: "allow", n: at, pad: "x".repeat(900) })).join("\n") + "\n";
const logOnce = (state, fields, input = "") =>
  spawnSync(process.execPath, ["--input-type=module", "-e", `import { logGate, readHookInput } from ${JSON.stringify(MODULE)}; if (process.env.READ) readHookInput(); logGate(${JSON.stringify(fields)});`], { input, encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state, ...(input && { READ: "1" }) } });

test("a gate log over the limit moves to one older file, and parallel writers lose neither the old rows nor their own", async () => {
  const state = tempDir("tedy-state-");
  const log = join(state, "gate-log.jsonl");
  const older = join(state, "gate-log.1.jsonl");
  const barrier = join(state, "go");
  const count = Math.ceil(MAX_GATE_LOG_BYTES / 900);
  writeFileSync(log, filler(count));
  const script = `import { existsSync } from "node:fs";
import { logGate } from ${JSON.stringify(MODULE)};
while (!existsSync(process.env.BARRIER)) await new Promise((done) => setTimeout(done, 5));
logGate({ hook: "new", decision: "deny", n: Number(process.env.N) });`;
  const writers = Array.from({ length: 16 }, (_, n) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TEDY_STATE_DIR: state, BARRIER: barrier, N: String(n) } });
    return new Promise((done) => child.on("exit", done));
  });
  await new Promise((done) => setTimeout(done, 400));
  writeFileSync(barrier, "");
  assert.deepEqual(await Promise.all(writers), Array(16).fill(0));
  const kept = rows(older);
  const fresh = rows(log);
  assert.equal(kept.filter((row) => row.hook === "old").length, count);
  assert.equal(fresh.filter((row) => row.hook === "old").length, 0);
  assert.deepEqual([...kept, ...fresh].filter((row) => row.hook === "new").map((row) => row.n).sort((a, b) => a - b), Array.from({ length: 16 }, (_, n) => n));
  assert.equal(existsSync(`${log}.rotating`), false);
});

test("a gate log under the limit stays in place", () => {
  const state = tempDir("tedy-state-");
  writeFileSync(join(state, "gate-log.jsonl"), filler(3));
  assert.equal(logOnce(state, { hook: "new", decision: "deny" }).status, 0);
  assert.equal(rows(join(state, "gate-log.jsonl")).length, 4);
  assert.equal(existsSync(join(state, "gate-log.1.jsonl")), false);
});

test("a rotation that fails keeps the row, and a guard left by a dead writer is cleared", () => {
  const state = tempDir("tedy-state-");
  const log = join(state, "gate-log.jsonl");
  writeFileSync(log, filler(Math.ceil(MAX_GATE_LOG_BYTES / 900)));
  mkdirSync(join(state, "gate-log.1.jsonl", "blocks-the-rename"), { recursive: true });
  const failed = logOnce(state, { hook: "new", decision: "deny", n: 1 });
  assert.equal(failed.status, 0);
  assert.match(failed.stderr, /tedy gate log rotation failed/);
  assert.equal(rows(log).at(-1).n, 1);
  assert.equal(existsSync(`${log}.rotating`), false);

  const held = tempDir("tedy-state-");
  writeFileSync(join(held, "gate-log.jsonl"), filler(Math.ceil(MAX_GATE_LOG_BYTES / 900)));
  writeFileSync(join(held, "gate-log.jsonl.rotating"), "");
  assert.equal(logOnce(held, { hook: "new", decision: "deny", n: 1 }).status, 0);
  assert.equal(existsSync(join(held, "gate-log.1.jsonl")), false);
  assert.equal(rows(join(held, "gate-log.jsonl")).at(-1).n, 1);
  assert.equal(existsSync(join(held, "gate-log.jsonl.rotating")), true);

  const stale = tempDir("tedy-state-");
  writeFileSync(join(stale, "gate-log.jsonl"), filler(Math.ceil(MAX_GATE_LOG_BYTES / 900)));
  writeFileSync(join(stale, "gate-log.jsonl.rotating"), "");
  const past = new Date(Date.now() - 120_000);
  utimesSync(join(stale, "gate-log.jsonl.rotating"), past, past);
  logOnce(stale, { hook: "new", decision: "deny", n: 1 });
  logOnce(stale, { hook: "new", decision: "deny", n: 2 });
  assert.equal(rows(join(stale, "gate-log.jsonl")).filter((row) => row.hook === "old").length, 0);
  assert.ok(rows(join(stale, "gate-log.1.jsonl")).some((row) => row.hook === "old"));
});

test("every row carries the session, the tool and the directory of the hook call, and a field the gate sets wins", () => {
  const state = tempDir("tedy-state-");
  const input = JSON.stringify({ session_id: "s-1", tool_name: "Bash", cwd: "/work", tool_input: { command: "ls" } });
  assert.equal(logOnce(state, { hook: "t", decision: "deny" }, input).status, 0);
  assert.equal(logOnce(state, { hook: "t", decision: "ask", cwd: "/inner", tool: "Monitor" }, input).status, 0);
  assert.equal(logOnce(state, { hook: "t", decision: "pass" }).status, 0);
  const [plain, own, bare] = rows(join(state, "gate-log.jsonl"));
  assert.deepEqual([plain.session, plain.tool, plain.cwd], ["s-1", "Bash", "/work"]);
  assert.deepEqual([own.session, own.tool, own.cwd], ["s-1", "Monitor", "/inner"]);
  assert.deepEqual(["session", "tool", "cwd"].filter((key) => key in bare), []);
  assert.equal("command" in plain, false);
});

test("a gate still decides when the gate log cannot be written", () => {
  const state = join(tempDir("tedy-state-"), "a-file-not-a-folder");
  writeFileSync(state, "");
  const run = spawnSync(process.execPath, [REVIEWER_GATE], { input: JSON.stringify({ tool_name: "Bash", agent_type: "tedy:reviewer", tool_input: { command: "rm x" }, cwd: "/work" }), encoding: "utf8", env: { ...process.env, TEDY_STATE_DIR: state } });
  assert.equal(run.status, 0);
  assert.match(run.stderr, /tedy gate log failed/);
  assert.equal(JSON.parse(run.stdout).hookSpecificOutput.permissionDecision, "deny");
});
