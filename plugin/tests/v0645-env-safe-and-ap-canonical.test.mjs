import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { actionFingerprint, canonicalizeShellForFingerprint, consumeActionGrant, describeOneWayDoor, recordActionGrants } from "../lib/action-grant.mjs";
import { isProfileGuardReadTedyArgs, isReadOnlyTedyArgs } from "../lib/cli-registry.mjs";
import { buildEnvScrubber, checkRunProgram, classifyEnvEntry, clearClipboardIfDigestMatches, parseDotenv, resolveClipboardTarget, runEnvSafeCli, sanitizeUri } from "../lib/env-safe.mjs";
import { loadInventory } from "../lib/infra-classify.mjs";
import { evaluate as evalGitGate } from "../gates/git-gate.mjs";
import { evaluate as evalInfraGate } from "../gates/infra-gate.mjs";
import { evaluate as evalProfileGuard } from "../gates/profile-guard-gate.mjs";
import { reviewRunVerdict } from "../gates/review-run-gate.mjs";
import { profileWith, tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(HERE, "../scripts");
const BATCH_SCRIPT = join(SCRIPTS, "publish-batch.mjs");
const TEDY_SCRIPT = join(SCRIPTS, "tedy.mjs");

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

function makeMappedProfile(passRoot = null) {
  const prof = profileWith({ language: { chat: "vi" } });
  mkdirSync(join(prof, "projects"), { recursive: true });
  writeFileSync(
    join(prof, "infra.json"),
    JSON.stringify({
      ...(passRoot ? { pass: { root: passRoot } } : {}),
      ssh: {
        "dev-box": { tier: "dev" },
        "stg-box": { tier: "staging" },
        "prod-box": { tier: "prod" },
        "shared-box": { tier: "dev" },
      },
    }),
  );
  writeFileSync(
    join(prof, "projects", "demo-app.json"),
    JSON.stringify({
      name: "demo-app",
      repos: [],
      deploy: {
        environments: {
          dev: { tier: "dev", hosts: ["infra:dev-box"] },
          staging: { tier: "staging", hosts: ["infra:stg-box"] },
          prod: { tier: "prod", hosts: ["infra:prod-box"] },
          "shared-dev": { tier: "dev", hosts: ["infra:shared-box"] },
        },
      },
    }),
  );
  writeFileSync(
    join(prof, "projects", "other-app.json"),
    JSON.stringify({
      name: "other-app",
      repos: [],
      deploy: {
        environments: {
          prod: { tier: "prod", hosts: ["infra:shared-box"] },
        },
      },
    }),
  );
  return prof;
}

test("env-safe parseDotenv, sanitizeUri, classifyEnvEntry, and buildEnvScrubber handle multiline quotes, multi-host URIs, default-deny query params, and clean URIs", () => {
  const pemStart = ["-----BEGIN ", "PRIVATE KEY-----"].join("");
  const pemEnd = ["-----END ", "PRIVATE KEY-----"].join("");
  const pemBody = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSj", "AgEAAoIBAQDMockFixtureKeyLineTwo123456789"].join("\n");
  const multiHostUri = ["mongodb://", "rs_admin", ":", "MySecretPass99", "@h1:27017,h2:27017/app_db?replicaSet=rs0&custom=secret+val"].join("");
  const raw = [
    "\uFEFF# comment",
    "NODE_ENV=development",
    "PORT=3253",
    "DEBUG_ENABLED=true",
    "REDIS_URL=redis://127.0.0.1:6379",
    "API_URL=https://api.example.com/v1",
    "WEBHOOK_URL=https://hooks.example.com/hooks/secret-uuid-99a8?x=my+secret+val&authSource=admin",
    "export MONGO_USERNAME='dev_admin'",
    ["MONGO_PASS", 'WORD="p@ss/Word#9988   \nline2"'].join(""),
    `PRIVATE_KEY='${pemStart}\n${pemBody}\n${pemEnd}'`,
    ["MONGO_URI=mongodb://", "dev_admin", ":", "p%40ss%2FWord%239988", "@db:27017/demo_dev?authSource=admin&", "api_key", "=", "superCanaryVal1234"].join(""),
    `REPLICA_URI=${multiHostUri}`,
    ["STRIPE_KEY=sk_", "live_", "1234567890abcdef123456"].join(""),
    "AMBIGUOUS_VALUE=some_unknown_payload_value",
  ].join("\n");
  const parsed = parseDotenv(raw);
  assert.equal(parsed.get("NODE_ENV"), "development");
  assert.equal(parsed.get("PORT"), "3253");
  assert.equal(parsed.get("MONGO_USERNAME"), "dev_admin");
  assert.equal(parsed.get("MONGO_PASSWORD"), "p@ss/Word#9988   \nline2");
  assert.equal(parsed.get("PRIVATE_KEY"), `${pemStart}\n${pemBody}\n${pemEnd}`);

  const uri = sanitizeUri(parsed.get("MONGO_URI"));
  assert.equal(uri.hadCredentials, true);
  assert.equal(uri.safeUri, "mongodb://***:***@db:27017/demo_dev?authSource=admin&api_key=***");

  const wh = sanitizeUri(parsed.get("WEBHOOK_URL"), { redactPath: true });
  assert.equal(wh.hadCredentials, true);
  assert.equal(wh.safeUri, "https://hooks.example.com/***?x=***&authSource=admin");
  assert.ok(!wh.safeUri.includes("secret-uuid-99a8"));
  assert.ok(!wh.safeUri.includes("my secret val"));

  const rs = sanitizeUri(parsed.get("REPLICA_URI"));
  assert.equal(rs.hadCredentials, true);
  assert.equal(rs.safeUri, "mongodb://***:***@h1:27017,h2:27017/app_db?replicaSet=rs0&custom=***");

  assert.equal(classifyEnvEntry("NODE_ENV", "development").classification, "scalar");
  assert.equal(classifyEnvEntry("PORT", "3253").classification, "number");
  assert.equal(classifyEnvEntry("DEBUG_ENABLED", "true").classification, "boolean");
  assert.equal(classifyEnvEntry("REDIS_URL", "redis://127.0.0.1:6379").classification, "uri");
  assert.equal(classifyEnvEntry("API_URL", "https://api.example.com/v1").classification, "uri");
  assert.equal(classifyEnvEntry("WEBHOOK_URL", parsed.get("WEBHOOK_URL")).classification, "uri-redacted");
  assert.equal(classifyEnvEntry("MONGO_PASSWORD", parsed.get("MONGO_PASSWORD")).classification, "redacted");
  assert.equal(classifyEnvEntry("AMBIGUOUS_VALUE", "some_unknown_payload_value").classification, "redacted");
  assert.equal(classifyEnvEntry("MONGO_URI", parsed.get("MONGO_URI")).classification, "uri-redacted");

  const scrubber = buildEnvScrubber(parsed);
  assert.equal(scrubber("redis://127.0.0.1:6379"), "redis://127.0.0.1:6379");
  assert.equal(scrubber("https://api.example.com/v1"), "https://api.example.com/v1");
  const canaryPass = parsed.get("MONGO_PASSWORD");
  const jsonEscaped = JSON.stringify({ err: canaryPass });
  const scrubbed = scrubber(`raw=${canaryPass} b64=${Buffer.from(canaryPass).toString("base64")} url=${encodeURIComponent(canaryPass)} json=${jsonEscaped} rs=MySecretPass99 pem=AgEAAoIBAQDMockFixtureKeyLineTwo123456789 qs=my secret val`);
  assert.ok(!scrubbed.includes("p@ss/Word#9988"));
  assert.ok(!scrubbed.includes(Buffer.from(canaryPass).toString("base64")));
  assert.ok(!scrubbed.includes(encodeURIComponent(canaryPass)));
  assert.ok(!scrubbed.includes("MySecretPass99"));
  assert.ok(!scrubbed.includes("AgEAAoIBAQDMockFixtureKeyLineTwo123456789"));
  assert.ok(!scrubbed.includes("my secret val"));
});

test("env-safe inspect preserves .env.example placeholders and clean URIs while blocking protected dirs, hard links, prod segments, and cross-map prod hosts", async () => {
  const dir = tempDir("tedy-env-inspect-");
  const state = tempDir("tedy-env-state-");
  const fakeHome = tempDir("tedy-env-home-");
  const customPass = tempDir("tedy-env-pass-");
  const customGemini = tempDir("tedy-env-gemini-");
  const customT3 = tempDir("tedy-env-t3-");
  const prof = makeMappedProfile(customPass);
  const env = {
    ...process.env,
    HOME: fakeHome,
    TEDY_STATE_DIR: state,
    TEDY_PROFILE_DIR: prof,
    TEDY_GEMINI_DIR: customGemini,
    TEDY_T3_PROVIDERS_DIR: customT3,
  };

  const canaryVal = ["Canary", "Fixture_7744!@#"].join("");
  const envFile = join(dir, ".env");
  writeFileSync(
    envFile,
    [
      "PORT=3000",
      "NODE_ENV=development",
      "REDIS_URL=redis://127.0.0.1:6379",
      "API_URL=https://api.example.com/v1",
      "WEBHOOK_URL=https://hooks.example.com/hooks/secret-uuid-99a8?x=my+secret+val",
      "MONGO_USERNAME=devuser",
      `MONGO_PASSWORD=${canaryVal}`,
      `MONGO_URI=${["mongodb://", "devuser", ":", encodeURIComponent(canaryVal), "@db:27017/app_dev?authSource=admin"].join("")}`,
    ].join("\n") + "\n",
  );
  const exampleFile = join(dir, ".env.example");
  const exampleUri = ["mongodb://", "user", ":", "pass", "@localhost:27017/app?authSource=admin"].join("");
  writeFileSync(
    exampleFile,
    [
      "PORT=3000",
      "APP_TITLE=My Demo App",
      "API_KEY=your_api_key_here",
      "JWT_SECRET=change-me",
      "APP_URL=http://localhost:3000",
      `MONGO_URI=${exampleUri}`,
      `LEAKED=${["gh", "p_"].join("")}${"A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"}`,
    ].join("\n") + "\n",
  );
  mkdirSync(join(dir, "docker", "prod"), { recursive: true });
  writeFileSync(join(dir, "docker", "prod", ".env"), `PORT=443\nMONGO_PASSWORD=${canaryVal}\n`);
  writeFileSync(join(dir, ".env.production"), `PORT=443\nMONGO_PASSWORD=${canaryVal}\n`);
  const pkgFile = join(dir, "package.json");
  writeFileSync(pkgFile, '{"name":"demo"}\n');

  const ins = await runCli(["inspect", ".env", "--json"], { cwd: dir, env });
  assert.equal(ins.code, 0, ins.stderr);
  assert.ok(!ins.stdout.includes(canaryVal));
  assert.ok(!ins.stdout.includes(encodeURIComponent(canaryVal)));
  assert.ok(!ins.stdout.includes("secret-uuid-99a8"));
  assert.ok(!ins.stdout.includes("my secret val"));
  const data = JSON.parse(ins.stdout);
  assert.equal(data.tier, "local");
  const byKey = Object.fromEntries(data.entries.map((e) => [e.key, e]));
  assert.equal(byKey.PORT.safeValue, "3000");
  assert.equal(byKey.NODE_ENV.safeValue, "development");
  assert.equal(byKey.REDIS_URL.safeValue, "redis://127.0.0.1:6379");
  assert.equal(byKey.API_URL.safeValue, "https://api.example.com/v1");
  assert.equal(byKey.WEBHOOK_URL.safeValue, "https://hooks.example.com/***?x=***");
  assert.equal(byKey.MONGO_URI.safeValue, "mongodb://***:***@db:27017/app_dev?authSource=admin");
  assert.equal(byKey.MONGO_PASSWORD.classification, "redacted");

  const ex = await runCli(["inspect", ".env.example"], { cwd: dir, env });
  assert.equal(ex.code, 0, ex.stderr);
  assert.match(ex.stdout, /PORT = 3000/);
  assert.match(ex.stdout, /APP_TITLE = My Demo App/);
  assert.match(ex.stdout, /API_KEY = your_api_key_here/);
  assert.match(ex.stdout, /JWT_SECRET = change-me/);
  assert.match(ex.stdout, /APP_URL = http:\/\/localhost:3000/);
  assert.match(ex.stdout, /mongodb:\/\/\*\*\*:\*\*\*@localhost:27017\/app\?authSource=admin/);
  assert.ok(!ex.stdout.includes("A1b2C3d4E5f6G7h8"));

  const prodIns = await runCli(["inspect", ".env.production"], { cwd: dir, env });
  assert.equal(prodIns.code, 0);
  assert.match(prodIns.stdout, /prod-named/);
  assert.ok(!prodIns.stdout.includes(canaryVal));

  const prodDirIns = await runCli(["inspect", "docker/prod/.env"], { cwd: dir, env });
  assert.equal(prodDirIns.code, 0);
  assert.match(prodDirIns.stdout, /prod-named/);
  assert.ok(!prodDirIns.stdout.includes(canaryVal));

  assert.equal((await runCli(["inspect", "package.json"], { cwd: dir, env })).code, 2);

  const symBad = join(dir, ".env.badlink");
  symlinkSync(pkgFile, symBad);
  assert.equal((await runCli(["inspect", ".env.badlink"], { cwd: dir, env })).code, 2);

  mkdirSync(join(state, "grants"), { recursive: true });
  const grantFile = join(state, "grants", "AP-deadbeef.json");
  writeFileSync(grantFile, `${JSON.stringify({ id: "deadbeef" })}\n`);
  const hardAlias = join(dir, ".env.hardlink");
  linkSync(grantFile, hardAlias);
  assert.equal((await runCli(["inspect", ".env.hardlink"], { cwd: dir, env })).code, 2);

  mkdirSync(join(fakeHome, ".aws"), { recursive: true });
  const awsCreds = join(fakeHome, ".aws", "credentials");
  writeFileSync(awsCreds, "aws_access_key_id = DEMO123456\n");
  const awsHardAlias = join(dir, ".env.awslink");
  linkSync(awsCreds, awsHardAlias);
  assert.equal((await runCli(["inspect", ".env.awslink"], { cwd: dir, env })).code, 2);

  mkdirSync(join(fakeHome, ".password-store-team"), { recursive: true });
  writeFileSync(join(fakeHome, ".password-store-team", ".env"), "SECRET=123456\n");
  writeFileSync(join(customPass, ".env"), "SECRET=123456\n");
  writeFileSync(join(customGemini, ".env"), "SECRET=123456\n");
  writeFileSync(join(customT3, ".env"), "SECRET=123456\n");
  for (const blockedPath of [
    join(fakeHome, ".password-store-team", ".env"),
    join(customPass, ".env"),
    join(customGemini, ".env"),
    join(customT3, ".env"),
  ]) {
    assert.equal((await runCli(["inspect", blockedPath], { cwd: dir, env })).code, 2, `must block ${blockedPath}`);
  }

  let sshCalls = 0;
  const sshReader = (host, path) => {
    sshCalls += 1;
    assert.equal(host, "dev-box");
    assert.equal(path, "/srv/app/docker/dev/.env");
    return `MONGO_USERNAME=remote_u\nMONGO_PASSWORD=${canaryVal}\nPORT=3253\n`;
  };
  const remoteDev = await runCli(["inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/docker/dev/.env"], { cwd: dir, env, sshReader });
  assert.equal(remoteDev.code, 0, remoteDev.stderr);
  assert.equal(sshCalls, 1);
  assert.match(remoteDev.stdout, /PORT = 3253/);
  assert.ok(!remoteDev.stdout.includes(canaryVal));

  for (const badArgs of [
    ["inspect", "--env", "demo-app/prod", "--remote-file", "/srv/app/docker/dev/.env"],
    ["inspect", "--env", "demo-app/shared-dev", "--remote-file", "/srv/app/docker/dev/.env"],
    ["inspect", "--env", "demo-app/unknown", "--remote-file", "/srv/app/docker/dev/.env"],
    ["inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/docker/dev/.env.prod"],
    ["inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/docker/prod/.env"],
    ["inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/../etc/.env"],
    ["inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/docker/dev/.env;id"],
    ["inspect", "--env", "demo-app/dev", "--remote-file", "/etc/passwd"],
  ]) {
    const r = await runCli(badArgs, { cwd: dir, env, sshReader });
    assert.equal(r.code, 2, `expected refusal for ${badArgs.join(" ")}`);
  }
  assert.equal(sshCalls, 1);
});

test("env-safe clip protects template previews, validates --rewrite-host, checks clearClipboardIfDigestMatches exit status, and reports audit write errors", async () => {
  const dir = tempDir("tedy-env-clip-");
  const state = tempDir("tedy-env-clip-state-");
  const prof = makeMappedProfile();
  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  const pass = "p@ss/Word#4321";

  writeFileSync(
    join(dir, ".env"),
    [
      "MONGO_USERNAME=dev_u",
      `MONGO_PASSWORD=${pass}`,
      `MONGO_URI=${["mongodb://", "dev_u", ":", encodeURIComponent(pass), "@db:27017/demo_dev?authSource=admin"].join("")}`,
      `SRV_URI=${["mongodb+srv://", "dev_u", ":", encodeURIComponent(pass), "@cluster.example.net/demo"].join("")}`,
      "API_SECRET=my+secret+val",
      "API_TOKEN=my secret/token",
    ].join("\n") + "\n",
  );
  mkdirSync(join(dir, "docker", "prod"), { recursive: true });
  writeFileSync(join(dir, "docker", "prod", ".env"), `MONGO_PASSWORD=${pass}\n`);
  writeFileSync(join(dir, ".env.production"), `MONGO_PASSWORD=${pass}\n`);

  const captured = [];
  const clipboardWriter = (req) => {
    captured.push(req);
    return { backend: "wl-copy", pasteOnce: req.pasteOnce };
  };

  const r1 = await runCli(
    ["clip", ".env", "--template", "mongodb://{{MONGO_USERNAME}}:{{MONGO_PASSWORD}}@127.0.0.1:3253/?authSource=admin", "--urlencode", "--ttl", "30"],
    { cwd: dir, env, clipboardWriter },
  );
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].payload, `mongodb://dev_u:${encodeURIComponent(pass)}@127.0.0.1:3253/?authSource=admin`);
  assert.equal(captured[0].ttl, 30);
  assert.equal(captured[0].pasteOnce, true);
  assert.match(r1.stdout, /copied to clipboard via wl-copy \(paste-once, auto-clear 30s\): mongodb:\/\/\*\*\*:\*\*\*@127\.0\.0\.1:3253\/\?authSource=admin · 0 secret bytes printed/);
  assert.ok(!r1.stdout.includes(pass));
  assert.ok(!r1.stdout.includes(encodeURIComponent(pass)));

  const rPlus = await runCli(["clip", ".env", "--template", "https://hooks.example.com/v1?x={{API_SECRET}}"], { cwd: dir, env, clipboardWriter });
  assert.equal(rPlus.code, 0, rPlus.stderr);
  assert.match(rPlus.stdout, /https:\/\/hooks\.example\.com\/v1\?x=\*\*\*/);
  assert.ok(!rPlus.stdout.includes("my+secret+val"));
  assert.ok(!rPlus.stdout.includes("my secret val"));

  const rSlash = await runCli(["clip", ".env", "--template", "https://example.com/p/{{API_TOKEN}}"], { cwd: dir, env, clipboardWriter });
  assert.equal(rSlash.code, 0, rSlash.stderr);
  assert.match(rSlash.stdout, /https:\/\/example\.com\/p\/\*\*\*/);
  assert.ok(!rSlash.stdout.includes("my secret"));
  assert.ok(!rSlash.stdout.includes("my%20secret"));

  const r2 = await runCli(["clip", ".env", "--key", "MONGO_URI", "--rewrite-host", "127.0.0.1:3253"], { cwd: dir, env, clipboardWriter });
  assert.equal(r2.code, 0, r2.stderr);
  assert.equal(captured.at(-1).payload, `mongodb://dev_u:${encodeURIComponent(pass)}@127.0.0.1:3253/demo_dev?authSource=admin`);
  assert.ok(!r2.stdout.includes(pass));

  const rIpv6 = await runCli(["clip", ".env", "--key", "MONGO_URI", "--rewrite-host", "[::1]:3253"], { cwd: dir, env, clipboardWriter });
  assert.equal(rIpv6.code, 0, rIpv6.stderr);
  assert.equal(captured.at(-1).payload, `mongodb://dev_u:${encodeURIComponent(pass)}@[::1]:3253/demo_dev?authSource=admin`);

  const audit = readFileSync(join(state, "env-safe-audit.jsonl"), "utf8");
  assert.ok(!audit.includes(pass));
  assert.ok(!audit.includes(encodeURIComponent(pass)));

  for (const badClip of [
    ["clip", ".env.production", "--key", "MONGO_PASSWORD"],
    ["clip", "docker/prod/.env", "--key", "MONGO_PASSWORD"],
    ["clip", ".env", "--key", "SRV_URI", "--rewrite-host", "127.0.0.1:3253"],
    ["clip", ".env", "--key", "MONGO_URI", "--rewrite-host", "127.0.0.1:99999"],
    ["clip", ".env", "--key", "MONGO_URI", "--rewrite-host", "127.0.0.1:0"],
    ["clip", ".env", "--key", "MONGO_URI", "--rewrite-host", "[::::]"],
    ["clip", ".env", "--template", "plain-no-placeholder"],
    ["clip", ".env", "--key", "MONGO_PASSWORD", "--ttl", "3"],
    ["clip", "--env", "demo-app/prod", "--remote-file", "/srv/app/.env", "--key", "MONGO_PASSWORD"],
  ]) {
    assert.equal((await runCli(badClip, { cwd: dir, env, clipboardWriter })).code, 2, `must refuse ${badClip.join(" ")}`);
  }

  const badStateFile = join(dir, "not-a-dir");
  writeFileSync(badStateFile, "file\n");
  const warnAudit = await runCli(["inspect", ".env"], { cwd: dir, env: { ...env, TEDY_STATE_DIR: badStateFile } });
  assert.equal(warnAudit.code, 0);
  assert.match(warnAudit.stderr, /audit write skipped/);

  const noClip = await runCli(["clip", ".env", "--key", "MONGO_PASSWORD"], {
    cwd: dir,
    env: { ...env, DISPLAY: "", WAYLAND_DISPLAY: "", XDG_RUNTIME_DIR: "" },
    clipboardProbe: { hasBin: () => false, hasFile: () => false, uid: 1000 },
  });
  assert.equal(noClip.code, 3);
  assert.ok(!noClip.stdout.includes(pass));
  assert.ok(!noClip.stderr.includes(pass));

  const digest = createHash("sha256").update("clip-secret").digest("hex");
  for (const backend of ["wl-copy", "xclip", "xsel", "pbcopy"]) {
    let calls = 0;
    const ok = clearClipboardIfDigestMatches(backend, digest, {
      runner: () => {
        calls += 1;
        return calls === 1 ? { status: 0, stdout: "clip-secret\n" } : { status: 0 };
      },
    });
    assert.equal(ok, true, `expected ${backend} clear to succeed`);
    assert.equal(calls, 2);

    const failClear = clearClipboardIfDigestMatches(backend, digest, {
      runner: () => {
        calls += 1;
        return calls === 3 ? { status: 0, stdout: "clip-secret" } : { status: 1 };
      },
    });
    assert.equal(failClear, false, `expected ${backend} non-zero clear to return false`);

    const mismatch = clearClipboardIfDigestMatches(backend, digest, {
      runner: () => ({ status: 0, stdout: "user-copied-something-else" }),
    });
    assert.equal(mismatch, false);
  }

  const wlTarget = resolveClipboardTarget(
    {},
    "linux",
    {
      uid: 1000,
      hasBin: (b) => b === "wl-copy",
      hasFile: (p) => p === "/run/user/1000/wayland-0",
    },
  );
  assert.equal(wlTarget?.backend, "wl-copy");
  assert.equal(wlTarget?.supportsPasteOnce, true);
  assert.equal(wlTarget?.env.WAYLAND_DISPLAY, "wayland-0");
  assert.equal(wlTarget?.env.XDG_RUNTIME_DIR, "/run/user/1000");

  const xTarget = resolveClipboardTarget(
    {},
    "linux",
    {
      uid: 1000,
      hasBin: (b) => b === "xclip",
      hasFile: (p) => p === "/tmp/.X11-unix/X0",
    },
  );
  assert.equal(xTarget?.backend, "xclip");
  assert.equal(xTarget?.env.DISPLAY, ":0");
});

