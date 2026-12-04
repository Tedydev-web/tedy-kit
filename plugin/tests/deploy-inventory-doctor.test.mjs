import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, clone, DEPLOY, INFRA } from "./deploy-inventory-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const MAP_CLI = new URL("../lib/project-map.mjs", import.meta.url).pathname;
const PROFILE_CLI = new URL("../lib/profile.mjs", import.meta.url).pathname;
const SHIPPED_INFRA = new URL("../shared/infra.schema.json", import.meta.url).pathname;
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

function workspace() {
  const root = tempDir("tedy-deploy-ws-");
  for (const repo of ["fe", "api"]) {
    const remote = join(root, `${repo}.git`);
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    execFileSync("git", ["clone", "-q", remote, join(root, repo)], { stdio: "ignore" });
    git(join(root, repo), "commit", "-q", "--allow-empty", "-m", "init");
    git(join(root, repo), "push", "-q", "origin", "main");
  }
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const pass = join(root, "pass");
  for (const entry of ["projects/shop-api/.env.dev.pass.gpg", "projects/amplify-app/shop/prod/dotenv.pass.gpg"]) {
    mkdirSync(join(pass, entry, ".."), { recursive: true });
    writeFileSync(join(pass, entry), "");
  }
  writeFileSync(join(root, "ci-credentials.csv"), "");
  return { root, bin, pass, state: tempDir("tedy-deploy-state-"), profile: tempDir("tedy-deploy-profile-") };
}

function writeProfile(ws, { deploy = DEPLOY, infra = { ...clone(INFRA), pass: { root: ws.pass }, jenkins: { ci: { ...INFRA.jenkins.ci, credentials_file: join(ws.root, "ci-credentials.csv") } } } } = {}) {
  mkdirSync(join(ws.profile, "projects"), { recursive: true });
  const map = { ...BASE, paths: [ws.root], repos: BASE.repos.map((repo) => ({ ...repo, branch: "main" })), ...(deploy && { deploy }) };
  writeFileSync(join(ws.profile, "projects", "shop.json"), `${JSON.stringify(map, null, 2)}\n`);
  if (infra === null) rmSync(join(ws.profile, "infra.json"), { force: true });
  else writeFileSync(join(ws.profile, "infra.json"), typeof infra === "string" ? infra : `${JSON.stringify(infra, null, 2)}\n`);
}

const cli = (script, args, ws) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", cwd: ws.root, env: { ...process.env, PATH: `${ws.bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: ws.profile, TEDY_STATE_DIR: ws.state } });
const lines = (out, prefix) => out.stdout.split("\n").filter((line) => line.startsWith(prefix));

test("map doctor reads the deploy block with infra.json and reports no devops gap when every reference resolves", () => {
  const ws = workspace();
  writeProfile(ws);
  const out = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.equal(out.status, 0, out.stdout);
  assert.deepEqual(lines(out, "gap devops"), [], out.stdout);
  assert.match(out.stdout, /^READY$/m, out.stdout);
  assert.match(out.stdout, /^ok deploy: 3 environments, 2 targets, 2 secret pairs; infra\.json resolves every reference$/m);
});

test("map doctor names devops gaps without blocking the other roles, and a secret in the deploy block fails", () => {
  const ws = workspace();
  writeProfile(ws, { infra: null });
  const missing = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.equal(missing.status, 0, missing.stdout);
  assert.match(missing.stdout, /^READY with gaps$/m);
  assert.match(missing.stdout, /^gap devops: NOT_READY: no infra\.json in the profile/m);
  writeProfile(ws, { infra: "{ not json" });
  const broken = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.match(broken.stdout, /^gap devops: NOT_READY: .*infra\.json is not valid JSON/m);
  const secret = clone(DEPLOY);
  secret.rollback = `token=${"z".repeat(24)}`;
  writeProfile(ws, { deploy: secret });
  const leaked = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.equal(leaked.status, 1);
  assert.match(leaked.stdout, /^fail secret deploy\.rollback: looks like a secret value; the map holds names and paths only$/m);
  assert.doesNotMatch(leaked.stdout, /zzzz/);
});

test("map doctor warns while a resolved tier is lower than the last one it accepted, until the user deletes the record", () => {
  const ws = workspace();
  writeProfile(ws);
  assert.equal(cli(MAP_CLI, ["doctor", ws.root], ws).status, 0);
  const record = join(ws.state, "deploy-tiers", "shop.json");
  assert.equal(JSON.parse(readFileSync(record, "utf8"))["environment prod"], "prod");
  const lowered = clone(DEPLOY);
  lowered.environments.prod.tier = "dev";
  delete lowered.environments.prod.hosts;
  writeProfile(ws, { deploy: lowered });
  for (let run = 0; run < 2; run += 1) {
    const out = cli(MAP_CLI, ["doctor", ws.root], ws);
    assert.match(out.stdout, new RegExp(`^warn deploy tiers: environment prod was prod, now dev; target shop-api main was prod, now dev; target shop-web prod was prod, now dev; profile shop_aws was prod, now staging; if this was intended, delete ${record.replaceAll("/", "\\/")} to accept the new tiers$`, "m"), out.stdout);
    assert.equal(JSON.parse(readFileSync(record, "utf8"))["environment prod"], "prod");
  }
  rmSync(record);
  const accepted = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.doesNotMatch(accepted.stdout, /deploy tiers/);
  assert.equal(JSON.parse(readFileSync(record, "utf8"))["environment prod"], "dev");
});

