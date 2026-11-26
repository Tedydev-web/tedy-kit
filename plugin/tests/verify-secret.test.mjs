import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "../scripts/verify-secret.mjs");
const FAKE = join(HERE, "fake-infra-bin-for-tests.mjs");
const PIN = ["48", "15"].join("");
const ENTRY = "verify/app/pin";

function workspace({ store = true } = {}) {
  const root = tempDir("tedy-verify-secret-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "pass"), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
  chmodSync(join(bin, "pass"), 0o755);
  const home = join(root, "home");
  const personal = join(home, ".password-store-personal");
  const team = join(root, "team");
  mkdirSync(join(team, "verify/app"), { recursive: true });
  writeFileSync(join(team, ".gpg-id"), "team\n");
  writeFileSync(join(team, `${ENTRY}.gpg`), "");
  mkdirSync(home, { recursive: true });
  if (store) {
    mkdirSync(join(personal, "verify/app"), { recursive: true });
    writeFileSync(join(personal, ".gpg-id"), "me\n");
    writeFileSync(join(personal, `${ENTRY}.gpg`), "");
  }
  const inventory = infraInventory();
  inventory.infra.pass.root = team;
  const profile = writeInfraProfile(join(root, "profile"), inventory);
  const state = join(root, "state");
  const log = join(root, "fake.jsonl");
  const helper = join(root, "helper.mjs");
  writeFileSync(helper, 'import { readFileSync, statSync } from "node:fs";\nconst file = process.env.PIN_FILE;\nprocess.stdout.write(`value=${readFileSync(file, "utf8")} path=${file} mode=${(statSync(file).mode & 0o777).toString(8)} store=${process.env.PASSWORD_STORE_DIR ?? "unset"}\\n`);\nprocess.stderr.write(`again ${readFileSync(file, "utf8")}\\n`);\nprocess.exit(7);\n');
  const base = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state, FAKE_LOG: log, FAKE_SECRET: PIN, PASSWORD_STORE_DIR: team };
  const run = (args = ["run", "--file", `PIN_FILE=${ENTRY}`, "--", process.execPath, helper], extra = {}) => {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...base, ...extra }, encoding: "utf8", timeout: 30_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const passCalls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  return { root, home, personal, team, state, helper, run, passCalls };
}

test("the entry reaches the child as a 0600 file under the guarded folder, masked in its output and removed afterwards", () => {
  const { personal, state, run, passCalls } = workspace();
  const secrets = join(state, "infra-secrets");
  mkdirSync(join(secrets, "verify-old"), { recursive: true });
  mkdirSync(join(secrets, "run-other"));
  const hourAgo = new Date(Date.now() - 3_600_000);
  utimesSync(join(secrets, "verify-old"), hourAgo, hourAgo);
  utimesSync(join(secrets, "run-other"), hourAgo, hourAgo);
  const result = run();
  assert.equal(result.status, 7);
  assert.ok(!result.stdout.includes(PIN) && !result.stderr.includes(PIN), "the value is printed");
  assert.match(result.stdout, /^value=\*\*\* path=(\S+) mode=600 store=unset\n$/);
  assert.equal(result.stderr, "again ***\n");
  const path = result.stdout.match(/path=(\S+)/)[1];
  assert.ok(path.startsWith(`${secrets}/verify-`) && path.endsWith("/PIN_FILE"), path);
  assert.deepEqual(readdirSync(secrets), ["run-other"]);
  assert.deepEqual(passCalls().map((call) => [call.args, call.env.PASSWORD_STORE_DIR]), [[["show", ENTRY], realpathSync(personal)]]);
});