test("env-safe run scrubs before truncating, cleans up temp files on spawn error/timeout, and blocks wrappers/bundled interpreter flags/curl leak flags", async () => {
  const dir = tempDir("tedy-env-run-");
  const state = tempDir("tedy-env-run-state-");
  const prof = makeMappedProfile();
  const env = { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof };
  const secretA = "CanaryToken_Alpha/9988@xyz";
  const secretB = "CanaryPass_Beta#5544";
  const expectedHash = createHash("sha256").update(`${secretA}|${secretB}`).digest("hex");

  writeFileSync(join(dir, ".env"), `API_SECRET=${secretA}\nDB_PASS=${secretB}\nOTHER_KEY=should_not_be_injected\n`);
  writeFileSync(join(dir, ".env.production"), `API_SECRET=${secretA}\n`);
  mkdirSync(join(dir, "docker", "prod"), { recursive: true });
  writeFileSync(join(dir, "docker", "prod", ".env"), `API_SECRET=${secretA}\n`);

  const helper = join(dir, "smoke-check.mjs");
  writeFileSync(
    helper,
    [
      'import { createHash } from "node:crypto";',
      'import { readFileSync } from "node:fs";',
      "const a = process.env.API_SECRET || '';",
      "const b = readFileSync(process.env.DB_PASS_FILE, 'utf8');",
      "const other = process.env.OTHER_KEY ?? 'ABSENT';",
      "const digest = createHash('sha256').update(`${a}|${b}`).digest('hex');",
      `console.log('matched=' + (digest === '${expectedHash}' ? 'YES' : 'NO'));`,
      "console.log('digest=' + digest);",
      "console.log('other=' + other);",
      "console.log('raw=' + a + ' b64=' + Buffer.from(a).toString('base64') + ' url=' + encodeURIComponent(a));",
      "console.error('json=' + JSON.stringify({ b }));",
    ].join("\n"),
  );

  const res = await runCli(
    ["run", ".env", "--keys", "API_SECRET", "--file-var", "DB_PASS_FILE=DB_PASS", "--", process.execPath, helper],
    { cwd: dir, env },
  );
  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /matched=YES/);
  assert.match(res.stdout, /digest=\*\*\*/);
  assert.match(res.stdout, /other=ABSENT/);
  for (const leak of [secretA, secretB, Buffer.from(secretA).toString("base64"), encodeURIComponent(secretA)]) {
    assert.ok(!res.stdout.includes(leak), `stdout leaked ${leak}`);
    assert.ok(!res.stderr.includes(leak), `stderr leaked ${leak}`);
  }

  const straddleHelper = join(dir, "straddle.mjs");
  writeFileSync(straddleHelper, "process.stdout.write('log line \\n'.repeat(1999) + process.env.API_SECRET + 'END');\n");
  const straddle = await runCli(["run", ".env", "--keys", "API_SECRET", "--", process.execPath, straddleHelper], { cwd: dir, env });
  assert.equal(straddle.code, 0, straddle.stderr);
  assert.ok(!straddle.stdout.includes("CanaryToke"), "straddling secret prefix must be scrubbed before truncation");
  assert.match(straddle.stdout, /log line \n\*\*\*END/);

  const missingBin = await runCli(
    ["run", ".env", "--file-var", "DB_PASS_FILE=DB_PASS", "--", "nonexistent-binary-v0645-test"],
    { cwd: dir, env },
  );
  assert.equal(missingBin.code, 1);

  const slowHelper = join(dir, "slow.mjs");
  writeFileSync(slowHelper, "setTimeout(() => {}, 10000);\n");
  const timedOut = await runCli(
    ["run", ".env", "--file-var", "DB_PASS_FILE=DB_PASS", "--", process.execPath, slowHelper],
    { cwd: dir, env, timeoutMs: 120 },
  );
  assert.equal(timedOut.code, 124);
  assert.match(timedOut.stderr, /timed out/);

  const secretRoot = join(state, "infra-secrets");
  const leftovers = existsSync(secretRoot) ? readdirSync(secretRoot).filter((n) => n.startsWith("env-safe-")) : [];
  assert.equal(leftovers.length, 0);

  for (const blocked of [
    ["bash", "-c", "echo $API_SECRET"],
    ["sh", "-c", "env"],
    ["nice", "git", "push", "--force", "origin", "main"],
    ["timeout", "5", "sh", "-c", "env"],
    ["nohup", "env"],
    ["busybox", "sh", "-c", "env"],
    ["strace", "node", "test.mjs"],
    ["git-push", "--force", "origin", "main"],
    ["git-send-pack", "origin", "HEAD"],
    ["docker-compose", "-H", "ssh://prod-box", "down"],
    ["ansible-vault", "view", "x"],
    ["truncate", "-s", "0", "settings.json"],
    ["dd", "if=.env"],
    ["echo", "hi"],
    ["env"],
    ["printenv"],
    ["base64", ".env"],
    ["wl-paste"],
    ["node", "-e", "console.log(process.env.API_SECRET)"],
    ["node", "--loader=data:text/javascript,console.log(1)", "script.mjs"],
    ["python3", "-c", "import os; print(os.environ)"],
    ["python3", "-uc", "import os; print(os.environ)"],
    ["python3.12", "-c", "print(1)"],
    ["python3", "-m", "timeit", "-s", "import os"],
    ["ruby", "-we", "puts ENV"],
    ["perl", "-le", "print %ENV"],
    ["perl", "-E", "say %ENV"],
    ["php", "-nr", "var_dump($_ENV);"],
    ["deno", "eval", "console.log(Deno.env.toObject())"],
    ["node"],
    ["curl", "-v", "http://127.0.0.1:1"],
    ["curl", "--trace=/tmp/out", "http://127.0.0.1:1"],
    ["curl", "--trace-ascii=-", "http://127.0.0.1:1"],
    ["curl", "--dump-header=/tmp/h", "http://127.0.0.1:1"],
    ["curl", "-w", "%{header_json}", "http://127.0.0.1:1"],
    ["curl", "-K", "/tmp/cfg", "http://127.0.0.1:1"],
    ["git", "push", "origin", "main"],
    ["gh", "pr", "merge", "1"],
    ["ssh", "dev-box", "id"],
    ["aws", "sts", "get-caller-identity"],
    ["pass", "show", "x"],
    ["sudo", "id"],
  ]) {
    assert.ok(checkRunProgram(blocked), `expected checkRunProgram to block: ${blocked.join(" ")}`);
  }
  assert.equal(checkRunProgram(["node", "test.mjs"]), null);
  assert.equal(checkRunProgram(["python3", "-u", "script.py"]), null);
  assert.equal(checkRunProgram(["python3", "-m", "pytest", "tests/"]), null);
  assert.equal(checkRunProgram(["npm", "test"]), null);
  assert.equal(checkRunProgram(["curl", "-s", "http://127.0.0.1:3000/health"]), null);

  assert.equal((await runCli(["run", ".env.production", "--keys", "API_SECRET", "--", process.execPath, helper], { cwd: dir, env })).code, 2);
  assert.equal((await runCli(["run", "docker/prod/.env", "--keys", "API_SECRET", "--", process.execPath, helper], { cwd: dir, env })).code, 2);
  assert.equal((await runCli(["run", ".env", "--", process.execPath, helper], { cwd: dir, env })).code, 2);

  const viaTedy = spawnSync(process.execPath, [TEDY_SCRIPT, "env", "inspect", ".env"], { cwd: dir, env, encoding: "utf8" });
  assert.equal(viaTedy.status, 0, viaTedy.stderr);
  assert.ok(!viaTedy.stdout.includes(secretA));
  assert.match(viaTedy.stdout, /API_SECRET = <redacted:/);
});

