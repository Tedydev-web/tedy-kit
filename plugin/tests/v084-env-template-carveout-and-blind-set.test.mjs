import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isReadOnlyTedyArgs } from "../lib/cli-registry.mjs";
import { parseDotenv, runEnvSafeCli } from "../lib/env-safe.mjs";
import { loadInventory } from "../lib/infra-classify.mjs";
import { envNames } from "../lib/pr-env-names.mjs";
import { evaluate as evalInfraGate } from "../gates/infra-gate.mjs";
import { commitFile, git } from "./git-sibling-for-tests.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../..");
const PROFILE_SCRIPT = join(HERE, "../scripts/profile.mjs");
const TEDY_SCRIPT = join(HERE, "../scripts/tedy.mjs");

async function runCli(argv, opts = {}) {
  let stdout = "";
  let stderr = "";
  const code = await runEnvSafeCli(argv, {
    ...opts,
    write: (t) => { stdout += t; },
    warn: (t) => { stderr += t; },
  });
  return { code, stdout, stderr };
}

test("env-safe set adds and updates non-secret keys blindly, preserves comments/secrets/mode, quotes spaces, and supports --unset and --create", async () => {
  const dir = tempDir("tedy-env-set-");
  const state = tempDir("tedy-env-set-state-");
  const fakeHome = tempDir("tedy-env-set-home-");
  const envFile = join(dir, ".env");
  const secretVal = "SuperSecretDbPass_99887766";
  const dbUri = ["postgres://", "admin", ":", secretVal, "@localhost:5432/app"].join("");
  const initial = [
    "# App config",
    `DATABASE_URL=${dbUri}`,
    'MULTILINE_CERT="line-one-canary-abc123\nline-two-canary-def456"',
    "PORT=3000",
    "VITE_APP_SHARED_TRON_DEPOSIT_ENABLE=0",
    "TEMP_FLAG=true",
    "",
  ].join("\n");
  writeFileSync(envFile, initial, { mode: 0o600 });
  chmodSync(envFile, 0o600);

  const env = { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profileWith({ language: { chat: "vi" } }) };
  const res = await runCli(
    ["set", envFile, "PORT=3001", "VITE_APP_SHARED_TRON_ENABLE=1", "GREETING=hello # world", "--unset", "TEMP_FLAG"],
    { cwd: dir, env },
  );
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /0 existing values printed/);
  assert.match(res.stdout, /VITE_APP_SHARED_TRON_ENABLE/);
  assert.match(res.stdout, /PORT/);
  assert.match(res.stdout, /TEMP_FLAG/);
  assert.ok(!res.stdout.includes(secretVal));
  assert.ok(!res.stdout.includes("line-one-canary-abc123"));
  assert.ok(!res.stderr.includes(secretVal));

  const updatedText = readFileSync(envFile, "utf8");
  assert.ok(updatedText.includes("# App config\n"));
  assert.ok(updatedText.includes(`DATABASE_URL=${dbUri}\n`));
  assert.ok(updatedText.includes('MULTILINE_CERT="line-one-canary-abc123\nline-two-canary-def456"\n'));
  assert.equal(statSync(envFile).mode & 0o777, 0o600);

  const parsed = parseDotenv(updatedText);
  assert.equal(parsed.get("PORT"), "3001");
  assert.equal(parsed.get("VITE_APP_SHARED_TRON_ENABLE"), "1");
  assert.equal(parsed.get("GREETING"), "hello # world");
  assert.equal(parsed.has("TEMP_FLAG"), false);

  const auditLines = readFileSync(join(state, "env-safe-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const setEntry = auditLines.find((e) => e.action === "set");
  assert.ok(setEntry);
  assert.deepEqual(setEntry.added.sort(), ["GREETING", "VITE_APP_SHARED_TRON_ENABLE"]);
  assert.deepEqual(setEntry.updated, ["PORT"]);
  assert.deepEqual(setEntry.unset, ["TEMP_FLAG"]);
  assert.ok(!JSON.stringify(setEntry).includes(secretVal));

  const newFile = join(dir, ".env.local");
  const miss = await runCli(["set", newFile, "FOO=1"], { cwd: dir, env });
  assert.equal(miss.code, 3);
  assert.equal(existsSync(newFile), false);

  const created = await runCli(["set", newFile, "--create", "FOO=1"], { cwd: dir, env });
  assert.equal(created.code, 0, created.stderr);
  assert.equal(statSync(newFile).mode & 0o777, 0o600);
  assert.equal(parseDotenv(readFileSync(newFile, "utf8")).get("FOO"), "1");
});

test("env-safe set refuses overwriting secrets without --overwrite, remote flags, prod/mainnet paths, symlinks, hardlinks, and protected dirs", async () => {
  const dir = tempDir("tedy-env-set-sec-");
  const state = tempDir("tedy-env-set-sec-state-");
  const fakeHome = tempDir("tedy-env-set-sec-home-");
  const prof = profileWith({ language: { chat: "vi" } });
  const env = { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };

  const envFile = join(dir, ".env");
  const secretVal = "TopCanaryTokenValue_445566";
  const jwtLine = [["JWT_", "SECRET"].join(""), secretVal].join("=");
  writeFileSync(envFile, `${jwtLine}\nPORT=3000\n`, { mode: 0o600 });

  const blockedOverwrite = await runCli(["set", envFile, "JWT_SECRET=replaced"], { cwd: dir, env });
  assert.equal(blockedOverwrite.code, 2);
  assert.match(blockedOverwrite.stderr, /--overwrite/);
  assert.ok(!blockedOverwrite.stderr.includes(secretVal));
  assert.equal(parseDotenv(readFileSync(envFile, "utf8")).get("JWT_SECRET"), secretVal);

  const blockedUnsetSecret = await runCli(["set", envFile, "--unset", "JWT_SECRET"], { cwd: dir, env });
  assert.equal(blockedUnsetSecret.code, 2);
  assert.match(blockedUnsetSecret.stderr, /--overwrite/);

  const allowedOverwrite = await runCli(["set", envFile, "--overwrite", "JWT_SECRET=new_local_val"], { cwd: dir, env });
  assert.equal(allowedOverwrite.code, 0, allowedOverwrite.stderr);
  assert.ok(!allowedOverwrite.stdout.includes(secretVal));
  assert.equal(parseDotenv(readFileSync(envFile, "utf8")).get("JWT_SECRET"), "new_local_val");

  const remoteRefused = await runCli(["set", "--env", "demo/dev", "--remote-file", "/srv/app/.env", "FOO=1"], { cwd: dir, env });
  assert.equal(remoteRefused.code, 2);

  for (const badName of [".env.prod", ".env.production", ".env.mainnet"]) {
    const p = join(dir, badName);
    writeFileSync(p, "PORT=3000\n");
    const r = await runCli(["set", p, "PORT=3001"], { cwd: dir, env });
    assert.equal(r.code, 2, `should refuse ${badName}`);
  }
  mkdirSync(join(dir, "mainnet"), { recursive: true });
  const mainnetNested = join(dir, "mainnet", ".env");
  writeFileSync(mainnetNested, "PORT=3000\n");
  assert.equal((await runCli(["set", mainnetNested, "PORT=3001"], { cwd: dir, env })).code, 2);

  const sym = join(dir, ".env.link");
  symlinkSync(envFile, sym);
  assert.equal((await runCli(["set", sym, "PORT=3002"], { cwd: dir, env })).code, 2);

  const grantsDir = join(state, "grants");
  mkdirSync(grantsDir, { recursive: true });
  const secretGrant = join(grantsDir, "token.json");
  writeFileSync(secretGrant, "PORT=3000\n");
  const hardLinked = join(dir, ".env.hard");
  linkSync(secretGrant, hardLinked);
  assert.equal((await runCli(["set", hardLinked, "PORT=3002"], { cwd: dir, env })).code, 2);

  const prodSibling = join(dir, ".env.prod");
  const generalHard = join(dir, ".env.hard-prod");
  linkSync(prodSibling, generalHard);
  assert.equal((await runCli(["set", generalHard, "PORT=3002"], { cwd: dir, env })).code, 2);

  const regularFile = join(dir, "package.json");
  writeFileSync(regularFile, "{}\n");
  const enotdirRes = await runCli(["set", join(regularFile, ".env"), "PORT=3002"], { cwd: dir, env });
  assert.equal(enotdirRes.code, 3);
  assert.match(enotdirRes.stderr, /ENOTDIR|could not inspect/);

  const uriFile = join(dir, ".env.uri");
  const uriCanary = "UriCanaryPass_554433";
  const uriVal = ["postgres://", "svc", ":", uriCanary, "@localhost:5432/dev"].join("");
  writeFileSync(uriFile, `DATABASE_URL=${uriVal}\n`, { mode: 0o600 });
  const blockedUri = await runCli(["set", uriFile, "DATABASE_URL=postgres://localhost:5432/dev"], { cwd: dir, env });
  assert.equal(blockedUri.code, 2);
  assert.match(blockedUri.stderr, /--overwrite/);
  assert.ok(!blockedUri.stderr.includes(uriCanary));
  const allowedUri = await runCli(["set", uriFile, "--overwrite", "DATABASE_URL=postgres://localhost:5432/dev"], { cwd: dir, env });
  assert.equal(allowedUri.code, 0, allowedUri.stderr);
  assert.ok(!allowedUri.stdout.includes(uriCanary));
  assert.equal(parseDotenv(readFileSync(uriFile, "utf8")).get("DATABASE_URL"), "postgres://localhost:5432/dev");

  const mainnetFile = join(dir, ".env.mainnet");
  assert.equal((await runCli(["clip", mainnetFile, "--key", "PORT"], { cwd: dir, env })).code, 2);
  assert.equal((await runCli(["run", mainnetFile, "--all", "--", process.execPath, "-v"], { cwd: dir, env })).code, 2);

  mkdirSync(join(fakeHome, ".ssh"), { recursive: true });
  assert.equal((await runCli(["set", join(fakeHome, ".ssh", ".env"), "--create", "FOO=1"], { cwd: dir, env })).code, 2);

  assert.equal((await runCli(["set", envFile, "FOO=1", "--unset", "FOO"], { cwd: dir, env })).code, 2);
  assert.equal((await runCli(["set", envFile, "1BAD=1"], { cwd: dir, env })).code, 2);
  assert.equal((await runCli(["set", join(dir, "config.txt"), "--create", "FOO=1"], { cwd: dir, env })).code, 2);

  assert.equal(isReadOnlyTedyArgs(["env", "set", ".env", "FOO=1"]), false);
});

test("env-safe run --set overrides .env keys and adds test flags while still scrubbing .env secrets", async () => {
  const dir = tempDir("tedy-env-run-set-");
  const state = tempDir("tedy-env-run-set-state-");
  const fakeHome = tempDir("tedy-env-run-set-home-");
  const envFile = join(dir, ".env");
  const canaryVal = "RunCanaryToken_776655";
  const apiLine = [["API_", "SECRET"].join(""), canaryVal].join("=");
  writeFileSync(envFile, `${apiLine}\nVITE_APP_SHARED_TRON_ENABLE=0\nPORT=3000\n`);
  const probeScript = join(dir, "probe.mjs");
  writeFileSync(
    probeScript,
    "console.log(JSON.stringify({ tron: process.env.VITE_APP_SHARED_TRON_ENABLE, extra: process.env.EXTRA_FLAG, port: process.env.PORT, leaked: process.env.API_SECRET }));\n",
  );
  const env = { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profileWith({ language: { chat: "vi" } }) };
  const res = await runCli(
    ["run", envFile, "--all", "--set", "VITE_APP_SHARED_TRON_ENABLE=1", "--set=EXTRA_FLAG=yes", "--", process.execPath, probeScript],
    { cwd: dir, env },
  );
  assert.equal(res.code, 0, res.stderr);
  assert.ok(!res.stdout.includes(canaryVal));
  const parsed = JSON.parse(res.stdout.trim());
  assert.equal(parsed.tron, "1");
  assert.equal(parsed.extra, "yes");
  assert.equal(parsed.port, "3000");
  assert.equal(parsed.leaked, "***");

  const badSet = await runCli(["run", envFile, "--all", "--set", "BADKEY", "--", process.execPath, probeScript], { cwd: dir, env });
  assert.equal(badSet.code, 2);
});

test("infra-gate blocks remote, env-override, and ctx_execute invocations of tedy env set while allowing local plain Bash", () => {
  const dir = tempDir("tedy-ig-env-set-");
  const prof = profileWith({ language: { chat: "vi" } });
  const inv = loadInventory(prof);
  const remote = evalInfraGate(`node ${TEDY_SCRIPT} env set --env app/dev --remote-file /srv/app/.env FOO=1`, dir, inv);
  assert.equal(remote?.allow, false);
  const hostOnly = evalInfraGate(`node ${TEDY_SCRIPT} env set --host dev-box .env FOO=1`, dir, inv);
  assert.equal(hostOnly?.allow, false);
  const mainnetRemote = evalInfraGate(`node ${TEDY_SCRIPT} env inspect --env app/dev --remote-file /srv/app/.env.mainnet`, dir, inv);
  assert.equal(mainnetRemote?.allow, false);
  const override = evalInfraGate(`TEDY_STATE_DIR=/tmp/x node ${TEDY_SCRIPT} env set .env FOO=1`, dir, inv);
  assert.equal(override?.allow, false);
  const ctx = evalInfraGate(`node ${TEDY_SCRIPT} env set .env FOO=1`, dir, inv, { fromContext: true });
  assert.equal(ctx?.allow, false);
  const local = evalInfraGate(`node ${TEDY_SCRIPT} env set .env VITE_APP_SHARED_TRON_ENABLE=1`, dir, inv);
  assert.equal(local, null);
});

test("pr-env-names recognizes .env.schema templates alongside .env.example", () => {
  const dir = tempDir("tedy-env-schema-");
  git(dir, "init", "-q", "-b", "main");
  commitFile(dir, "apps/api/.env.schema", "API_URL=\n");
  commitFile(dir, "apps/api/src/index.ts", "export const u = process.env.API_URL;\n");
  git(dir, "checkout", "-q", "-b", "pr");
  commitFile(dir, "apps/api/src/index.ts", "export const u = process.env.API_URL;\nexport const f = process.env.NEW_FLAG;\n");
  const res = envNames(dir, "main", "pr");
  assert.equal(res.scopes.length, 1);
  assert.equal(res.scopes[0].folder, "apps/api");
  assert.deepEqual(res.scopes[0].missing, [{ name: "NEW_FLAG", file: "apps/api/src/index.ts" }]);
});

test("profile doctor warns when Claude settings deny .env.* without trailing ! template carve-outs and clears when present", () => {
  const prof = profileWith({ language: { chat: "vi" } });
  const state = tempDir("tedy-doc-state-");
  const dir = tempDir("tedy-doc-settings-");
  const badSettings = join(dir, "bad-settings.json");
  writeFileSync(
    badSettings,
    JSON.stringify({
      permissions: {
        deny: [
          "Read(**/.env)",
          "Read(**/.env.*)",
          "Edit(**/.env)",
          "Edit(**/.env.*)",
          `Read(/${join(state, "grants")}/**)`,
          `Edit(/${join(state, "grants")}/**)`,
        ],
      },
    }),
  );
  const badRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: prof, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: badSettings, TEDY_CLAUDE_VERSION: "2.1.353" },
  });
  assert.match(badRun.stdout, /warn env-template-rules:/);
  assert.doesNotMatch(badRun.stdout, /\{example,sample/);

  const warnLine = badRun.stdout.split("\n").find((line) => line.includes("warn env-template-rules:")) ?? "";
  const suggestedRules = [...warnLine.matchAll(/(?:Read|Edit)\(!\*\*\/\.env\*\.[a-z]+\)/g)].map((m) => m[0]);
  assert.equal(suggestedRules.length, 10, `expected 10 concrete suggested rules, got: ${warnLine}`);

  const appliedSettings = join(dir, "applied-settings.json");
  writeFileSync(
    appliedSettings,
    JSON.stringify({
      permissions: {
        deny: [
          "Read(**/.env)",
          "Read(**/.env.*)",
          "Edit(**/.env)",
          "Edit(**/.env.*)",
          ...suggestedRules,
          `Read(/${join(state, "grants")}/**)`,
          `Edit(/${join(state, "grants")}/**)`,
        ],
      },
    }),
  );
  const appliedRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: prof, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: appliedSettings, TEDY_CLAUDE_VERSION: "2.1.353" },
  });
  assert.match(appliedRun.stdout, /^ok env-template-rules:/m);
  assert.doesNotMatch(appliedRun.stdout, /warn env-template-rules:/);

  const rootCarveUnderRecursive = join(dir, "root-carve-under-recursive.json");
  writeFileSync(
    rootCarveUnderRecursive,
    JSON.stringify({
      permissions: {
        deny: [
          "Read(**/.env.*)",
          "Read(!./.env*.example)",
          "Read(!./.env*.sample)",
          "Read(!./.env*.template)",
          "Read(!./.env*.schema)",
          "Read(!./.env*.dist)",
          "Edit(**/.env.*)",
          "Edit(!./.env*.example)",
          "Edit(!./.env*.sample)",
          "Edit(!./.env*.template)",
          "Edit(!./.env*.schema)",
          "Edit(!./.env*.dist)",
          `Read(/${join(state, "grants")}/**)`,
          `Edit(/${join(state, "grants")}/**)`,
        ],
      },
    }),
  );
  const rootCarveRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: prof, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: rootCarveUnderRecursive, TEDY_CLAUDE_VERSION: "2.1.353" },
  });
  assert.match(rootCarveRun.stdout, /warn env-template-rules:/);

  const wrongOrderSettings = join(dir, "wrong-order.json");
  writeFileSync(
    wrongOrderSettings,
    JSON.stringify({
      permissions: {
        deny: [
          "Read(!**/.env*.example)",
          "Read(**/.env.*)",
          "Edit(!**/.env*.example)",
          "Edit(**/.env.*)",
          `Read(/${join(state, "grants")}/**)`,
          `Edit(/${join(state, "grants")}/**)`,
        ],
      },
    }),
  );
  const wrongRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: prof, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: wrongOrderSettings, TEDY_CLAUDE_VERSION: "2.1.353" },
  });
  assert.match(wrongRun.stdout, /warn env-template-rules:/);

  const goodSettings = join(dir, "good-settings.json");
  writeFileSync(
    goodSettings,
    JSON.stringify({
      permissions: {
        deny: [
          "Read(**/.env)",
          "Read(**/.env.*)",
          "Read(!**/.env*.example)",
          "Read(!**/.env*.sample)",
          "Read(!**/.env*.template)",
          "Read(!**/.env*.schema)",
          "Read(!**/.env*.dist)",
          "Edit(**/.env)",
          "Edit(**/.env.*)",
          "Edit(!**/.env*.example)",
          "Edit(!**/.env*.sample)",
          "Edit(!**/.env*.template)",
          "Edit(!**/.env*.schema)",
          "Edit(!**/.env*.dist)",
          `Read(/${join(state, "grants")}/**)`,
          `Edit(/${join(state, "grants")}/**)`,
        ],
      },
    }),
  );
  const goodRun = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], {
    encoding: "utf8",
    env: { ...process.env, TEDY_PROFILE_DIR: prof, TEDY_STATE_DIR: state, TEDY_CLAUDE_SETTINGS: goodSettings, TEDY_CLAUDE_VERSION: "2.1.353" },
  });
  assert.match(goodRun.stdout, /^ok env-template-rules:/m);
  assert.doesNotMatch(goodRun.stdout, /warn env-template-rules:/);
});