test("two project maps with one name fail map doctor and leave the infra inventory unread, so no environment resolves to either", async () => {
  const ws = workspace();
  writeProfile(ws);
  const twin = { ...BASE, paths: [join(ws.root, "elsewhere")], deploy: DEPLOY };
  writeFileSync(join(ws.profile, "projects", "shop-old.json"), `${JSON.stringify(twin, null, 2)}\n`);
  const out = cli(MAP_CLI, ["doctor", ws.root], ws);
  assert.equal(out.status, 1, out.stdout);
  assert.match(out.stdout, new RegExp(`^fail map name: 2 project maps are named ${BASE.name} \\(shop-old\\.json, shop\\.json\\); rename one, since <map>/<environment> and the tiers read the map by name$`, "m"), out.stdout);
  const { loadInventory } = await import("../lib/infra-classify.mjs");
  const { resolveEnvironment } = await import("../lib/infra-run-env.mjs");
  const inventory = loadInventory(ws.profile);
  assert.match(inventory.error ?? "", new RegExp(`2 project maps are named ${BASE.name}`));
  assert.match(resolveEnvironment(inventory, `${BASE.name}/dev`).refusal, /the inventory could not be read \(2 project maps are named/);
});

test("map doctor lists infra entries no map uses", () => {
  const ws = workspace();
  const infra = { ...clone(INFRA), pass: { root: ws.pass }, ssh: { ...INFRA.ssh, "old-box": { tier: "prod" } } };
  writeProfile(ws, { infra });
  assert.match(cli(MAP_CLI, ["doctor", ws.root], ws).stdout, /^warn infra unused: ssh old-box; no map refers to it$/m);
});

test("explain lists the deploy keys with their meaning and value", () => {
  const ws = workspace();
  writeProfile(ws);
  const out = cli(MAP_CLI, ["explain"], ws);
  assert.equal(out.status, 0, out.stderr);
  const line = (key) => out.stdout.split("\n").find((text) => text.startsWith(`${key}: `)) ?? `${key} is not listed`;
  assert.ok(line("deploy.release_model").endsWith(` = ${JSON.stringify(DEPLOY.release_model)}`), line("deploy.release_model"));
  for (const key of ["deploy.environments.<key>.tier", "deploy.environments.<key>.approval", "deploy.environments.<key>.allowed_hours", "deploy.environments.<key>.freeze", "deploy.targets[].kind", "deploy.targets[].envs", "deploy.secrets[].source", "deploy.secrets[].sync", "deploy.health[].url", "deploy.rollback", "deploy.gotchas", "deploy.owner"]) assert.notEqual(line(key), `${key} is not listed`, key);
  assert.equal(cli(MAP_CLI, ["explain", "deploy.owner"], ws).stdout, `deploy.owner: who owns each part of the release, keyed by area = ${JSON.stringify(DEPLOY.owner)}\n`);
});

test("schema infra prints the shipped infra schema, and init-schema copies it into the profile, where it is not an override", () => {
  const ws = workspace();
  writeProfile(ws);
  assert.equal(cli(MAP_CLI, ["schema", "infra"], ws).stdout, readFileSync(SHIPPED_INFRA, "utf8"));
  const init = cli(MAP_CLI, ["init-schema"], ws);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(readFileSync(join(ws.profile, "infra.schema.json"), "utf8"), readFileSync(SHIPPED_INFRA, "utf8"));
  assert.ok(existsSync(join(ws.profile, "projects", "project-map.schema.json")));
  const doctor = cli(PROFILE_CLI, ["doctor"], ws);
  assert.match(doctor.stdout, /^overrides: none$/m, doctor.stdout);
  assert.match(doctor.stdout, /^ok infra: .*infra\.json: 1 jenkins, 2 ssh, 1 aws, pass store set$/m, doctor.stdout);
  assert.match(doctor.stdout, /^ok infra schema copy: /m, doctor.stdout);
});

test("profile doctor fails a broken or invalid infra.json, warns on paths missing on this machine, and says when there is none", () => {
  const ws = workspace();
  writeProfile(ws, { infra: null });
  assert.match(cli(PROFILE_CLI, ["doctor"], ws).stdout, /^infra: none$/m);
  writeProfile(ws, { infra: "{ not json" });
  assert.match(cli(PROFILE_CLI, ["doctor"], ws).stdout, /^fail infra: .*infra\.json is not valid JSON/m);
  const invalid = { ...clone(INFRA), ssh: { "dev-box": { tier: "live" } } };
  writeProfile(ws, { infra: invalid });
  assert.match(cli(PROFILE_CLI, ["doctor"], ws).stdout, /^fail infra ssh\.dev-box\.tier: "live" is not one of prod, staging, dev$/m);
  writeProfile(ws, { infra: { ...clone(INFRA), pass: { root: join(ws.root, "no-pass") } } });
  const away = cli(PROFILE_CLI, ["doctor"], ws);
  assert.doesNotMatch(away.stdout, /^fail infra/m, away.stdout);
  assert.match(away.stdout, /^warn infra jenkins\.ci\.credentials_file: .*ci-credentials\.csv does not exist on this machine$/m);
  assert.match(away.stdout, /^warn infra pass\.root: .*no-pass does not exist on this machine$/m);
  assert.match(away.stdout, /^warn infra schema copy: .*infra\.schema\.json is missing; run `project-map\.mjs init-schema`/m);
});