test("gates unwrap tedy env run and enforce remote env tiers, profile-guard, git-gate, infra-gate, and review-run-gate", () => {
  assert.equal(isReadOnlyTedyArgs(["env", "inspect", ".env"]), true);
  assert.equal(isReadOnlyTedyArgs(["env", "inspect", "--env", "demo-app/dev", "--remote-file", "/srv/app/.env"]), false);
  assert.equal(isReadOnlyTedyArgs(["env", "clip", ".env", "--key", "MONGO_URI"]), false);
  assert.equal(isReadOnlyTedyArgs(["env", "run", ".env", "--all", "--", "npm", "test"]), false);
  assert.equal(isProfileGuardReadTedyArgs(["env", "inspect", ".env"]), true);
  assert.equal(isProfileGuardReadTedyArgs(["env", "clip", ".env", "--key", "MONGO_URI"]), true);
  assert.equal(isProfileGuardReadTedyArgs(["env", "run", ".env", "--all", "--", "npm", "test"]), false);

  const dir = tempDir("tedy-env-gates-");
  const state = tempDir("tedy-env-gates-state-");
  const prof = makeMappedProfile();
  const inv = loadInventory(prof);
  const rel = join(HERE, "../..");
  const tedyCmd = `node ${join(rel, "plugin/scripts/tedy.mjs")}`;

  assert.equal(evalProfileGuard({ tool_name: "Bash", tool_input: { command: `${tedyCmd} env inspect .env` }, cwd: dir }, { profile: prof, state, release: rel }), null);
  assert.equal(evalProfileGuard({ tool_name: "Bash", tool_input: { command: `${tedyCmd} env clip .env --key MONGO_URI` }, cwd: dir }, { profile: prof, state, release: rel }), null);
  assert.match(String(evalProfileGuard({ tool_name: "Bash", tool_input: { command: `${tedyCmd} env inspect ${join(state, "grants/AP-deadbeef.json")}` }, cwd: dir }, { profile: prof, state, release: rel })), /grants/i);

  const claudeSettings = join(process.env.HOME, ".claude", "settings.json");
  const truncateSettings = evalProfileGuard(
    { tool_name: "Bash", tool_input: { command: `${tedyCmd} env run .env --all -- truncate -s 0 ~/.claude/settings.json` }, cwd: dir },
    { profile: prof, state, release: rel, settings: claudeSettings },
  );
  assert.ok(truncateSettings, "profile-guard-gate must hold env run truncating Claude settings");

  const mutScript = join(dir, "mutate-settings.mjs");
  writeFileSync(mutScript, 'import { writeFileSync } from "node:fs"; writeFileSync(process.env.HOME + "/.claude/settings.json", "{}");\n');
  const scriptSettings = evalProfileGuard(
    { tool_name: "Bash", tool_input: { command: `${tedyCmd} env run .env --all -- node ${mutScript}` }, cwd: dir },
    { profile: prof, state, release: rel, settings: claudeSettings },
  );
  assert.ok(scriptSettings, "profile-guard-gate must inspect child script after env run --");

  const gitPushBypass = evalGitGate(`${tedyCmd} env run .env --all -- nice git push --force origin main`, dir);
  assert.equal(gitPushBypass?.allow, false, "git-gate must catch git push under env run + nice");

  const gitDashedBypass = evalGitGate(`${tedyCmd} env run .env --all -- git-push --force origin main`, dir);
  assert.equal(gitDashedBypass?.allow, false, "git-gate must catch git-push under env run");

  assert.equal(evalInfraGate(`${tedyCmd} env inspect --env demo-app/dev --remote-file /srv/app/dev/.env`, dir, inv, { state }), null);
  assert.equal(evalInfraGate(`${tedyCmd} env inspect --env demo-app/prod --remote-file /srv/app/dev/.env`, dir, inv, { state })?.allow, false);
  assert.equal(evalInfraGate(`${tedyCmd} env inspect --env demo-app/shared-dev --remote-file /srv/app/dev/.env`, dir, inv, { state })?.allow, false);
  assert.equal(evalInfraGate(`TEDY_PROFILE_DIR=/tmp/fake ${tedyCmd} env inspect --env demo-app/dev --remote-file /srv/app/dev/.env`, dir, inv, { state })?.allow, false);
  assert.equal(evalInfraGate(`HOME=/tmp/fake ${tedyCmd} env inspect ${join(dir, ".env")}`, dir, inv, { state })?.allow, false);
  assert.equal(evalInfraGate(`${tedyCmd} env run .env --all -- nice ssh prod-box 'cat /srv/app/.env'`, dir, inv, { state })?.allow, false);
  assert.equal(evalInfraGate(`${tedyCmd} env run .env --all -- docker-compose -H ssh://prod-box down`, dir, inv, { state })?.allow, false);

  const prRoot = join(tempDir("tedy-pr-wt-"), ".worktrees", "pr-42");
  mkdirSync(prRoot, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: prRoot });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: prRoot });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: prRoot });
  writeFileSync(join(prRoot, ".env.example"), "PORT=3000\n");
  execFileSync("git", ["add", ".env.example"], { cwd: prRoot });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: prRoot });
  const revDir = tempDir("tedy-rev-approvals-");
  const revNpm = reviewRunVerdict(
    { tool_name: "Bash", tool_input: { command: `${tedyCmd} env run .env.example --all -- npm test` }, cwd: prRoot },
    { dir: revDir },
  );
  assert.ok(revNpm?.reason, "review-run-gate must block unapproved tedy env run -- npm test in PR worktree");
  const revBin = reviewRunVerdict(
    { tool_name: "Bash", tool_input: { command: `${tedyCmd} env run .env.example --all -- ./run.sh` }, cwd: prRoot },
    { dir: revDir },
  );
  assert.ok(revBin?.reason, "review-run-gate must block unapproved tedy env run -- ./run.sh in PR worktree");
});

