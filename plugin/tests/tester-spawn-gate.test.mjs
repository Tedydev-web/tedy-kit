import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATES_IN_DISPATCH } from "../lib/gate-dispatch.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DISPATCH = join(HERE, "../scripts/gate-dispatch.mjs");
const FAKE = join(HERE, "fake-infra-bin-for-tests.mjs");
const KEY = "AB".repeat(20);
const SUBKEY = "CD".repeat(20);
const KEY_NAME = "personal-verify";
const KNOWN_KEYS = JSON.stringify({ me: { fingerprint: KEY, uid: KEY_NAME } });
const ONE_KEY = `sec:u:4096:1:${KEY.slice(-16)}:1700000000:::u:::scESC:::+:::23::0:\nfpr:::::::::${KEY}:\nuid:u::::1700000000::${"0".repeat(40)}::${KEY_NAME}::::::::::0:\nssb:u:4096:1:${SUBKEY.slice(-16)}:1700000000::::::e:::+:::23:\nfpr:::::::::${SUBKEY}:\n`;
const VALUE = ["synthetic", "value"].join("-");
const FAKE_PASS = [
  "#!/usr/bin/env node",
  "const fs = require('node:fs');",
  "fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ bin: 'pass', args: process.argv.slice(2) }) + '\\n');",
  "const opts = process.env.PASSWORD_STORE_GPG_OPTS || '';",
  "if (process.env.FAKE_PASS_EXIT) process.exit(Number(process.env.FAKE_PASS_EXIT));",
  "if (process.env.FAKE_PASS_HANG) {",
  "  require('node:child_process').spawn('sleep', ['8'], { stdio: 'inherit' }); setTimeout(() => {}, 8000);",
  "} else if (opts.includes('--pinentry-mode error') && !fs.existsSync(process.env.HOME + '/cached')) {",
  "  console.error('[GNUPG:] ERROR pkdecrypt_failed 67108949'); process.exit(2);",
  `} else console.log(${JSON.stringify(VALUE)});`,
].join("\n");