test("a name or an entry outside the narrow form is refused before pass runs", () => {
  const { helper, run, passCalls } = workspace();
  const withFile = (file) => run(["run", "--file", file, "--", process.execPath, helper]);
  for (const [file, expected] of [
    ["PIN_FILE=projects/app/env", /only entries under verify\//],
    ["PIN_FILE=verify/../app/pin", /only entries under verify\//],
    ["PIN_FILE=verify/-app", /only entries under verify\//],
    ["PIN_FILE=verify", /only entries under verify\//],
    ["NODE_OPTIONS=verify/app/pin", /ending in _FILE/],
    ["PIN_FILE", /usage:/],
  ]) {
    const result = withFile(file);
    assert.equal(result.status, 2, file);
    assert.match(result.stderr, expected, file);
  }
  assert.equal(run(["run", "--file", `PIN_FILE=${ENTRY}`]).status, 2);
  assert.equal(run(["read", "--file", `PIN_FILE=${ENTRY}`, "--", "true"]).status, 2);
  assert.deepEqual(passCalls(), []);
});

test("a personal store that is the shared store, sits inside it, has a remote or links into it is refused", () => {
  const same = workspace({ store: false });
  symlinkSync(same.team, same.personal);
  assert.match(same.run().stderr, /is, holds or sits inside the shared pass store/);

  const inside = workspace({ store: false });
  mkdirSync(join(inside.team, "mine/verify/app"), { recursive: true });
  writeFileSync(join(inside.team, "mine/.gpg-id"), "me\n");
  writeFileSync(join(inside.team, `mine/${ENTRY}.gpg`), "");
  symlinkSync(join(inside.team, "mine"), inside.personal);
  assert.match(inside.run().stderr, /is, holds or sits inside the shared pass store/);

  const defaultStore = workspace({ store: false });
  mkdirSync(join(defaultStore.home, ".password-store/verify/app"), { recursive: true });
  writeFileSync(join(defaultStore.home, ".password-store/.gpg-id"), "team\n");
  symlinkSync(join(defaultStore.home, ".password-store"), defaultStore.personal);
  assert.match(defaultStore.run().stderr, /is, holds or sits inside the shared pass store/);

  const published = workspace();
  execFileSync("git", ["init", "-q", published.personal]);
  execFileSync("git", ["-C", published.personal, "remote", "add", "origin", "https://example.invalid/store.git"]);
  assert.match(published.run().stderr, /git repository with a remote/);

  const linked = workspace();
  mkdirSync(join(linked.personal, "verify/shared"));
  symlinkSync(join(linked.team, `${ENTRY}.gpg`), join(linked.personal, "verify/shared/pin.gpg"));
  const result = linked.run(["run", "--file", "PIN_FILE=verify/shared/pin", "--", process.execPath, linked.helper]);
  assert.match(result.stderr, /resolves outside the personal store/);

  for (const each of [same, inside, defaultStore, published, linked]) assert.deepEqual(each.passCalls(), []);
  assert.equal(result.status, 2);
});

test("a missing store, a missing entry, a locked store and an empty entry all exit 3 without running the child", () => {
  const none = workspace({ store: false });
  const absent = none.run();
  assert.equal(absent.status, 3);
  assert.match(absent.stderr, /is not a pass store/);

  const { helper, run } = workspace();
  const missing = run(["run", "--file", "PIN_FILE=verify/app/other", "--", process.execPath, helper]);
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /has no entry verify\/app\/other/);

  const locked = run(undefined, { FAKE_EXIT: "2" });
  assert.equal(locked.status, 3);
  assert.match(locked.stderr, /could not read verify\/app\/pin \(exit 2\); the store may be locked/);
  assert.ok(!locked.stderr.includes(PIN) && !locked.stdout.includes(PIN));

  const empty = run(undefined, { FAKE_SECRET: "" });
  assert.equal(empty.status, 3);
  assert.match(empty.stderr, /is empty/);
  for (const result of [absent, missing, locked, empty]) assert.equal(result.stdout, "");
});

test("an unreadable infra.json refuses, because the shared store is then unknown", () => {
  const { root, run, passCalls } = workspace();
  writeFileSync(join(root, "profile/infra.json"), "{");
  const result = run();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /infra\.json could not be read/);
  assert.deepEqual(passCalls(), []);
});