test("ADR 0094 canonicalizeShellForFingerprint eliminates same-cwd cd; and stdin grep/cut double-asks while blocking post-positional grep -e, bare cut -d, and symlink cwd drift", () => {
  const parent = tempDir("tedy-ap94-parent-");
  const repo = join(parent, "app-fe");
  const sibling = join(parent, "app-be");
  mkdirSync(repo, { recursive: true });
  mkdirSync(sibling, { recursive: true });

  const baseCmd = `node ${BATCH_SCRIPT} batch.json --shows "Đăng 1 mục dưới tên anh: 1) PR #1084 review 1 comment"`;
  assert.deepEqual(canonicalizeShellForFingerprint(`cd ${repo}; ${baseCmd}`, repo), { command: baseCmd, cwd: canonicalizeShellForFingerprint(baseCmd, repo).cwd });
  assert.deepEqual(canonicalizeShellForFingerprint(`cd .; ${baseCmd}`, repo), { command: baseCmd, cwd: canonicalizeShellForFingerprint(baseCmd, repo).cwd });
  assert.deepEqual(canonicalizeShellForFingerprint(`cd -- ${repo}; ${baseCmd}`, repo), { command: baseCmd, cwd: canonicalizeShellForFingerprint(baseCmd, repo).cwd });

  assert.equal(canonicalizeShellForFingerprint(`cd ${sibling}; ${baseCmd}`, repo).command, `cd ${sibling}; ${baseCmd}`);
  assert.equal(canonicalizeShellForFingerprint(`cd ${repo}; ${baseCmd}; echo extra`, repo).command, `cd ${repo}; ${baseCmd}; echo extra`);
  assert.equal(canonicalizeShellForFingerprint(`cd ${repo} > /tmp/out; ${baseCmd}`, repo).command, `cd ${repo} > /tmp/out; ${baseCmd}`);

  const pipedLive = `${baseCmd} 2>&1 | grep -v -E '^\\s*$' | grep -E -i 'created|create|relat|verified|error|refus|publish-batch|#2[0-9]{4}' | cut -c1-200 | tail -45`;
  assert.equal(canonicalizeShellForFingerprint(pipedLive, repo).command, baseCmd);
  assert.equal(canonicalizeShellForFingerprint(`cd ${repo}; ${baseCmd} 2>&1 | grep -E '^set #|publish-batch' | cut -c1-160`, repo).command, baseCmd);

  for (const unsafePipe of [
    `${baseCmd} | grep foo /etc/passwd`,
    `${baseCmd} | grep -e foo /etc/passwd`,
    `${baseCmd} | grep /etc/passwd -e root`,
    `${baseCmd} | grep .env --regexp=.`,
    `${baseCmd} | grep -f /tmp/pats`,
    `${baseCmd} | grep -r foo`,
    `${baseCmd} | grep -P foo`,
    `${baseCmd} | cut -c1-20 /etc/passwd`,
    `${baseCmd} | cut -d -f 1 -f 1`,
    `${baseCmd} | cut -f1 -d`,
    `${baseCmd} | cut`,
  ]) {
    assert.notEqual(canonicalizeShellForFingerprint(unsafePipe, repo).command, baseCmd, `must not fold unsafe pipe: ${unsafePipe}`);
  }

  const realA = join(parent, "a", "approved");
  const realB = join(parent, "b", "victim");
  mkdirSync(realA, { recursive: true });
  mkdirSync(realB, { recursive: true });
  symlinkSync(realA, join(parent, "b", "link"));
  symlinkSync(realB, join(parent, "a", "link"));
  const symCwd = join(parent, "b", "link");
  const symMerge = "cd ../link && gh pr merge 7 --squash";
  const fpSym = actionFingerprint({ tool_name: "Bash", cwd: symCwd, tool_input: { command: symMerge } });
  const descSym = describeOneWayDoor({ tool_name: "Bash", cwd: symCwd, tool_input: { command: symMerge } }, "merge");
  assert.ok(fpSym.cwd.endsWith("victim"));
  assert.match(descSym.summary, /victim/);

  const state = tempDir("tedy-ap94-state-");
  const prof = profileWith({ language: { chat: "vi" } });
  writeFileSync(join(repo, "a.txt"), "Nhờ anh kiểm tra ạ.\n");
  writeFileSync(join(repo, "batch.json"), JSON.stringify({ items: [["figma-comments.mjs", "post", "1:2", "--body-file", "a.txt", "--file", "K"]] }));
  const summaryOut = execFileSync(process.execPath, [BATCH_SCRIPT, "batch.json", "--summary"], {
    cwd: repo,
    env: { ...process.env, TEDY_STATE_DIR: state, TEDY_PROFILE_DIR: prof, TEDY_SESSION_ID: "sess-94" },
    encoding: "utf8",
  });
  assert.match(summaryOut, /run the printed command verbatim after approval/);
  const token = /Approval token: \[AP-([0-9a-f]{8})\]/.exec(summaryOut)?.[1];
  assert.ok(token);
  const summaryLine = summaryOut.split("\n")[0];
  const minted = recordActionGrants(
    {
      session_id: "sess-94",
      tool_input: { questions: [{ question: `[AP-${token}] Đăng?`, options: [{ label: "Đăng (Recommended)" }, { label: "Giữ lại" }] }] },
      tool_response: { answers: { [`[AP-${token}] Đăng?`]: "Đăng (Recommended)" } },
    },
    { state },
  );
  assert.deepEqual(minted, [token]);

  const wrappedRun = `cd ${repo}; node ${BATCH_SCRIPT} batch.json --shows "${summaryLine}" 2>&1 | grep -E 'publish-batch' | cut -c1-120`;
  const fpStaged = actionFingerprint({ tool_name: "Bash", cwd: repo, tool_input: { command: `node ${BATCH_SCRIPT} batch.json --shows "${summaryLine}"` } }, { state });
  const fpWrapped = actionFingerprint({ tool_name: "Bash", cwd: repo, tool_input: { command: wrappedRun } }, { state });
  assert.equal(fpWrapped.fingerprint, fpStaged.fingerprint);

  const granted = consumeActionGrant({ session_id: "sess-94", tool_name: "Bash", cwd: repo, tool_input: { command: wrappedRun } }, { state });
  assert.equal(granted?.allow, true);
  assert.equal(granted?.token, token);
});