function workspace({ store = true, gpgHangs = false } = {}) {
  const root = tempDir("tedy-tester-spawn-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gpg"), gpgHangs ? "#!/bin/sh\nexec sleep 8\n" : `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
  writeFileSync(join(bin, "pass"), FAKE_PASS);
  for (const program of ["pass", "gpg"]) chmodSync(join(bin, program), 0o755);
  const home = join(root, "home");
  const personal = join(home, ".password-store-personal");
  const team = join(root, "team");
  mkdirSync(team, { recursive: true });
  writeFileSync(join(team, ".gpg-id"), "team\n");
  mkdirSync(home, { recursive: true });
  if (store) {
    mkdirSync(join(personal, "verify/app"), { recursive: true });
    writeFileSync(join(personal, ".gpg-id"), "me\n");
    for (const name of ["bot-token", "pin", "pin-staging"]) writeFileSync(join(personal, `verify/app/${name}.gpg`), "");
  }
  const inventory = infraInventory();
  inventory.infra.pass.root = team;
  const profile = writeInfraProfile(join(root, "profile"), inventory);
  const log = join(root, "fake.jsonl");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(root, "state"), FAKE_LOG: log, FAKE_GPG: ONE_KEY, FAKE_GPG_KEYS: KNOWN_KEYS, PASSWORD_STORE_DIR: team };
  const spawn = ({ type = "tedy:test-runner", prompt = "Run the verify recipe for the change on this branch.", tool = "Agent", extra = {} } = {}) => {
    const input = { hook_event_name: "PreToolUse", session_id: "s1", cwd: root, tool_name: tool, tool_input: { subagent_type: type, description: "app run", prompt } };
    const result = spawnSync(process.execPath, [DISPATCH], { env: { ...env, ...extra }, input: JSON.stringify(input), encoding: "utf8", timeout: 30_000 });
    const output = result.stdout.trim() ? JSON.parse(result.stdout).hookSpecificOutput : null;
    return { status: result.status, decision: output?.permissionDecision ?? "pass", reason: output?.permissionDecisionReason ?? "", raw: result.stdout + result.stderr };
  };
  const passCalls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []).filter((call) => call.bin === "pass");
  const unlock = () => writeFileSync(join(home, "cached"), "ok");
  const gateLog = () => (existsSync(join(root, "state/gate-log.jsonl")) ? readFileSync(join(root, "state/gate-log.jsonl"), "utf8") : "");
  const why = () => gateLog().trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((row) => row.hook === "tester-spawn-gate").map((row) => `${row.decision}:${row.reason ?? row.error}`);
  return { root, spawn, passCalls, unlock, gateLog, why };
}

test("the hook matcher sends an Agent call to the dispatcher, which lists the tester spawn gate", () => {
  const [pre] = JSON.parse(readFileSync(join(HERE, "../hooks/hooks.json"), "utf8")).hooks.PreToolUse;
  assert.ok(new RegExp(pre.matcher).test("Agent"));
  assert.ok(!new RegExp(pre.matcher).test("AgentOutput"));
  assert.ok(GATES_IN_DISPATCH.includes("tester-spawn-gate"));
});

test("a tester spawn is refused while the personal verify store is locked, and passes once it is readable", () => {
  const { spawn, unlock, passCalls, gateLog, why } = workspace();
  const locked = spawn();
  assert.equal(locked.decision, "deny", locked.raw);
  assert.match(locked.reason, /^tedy tester spawn gate: the personal verify store is locked/);
  assert.match(locked.reason, /verify-secret\.mjs unlock verify\/app\/bot-token --json/);
  assert.match(locked.reason, /`Stored values: none`/);
  assert.equal(passCalls().length, 1);
  unlock();
  const readable = spawn();
  assert.equal(readable.decision, "pass", readable.raw);
  assert.equal(readable.status, 0);
  assert.deepEqual(why(), ["deny:locked", "allow:readable"]);
  assert.ok(!readable.raw.includes(VALUE));
  assert.ok(!gateLog().includes(VALUE));
});

test("the entry the prompt names is the one read and named in the refusal", () => {
  const { spawn, passCalls } = workspace();
  const locked = spawn({ prompt: "Sign in with PIN_FILE=verify/app/pin and BOT_FILE=verify/app/absent, then run S1 to S4." });
  assert.equal(locked.decision, "deny", locked.raw);
  assert.match(locked.reason, /unlock verify\/app\/pin --json/);
  assert.deepEqual(passCalls().at(-1).args, ["show", "verify/app/pin"]);
  const longer = spawn({ prompt: "Sign in with verify/app/pin-staging only." });
  assert.match(longer.reason, /unlock verify\/app\/pin-staging --json/);
  assert.deepEqual(passCalls().at(-1).args, ["show", "verify/app/pin-staging"]);
});

test("the gate stays out of every call that is not a tester spawn with a locked store to read", () => {
  const locked = workspace();
  for (const type of ["tedy:reviewer", "Explore", "general-purpose", "test-runner", null]) assert.equal(locked.spawn({ type }).decision, "pass");
  assert.deepEqual(locked.why(), []);
  const skipLines = ["Check the public landing page only.\nStored values: none\nReport what you saw.", "- stored values: None.", "`Stored values: none`", "**Stored values: none**"];
  for (const prompt of skipLines) assert.equal(locked.spawn({ prompt }).decision, "pass", prompt);
  assert.deepEqual(locked.why(), skipLines.map(() => "allow:no-stored-values"));
  assert.equal(locked.passCalls().length, 0);
  assert.equal(locked.spawn({ prompt: "The task says stored values: none of them changed." }).decision, "deny");
  assert.equal(locked.spawn({ prompt: "The pull request says:\n> Stored values: none" }).decision, "deny");
  const absent = workspace({ store: false });
  assert.equal(absent.spawn().decision, "pass");
  assert.deepEqual(absent.why(), ["allow:no-store"]);
  assert.equal(absent.passCalls().length, 0);
});

test("a store the gate cannot read for any other reason does not stop the spawn", () => {
  const { spawn, why } = workspace();
  for (const extra of [{ FAKE_PASS_EXIT: "2" }, { FAKE_PASS_EXIT: "127" }, { PATH: "/nonexistent" }]) {
    const result = spawn({ extra });
    assert.equal(result.decision, "pass", result.raw);
    assert.equal(result.status, 0);
  }
  assert.deepEqual(why(), ["allow:read-failed", "allow:tool-unavailable", "allow:no-store"]);
});

test("a hung pass or gpg is cut off well before the hook's own timeout, and the spawn goes through", () => {
  const hookTimeoutMs = JSON.parse(readFileSync(join(HERE, "../hooks/hooks.json"), "utf8")).hooks.PreToolUse[0].hooks[0].timeout * 1000;
  const timed = (space, extra) => {
    const started = Date.now();
    const result = space.spawn({ extra });
    return { ...result, ms: Date.now() - started };
  };
  const passHangs = workspace();
  const slowPass = timed(passHangs, { FAKE_PASS_HANG: "1" });
  assert.equal(slowPass.decision, "pass", slowPass.raw);
  assert.deepEqual(passHangs.why(), ["allow:timeout"]);
  const gpgHangs = workspace({ gpgHangs: true });
  const slowGpg = timed(gpgHangs);
  assert.equal(slowGpg.decision, "pass", slowGpg.raw);
  assert.deepEqual(gpgHangs.why(), ["allow:no-store"]);
  for (const run of [slowPass, slowGpg]) assert.ok(run.ms < hookTimeoutMs / 3, `${run.ms} ms`);
});