test("dev scripted-checks, app-run, and operate docs wire pr-env-names, env set, and env run --set", () => {
  const scripted = readFileSync(join(REPO, "plugin/shared/scripted-checks.md"), "utf8");
  const appRun = readFileSync(join(REPO, "plugin/shared/app-run.md"), "utf8");
  const operate = readFileSync(join(REPO, "plugin/skills/devops/references/operate.md"), "utf8");
  assert.match(scripted, /pr-env-names\.mjs/);
  assert.match(appRun, /tedy\.mjs env .*set/);
  assert.match(appRun, /--set KEY=VALUE/);
  assert.match(operate, /tedy\.mjs env set/);
  assert.match(operate, /--set KEY=VALUE/);
  const helpRun = spawnSync(process.execPath, [TEDY_SCRIPT, "--help"], { encoding: "utf8" });
  assert.equal(helpRun.status, 0);
  assert.match(helpRun.stdout, /env <inspect\|clip\|run\|set>/);
});

test("env-safe set preserves BOM/CRLF/export prefix, deduplicates repeated keys, replaces and unsets multiline entries, and accepts --file/--set/comma --unset", async () => {
  const dir = tempDir("tedy-env-set-format-");
  const state = tempDir("tedy-env-set-format-state-");
  const fakeHome = tempDir("tedy-env-set-format-home-");
  const env = { ...process.env, HOME: fakeHome, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: profileWith({ language: { chat: "vi" } }) };
  const envFile = join(dir, ".env");
  const initial = [
    "\uFEFF# header",
    "DUP_KEY=1",
    "export DUP_KEY=2",
    'MULTI_UPDATE="line-a',
    'line-b"',
    "MULTI_UNSET='single-a",
    "single-b'",
    "DROP_A=true",
    "DROP_B=false",
    "",
  ].join("\r\n");
  writeFileSync(envFile, initial, { mode: 0o600 });

  const res = await runCli(
    [
      "set",
      "--file",
      envFile,
      "--set",
      "DUP_KEY=3",
      "--set",
      "MULTI_UPDATE=one-line",
      "--unset",
      "MULTI_UNSET,DROP_A,DROP_B",
      "--overwrite",
    ],
    { cwd: dir, env },
  );
  assert.equal(res.code, 0, res.stderr);
  const out = readFileSync(envFile, "utf8");
  assert.ok(out.startsWith("\uFEFF"), "should preserve UTF-8 BOM");
  assert.ok(out.includes("\r\n"), "should preserve CRLF line endings");
  assert.ok(!out.includes("DUP_KEY=1"), "should drop earlier duplicate");
  assert.ok(out.includes("export DUP_KEY=3\r\n"), "should preserve export prefix on final occurrence");
  assert.ok(!out.includes("line-a") && !out.includes("line-b"), "should remove replaced multiline body");
  assert.ok(!out.includes("single-a") && !out.includes("single-b"), "should remove unset multiline body");
  const parsed = parseDotenv(out);
  assert.equal(parsed.get("DUP_KEY"), "3");
  assert.equal(parsed.get("MULTI_UPDATE"), "one-line");
  assert.equal(parsed.has("MULTI_UNSET"), false);
  assert.equal(parsed.has("DROP_A"), false);
  assert.equal(parsed.has("DROP_B"), false);
});
