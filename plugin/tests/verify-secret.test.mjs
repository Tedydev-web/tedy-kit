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
const KEY = "AB".repeat(20);
const SUBKEY = "CD".repeat(20);
const TEAM_KEY = "EF".repeat(20);
const KEY_NAME = "personal-verify";
const KNOWN_KEYS = JSON.stringify({ me: { fingerprint: KEY, uid: KEY_NAME }, team: { fingerprint: TEAM_KEY, uid: "team devops" } });
const secretKey = (fingerprint, subkey, { uid = KEY_NAME, validity = "u", caps = "scESC" } = {}) => `sec:${validity}:4096:1:${fingerprint.slice(-16)}:1700000000:::u:::${caps}:::+:::23::0:\nfpr:::::::::${fingerprint}:\nuid:u::::1700000000::${"0".repeat(40)}::${uid}::::::::::0:\nssb:u:4096:1:${subkey.slice(-16)}:1700000000::::::e:::+:::23:\nfpr:::::::::${subkey}:\n`;
const ONE_KEY = secretKey(KEY, SUBKEY);

function workspace({ store = true } = {}) {
  const root = tempDir("tedy-verify-secret-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const program of ["pass", "gpg"]) {
    writeFileSync(join(bin, program), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
    chmodSync(join(bin, program), 0o755);
  }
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
  const base = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: state, FAKE_LOG: log, FAKE_SECRET: PIN, FAKE_GPG: ONE_KEY, FAKE_GPG_KEYS: KNOWN_KEYS, PASSWORD_STORE_DIR: team };
  const run = (args = ["run", "--file", `PIN_FILE=${ENTRY}`, "--", process.execPath, helper], extra = {}) => {
    const result = spawnSync(process.execPath, [SCRIPT, ...args], { env: { ...base, ...extra }, encoding: "utf8", timeout: 30_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const passCalls = () => calls().filter((call) => call.bin === "pass");
  return { root, home, personal, team, state, helper, run, calls, passCalls };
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
  assert.equal(result.status, 1);
  assert.ok(!result.stdout.includes(PIN) && !result.stderr.includes(PIN), "the value is printed");
  assert.match(result.stdout, /^value=\*\*\* path=(\S+) mode=600 store=unset\n$/);
  assert.equal(result.stderr, "again ***\nverify-secret: the helper exited 7\n");
  const path = result.stdout.match(/path=(\S+)/)[1];
  assert.ok(path.startsWith(`${secrets}/verify-`) && path.endsWith("/PIN_FILE"), path);
  assert.deepEqual(readdirSync(secrets), ["run-other"]);
  assert.deepEqual(passCalls().map((call) => [call.args, call.env.PASSWORD_STORE_DIR]), [[["show", ENTRY], realpathSync(personal)]]);
});

test("a helper that fails gives exit 1 and names its own code, so its exit 2 or 3 never reads as a refused or locked store", () => {
  const { helper, run } = workspace();
  for (const code of [2, 3]) {
    writeFileSync(helper, `process.exit(${code});\n`);
    const result = run();
    assert.equal(result.status, 1, `helper exit ${code}`);
    assert.equal(result.stderr, `verify-secret: the helper exited ${code}\n`);
  }
  writeFileSync(helper, 'process.stdout.write("done\\n");\n');
  assert.deepEqual(run(), { status: 0, stdout: "done\n", stderr: "" });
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
  assert.match(absent.stderr, /is not a pass store\. Create it with `node <plugin>\/scripts\/verify-secret\.mjs init`/);

  const { helper, run } = workspace();
  const missing = run(["run", "--file", "PIN_FILE=verify/app/other", "--", process.execPath, helper]);
  assert.equal(missing.status, 3);
  assert.match(missing.stderr, /has no entry verify\/app\/other/);

  const locked = run(undefined, { FAKE_EXIT_PASS: "2" });
  assert.equal(locked.status, 3);
  assert.match(locked.stderr, /could not read verify\/app\/pin \(pass exit 2\).*read-failed/);
  assert.doesNotMatch(locked.stderr, /locked/);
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

const VALUE = ["73", "09", "21"].join("");
const NEW_ENTRY = "verify/app/token";
const storePath = (home) => join(realpathSync(home), ".password-store-personal");
const valueFile = (root, text = `${VALUE}\n`) => {
  const file = join(root, "value");
  writeFileSync(file, text, { mode: 0o600 });
  return file;
};
const quiet = (result) => [KEY, SUBKEY, PIN, VALUE].every((secret) => !result.stdout.includes(secret) && !result.stderr.includes(secret));

test("init makes the store only where nothing exists, for the one secret key, and prints neither the key nor what pass says", () => {
  const { home, personal, run, calls, passCalls } = workspace({ store: false });
  const made = run(["init"]);
  assert.equal(made.status, 0, made.stderr);
  assert.equal(made.stdout, `created ${storePath(home)}\n`);
  assert.equal(made.stderr, "");
  assert.ok(quiet(made), "init printed a key or pass's output");
  assert.deepEqual(calls().map((call) => [call.bin, call.args, call.env.PASSWORD_STORE_DIR]), [
    ["gpg", ["--batch", "--with-colons", "--list-secret-keys"], undefined],
    ["pass", ["init", KEY], storePath(home)],
  ]);
  assert.ok(existsSync(join(personal, ".gpg-id")));

  const again = run(["init"]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already exists; init never touches an existing path/);
  assert.equal(run(["init", "elsewhere"]).status, 2);
  assert.equal(passCalls().length, 1);
});

test("init refuses several keys, no key, a path that exists, a shared or published place and an unreadable infra.json before pass runs", () => {
  const refused = (expected, { extra = {}, prepare = () => {}, status = 2 } = {}) => {
    const each = workspace({ store: false });
    prepare(each);
    const result = each.run(["init"], extra);
    assert.equal(result.status, status, `${expected}: ${result.stderr}`);
    assert.match(result.stderr, expected);
    assert.ok(quiet(result), `${expected} printed a key`);
    assert.deepEqual(each.passCalls().filter((call) => call.bin === "pass"), [], `${expected}`);
    assert.ok(!existsSync(join(each.personal, ".gpg-id")), `${expected}`);
  };
  const other = "0A".repeat(20);
  refused(/gpg lists 2 secret keys named personal-verify, and init needs exactly one$/m, { extra: { FAKE_GPG: ONE_KEY + secretKey("9A".repeat(20), other) } });
  refused(/gpg lists 0 secret keys named personal-verify, and init needs exactly one\. Make one in your own terminal with `gpg --quick-generate-key personal-verify default default never`/, { extra: { FAKE_GPG: "" } });
  for (const uid of ["team devops", "personal-verify-old", "my personal-verify", `personal-verify <${["me", "example.invalid"].join("@")}>`]) refused(/gpg lists 0 secret keys named personal-verify/, { extra: { FAKE_GPG: secretKey(TEAM_KEY, other, { uid }) } });
  for (const broken of [{ validity: "e" }, { validity: "r" }, { caps: "scSC" }, { caps: "scESCD" }]) refused(/the key named personal-verify is expired, revoked, disabled or cannot encrypt/, { extra: { FAKE_GPG: secretKey(KEY, SUBKEY, broken) } });
  refused(/gpg could not list the secret keys \(exit 2\)/, { extra: { FAKE_EXIT_GPG: "2" }, status: 1 });
  refused(/already exists; init never touches an existing path/, { prepare: ({ root, personal }) => symlinkSync(join(root, "nowhere"), personal) });
  refused(/would be, hold or sit inside the shared pass store/, {
    prepare: ({ root, home }) => {
      const inventory = infraInventory();
      inventory.infra.pass.root = home;
      writeInfraProfile(join(root, "profile"), inventory);
    },
  });
  refused(/git repository with a remote/, {
    prepare: ({ home }) => {
      execFileSync("git", ["init", "-q", home]);
      execFileSync("git", ["-C", home, "remote", "add", "origin", "https://example.invalid/home.git"]);
    },
  });
  refused(/infra\.json could not be read/, { prepare: ({ root }) => writeFileSync(join(root, "profile/infra.json"), "{") });

  const failing = workspace({ store: false });
  const failed = failing.run(["init"], { FAKE_EXIT_PASS: "1" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /pass could not create the store \(exit 1\)/);
  assert.ok(quiet(failed));
});

test("preflight names only missing entries and confirms a first save without decrypting anything", () => {
  const { run, root, passCalls } = workspace();
  const check = () => run(["has", ENTRY, NEW_ENTRY, NEW_ENTRY, "--json"]);
  const first = check();
  assert.equal(first.status, 3);
  assert.deepEqual(JSON.parse(first.stdout), { status: "missing", ok: false, present: [ENTRY], missing: [NEW_ENTRY] });
  assert.equal(run(["set", NEW_ENTRY, "--from", valueFile(root)]).status, 0);
  const again = check();
  assert.equal(again.status, 0);
  assert.deepEqual(JSON.parse(again.stdout), { status: "ready", ok: true, present: [ENTRY, NEW_ENTRY], missing: [] });
  assert.deepEqual(passCalls().map(call => call.args[0]), ["insert"]);
});

test("probe checks the cache for present entries before offering a missing name, with no helper or plaintext output", () => {
  const { run, passCalls, state } = workspace();
  const probe = (...names) => run(["probe", ...names, "--json"]);
  const ready = probe(ENTRY, ENTRY);
  assert.equal(ready.status, 0);
  assert.deepEqual(JSON.parse(ready.stdout), { status: "readable", ok: true, present: [ENTRY], missing: [] });
  assert.equal(ready.stderr, "");
  assert.equal(existsSync(join(state, "infra-secrets")), false);
  const partial = probe(ENTRY, NEW_ENTRY);
  assert.equal(partial.status, 3);
  assert.deepEqual(JSON.parse(partial.stdout), { status: "missing", ok: false, present: [ENTRY], missing: [NEW_ENTRY] });
  assert.deepEqual(passCalls().map(call => call.args), [["show", ENTRY], ["show", ENTRY]]);
  for (const [extra, status] of [
    [{ FAKE_SECRET: "" }, "empty"],
    [{ FAKE_EXIT_PASS: "2" }, "read-failed"],
    [{ FAKE_EXIT_PASS: "127" }, "tool-unavailable"],
    [{ FAKE_EXIT_PASS: "124" }, "timeout"],
  ]) {
    const r = run(["probe", NEW_ENTRY, ENTRY, "--json"], extra);
    assert.equal(r.status, 3);
    assert.deepEqual(JSON.parse(r.stdout), { status, ok: false, present: [ENTRY], missing: [], entry: ENTRY });
    assert.equal(r.stderr, "");
  }
  assert.equal(probe("../other").status, 2);
  assert.equal(probe(ENTRY, "--from", "some-file").status, 2);
});

test("unlock works only on one confirmed locked entry, then requires a fresh noninteractive read", () => {
  const { run, root, helper } = workspace();
  const phrase = join(root, "phrase");
  writeFileSync(phrase, "demo-unlock\n", { mode: 0o600 });
  const args = ["unlock", ENTRY, "--from", phrase, "--json"];
  const fake = join(root, "bin/pass");
  writeFileSync(fake, [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const opts = process.env.PASSWORD_STORE_GPG_OPTS || '';",
    "const cache = process.env.HOME + '/cached';",
    "if (opts.includes('--pinentry-mode error') && !fs.existsSync(cache)) {",
    "  console.error('[GNUPG:] ERROR pkdecrypt_failed 67108949'); process.exit(2);",
    "}",
    "if (opts.includes('loopback') && opts.includes('--passphrase-fd 0')) {",
    "  if (fs.readFileSync(0, 'utf8') !== 'demo-unlock\\n') process.exit(2);",
    "  if (!process.env.SKIP_CACHE) fs.writeFileSync(cache, 'ok');",
    "}",
    "console.log('synthetic-value');",
  ].join("\n"));
  const locked = run(["probe", ENTRY, NEW_ENTRY, "--json"]);
  assert.equal(locked.status, 3);
  assert.deepEqual(JSON.parse(locked.stdout), { status: "locked", ok: false, present: [ENTRY], missing: [], entry: ENTRY });
  assert.equal(run(["unlock", ENTRY, NEW_ENTRY, "--json"]).status, 2);
  assert.equal(run(["unlock", NEW_ENTRY, "--json"]).status, 3);
  chmodSync(phrase, 0o644);
  assert.equal(run(args).status, 2);
  chmodSync(phrase, 0o600);
  assert.equal(run(args, { SKIP_CACHE: "1" }).status, 3);
  const unlocked = run(args);
  assert.equal(unlocked.status, 0, unlocked.stderr);
  assert.equal(JSON.parse(unlocked.stdout).status, "readable");
  assert.doesNotMatch(unlocked.stdout + unlocked.stderr, /demo-unlock|synthetic-value/);
  writeFileSync(helper, "process.exit(0);");
  assert.equal(run().status, 0);
});

test("an unavailable store never produces a list of values to request", () => {
  const none = workspace({ store: false });
  const absent = none.run(["has", ENTRY, "--json"]);
  assert.equal(absent.status, 3);
  assert.deepEqual(JSON.parse(absent.stdout), { status: "store-unavailable", ok: false, present: [], missing: [] });
  const invalid = workspace();
  const denied = invalid.run(["has", ENTRY, "--json"], { FAKE_GPG_KEYS: "{}" });
  assert.equal(denied.status, 2);
  assert.equal(denied.stdout, "");
  assert.deepEqual([...none.passCalls(), ...invalid.passCalls()], []);
});

test("set refuses OTP entries and a successful insert that left no encrypted file", () => {
  const { run, root, passCalls } = workspace();
  const source = valueFile(root);
  const otp = run(["set", "verify/app/email-otp", "--from", source]);
  assert.equal(otp.status, 2);
  assert.deepEqual(passCalls(), []);
  const absent = run(["set", NEW_ENTRY, "--from", source], { FAKE_SKIP_INSERT: "1" });
  assert.equal(absent.status, 1);
  assert.equal(absent.stdout, "");
  assert.match(absent.stderr, /could not confirm/);
  assert.ok(!absent.stderr.includes(VALUE));
});

test("set writes one line from a file to a new entry under verify/, on pass's stdin and never as an argument", () => {
  const { root, personal, run, passCalls } = workspace();
  const result = run(["set", NEW_ENTRY, "--from", valueFile(root)]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `wrote ${NEW_ENTRY}\n`);
  assert.equal(result.stderr, "");
  const calls = passCalls();
  assert.deepEqual(calls.map((call) => [call.bin, call.args, call.env.PASSWORD_STORE_DIR, call.stdin]), [["pass", ["insert", "-m", NEW_ENTRY], realpathSync(personal), `${VALUE}\n`]]);
  assert.ok(!calls[0].args.join(" ").includes(VALUE));
});

test("set refuses an entry outside verify/, an entry that exists, a path that leaves the store, a value that is not one line and a store run would refuse", () => {
  const refused = (expected, { args, text, prepare = () => {}, store = true, status = 2, extra = {} } = {}) => {
    const each = workspace({ store });
    prepare(each);
    const result = each.run(args ?? ["set", NEW_ENTRY, "--from", text === null ? join(each.root, "absent") : valueFile(each.root, text)], extra);
    assert.equal(result.status, status, `${expected}: ${result.stderr}`);
    assert.match(result.stderr, expected);
    assert.equal(result.stdout, "");
    assert.ok(quiet(result), `${expected} printed the value`);
    if (!extra.FAKE_EXIT_PASS) assert.deepEqual(each.passCalls(), [], `${expected}`);
  };
  const from = join(tempDir("tedy-verify-value-"), "value");
  writeFileSync(from, `${VALUE}\n`, { mode: 0o600 });
  refused(/only entries under verify\//, { args: ["set", "projects/app/env", "--from", from] });
  refused(/only entries under verify\//, { args: ["set", "verify/../app/pin", "--from", from] });
  refused(/usage:/, { args: ["set", NEW_ENTRY] });
  refused(/usage:/, { args: ["set", NEW_ENTRY, "--file", from] });
  refused(/usage:/, { args: ["set", NEW_ENTRY, "--from", from, "more"] });
  refused(/already has an entry verify\/app\/pin; set never overwrites/, { args: ["set", ENTRY, "--from", from] });
  refused(/resolves outside the personal store/, {
    args: ["set", "verify/out/new", "--from", from],
    prepare: ({ team, personal }) => symlinkSync(join(team, "verify/app"), join(personal, "verify/out")),
  });
  refused(/the value file could not be read/, { text: null });
  refused(/the value file is empty/, { text: "\n" });
  refused(/the value file holds more than one line/, { text: `${VALUE}\n${VALUE}\n` });
  refused(/is not a pass store/, { store: false, status: 3 });
  refused(/is, holds or sits inside the shared pass store/, { store: false, prepare: ({ team, personal }) => symlinkSync(team, personal) });
  refused(/could not write verify\/app\/token \(exit 1\)/, { status: 1, extra: { FAKE_EXIT_PASS: "1" } });
});

test("init takes the key named personal-verify among several secret keys and never the other one", () => {
  const { home, run, calls, passCalls } = workspace({ store: false });
  const made = run(["init"], { FAKE_GPG: secretKey(TEAM_KEY, "0A".repeat(20), { uid: "team devops" }) + ONE_KEY });
  assert.equal(made.status, 0, made.stderr);
  assert.ok(![KEY, TEAM_KEY].some((key) => made.stdout.includes(key) || made.stderr.includes(key)));
  assert.deepEqual(passCalls().map((call) => [call.args, call.env.PASSWORD_STORE_DIR]), [[["init", KEY], storePath(home)]]);
  assert.deepEqual(calls().filter((call) => call.bin === "gpg").map((call) => call.args), [["--batch", "--with-colons", "--list-secret-keys"]]);
});

test("a personal store on a key with another name, or on a key gpg does not know, is refused by run and set before pass runs", () => {
  for (const [prepare, expected] of [
    [({ personal }) => writeFileSync(join(personal, ".gpg-id"), "team\n"), /is encrypted to a key that is not named personal-verify, so it may be a key other people hold\. Remove that folder, then run init/],
    [({ personal }) => writeFileSync(join(personal, ".gpg-id"), "me\nteam\n"), /is encrypted to a key that is not named personal-verify/],
    [({ personal }) => writeFileSync(join(personal, "verify/app/.gpg-id"), "team\n"), /is encrypted to a key that is not named personal-verify/],
    [({ personal }) => writeFileSync(join(personal, ".gpg-id"), "stranger\n"), /names a key gpg does not know/],
  ]) {
    const each = workspace();
    prepare(each);
    for (const result of [each.run(), each.run(["set", NEW_ENTRY, "--from", valueFile(each.root)])]) {
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, expected);
      assert.equal(result.stdout, "");
      assert.ok(quiet(result) && !result.stderr.includes(TEAM_KEY));
    }
    assert.deepEqual(each.passCalls(), []);
    assert.deepEqual(each.calls().map((call) => call.args.slice(0, 4)), Array(2).fill(["--batch", "--with-colons", "--list-keys", "--"]));
  }
});
