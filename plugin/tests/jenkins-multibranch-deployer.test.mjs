import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFile, execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DEPLOYERS } from "../lib/deployers.mjs";
import { deployGaps } from "../lib/deploy-inventory.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { classifyArgv } from "../lib/infra-classify.mjs";
import { repoKey } from "../deployers/jenkins-rest-client.mjs";
import { FAKE_TOKEN, FAKE_USER, fakeCredentials, startFakeJenkins } from "./fake-jenkins-server-for-tests.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";
import { BASE, clone } from "./deploy-inventory-fixtures-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(HERE, "../scripts/infra-run.mjs");
const FAKE = join(HERE, "fake-infra-bin-for-tests.mjs");
const LIVE = "fedcba98".repeat(5);
const SHARED = "https://ci-bot:lib-pa@ss@git.example.com/shop/pipeline-library.git";
const runAsync = promisify(execFile);
const pack = DEPLOYERS["jenkins-multibranch"];

const multibranch = (extra = {}) => ({ name: "shop-api", repo: "api", kind: "jenkins-multibranch", jenkins: "infra:ci", job: "Shop/api", confirm_param: "DEPLOY", envs: { dev: "dev", main: "prod" }, ...extra });

function inventoryWith(target) {
  const inventory = infraInventory();
  inventory.maps[0].deploy.targets = [target];
  inventory.maps[0].deploy.secrets = [{ target: "shop-api", env: "dev", source: "pass:projects/shop-api/.env.dev.pass.gpg", sync: "jenkins-credential:shop-api-env-dev" }];
  return inventory;
}

async function workspace(builds) {
  const root = tempDir("tedy-multibranch-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const name of ["aws", "jenkins", "pass"]) {
    writeFileSync(join(bin, name), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } }).trim();
  const remote = join(root, "remote.git");
  git("init", "-q", "--bare", remote);
  git("init", "-q", "api");
  git("-C", "api", "commit", "-q", "--allow-empty", "-m", "first");
  git("-C", "api", "remote", "add", "origin", remote);
  git("-C", "api", "push", "-q", "origin", "HEAD:refs/heads/dev", "HEAD:refs/heads/main", "HEAD:refs/heads/release");
  const push = (message) => {
    git("-C", "api", "commit", "-q", "--allow-empty", "-m", message);
    git("-C", "api", "push", "-q", "origin", "HEAD:refs/heads/dev");
    return git("-C", "api", "rev-parse", "HEAD");
  };
  const jenkins = await startFakeJenkins({ builds: builds(`file://${remote}/`), credentials: [fakeCredentials({ folder: "Shop/api" })], queueWaits: 0 });
  const credentials = join(root, "ci-credentials.csv");
  writeFileSync(credentials, `User Name,API Token\n${FAKE_USER},${FAKE_TOKEN}\n`, { mode: 0o600 });
  const profile = join(root, "profile");
  const setInventory = (inventory, url = jenkins.url) => {
    inventory.maps[0].paths = [root];
    inventory.infra.jenkins.ci = { url, credentials_file: credentials };
    inventory.infra.pass.root = join(root, "store");
    writeInfraProfile(profile, inventory);
  };
  setInventory(inventoryWith(multibranch()));
  const log = join(root, "fake.jsonl");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(root, "state"), FAKE_LOG: log };
  const run = async (args) => {
    try {
      const { stdout, stderr } = await runAsync(process.execPath, [RUNNER, ...args], { env, encoding: "utf8", timeout: 30_000 });
      return { status: 0, stdout, stderr };
    } catch (error) {
      return { status: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
    }
  };
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  const previewOf = (result) => result.stdout.match(/^preview: ([0-9a-f]{16})$/m)?.[1];
  return { jenkins, run, calls, previewOf, push, setInventory, remote, head: () => git("-C", "api", "rev-parse", "HEAD") };
}

test("repoKey reads https, scp-like ssh, ssh:// and file URLs of one repository as the same key", () => {
  const key = "git.example.com/shop/api";
  for (const url of ["https://git.example.com/Shop/API.git", "https://ci-bot@git.example.com/shop/api/", "git@git.example.com:shop/api.git", "ssh://git@git.example.com/shop/api.git", "ssh://git@git.example.com:2222/shop/api.git", " https://git.example.com/shop/api \n"]) assert.equal(repoKey(url), key, url);
  for (const url of ["git@git.example.com:1shop/api.git", "https://git.example.com/1shop/api.git", "ssh://git@git.example.com:22/1shop/api"]) assert.equal(repoKey(url), "git.example.com/1shop/api", url);
  assert.equal(repoKey("file:///srv/git/api.git/"), "/srv/git/api");
  assert.equal(repoKey("/srv/git/api.git"), "/srv/git/api");
  for (const url of ["https://ci-bot:pa@ss@git.example.com/shop/api.git", "https://ci-bot:p%40ss@git.example.com/shop/api", "ci@bot@git.example.com:shop/api.git"]) assert.equal(repoKey(url), key, url);
  assert.equal(repoKey("https://git example.com/shop/api"), null);
  assert.notEqual(repoKey("https://git.example.com/shop/api-web.git"), key);
});

test("a multibranch target needs only its Jenkins server and job, and one without its job is a devops gap", () => {
  const store = tempDir("tedy-pass-");
  mkdirSync(join(store, "projects/shop-api"), { recursive: true });
  writeFileSync(join(store, "projects/shop-api/.env.dev.pass.gpg"), "");
  const inventory = inventoryWith(multibranch());
  const { deploy } = inventory.maps[0];
  const infra = { ...inventory.infra, pass: { root: store } };
  const devops = (map) => deployGaps(map, infra).filter((gap) => gap.role === "devops").map((gap) => `${gap.ready}: ${gap.detail}`);
  assert.deepEqual(validateMap({ ...BASE, deploy }), []);
  assert.deepEqual(devops({ ...BASE, deploy }), []);
  const unnamed = clone(deploy);
  delete unnamed.targets[0].job;
  assert.ok(devops({ ...BASE, deploy: unnamed }).some((line) => line.startsWith("false: ") && line.includes("deploy.targets[0]") && line.includes("job")), devops({ ...BASE, deploy: unnamed }).join("\n"));
});

test("the trigger builds the branch job with the map's select parameters and classifies back to a deploy of that target and branch with no SHA", () => {
  const target = multibranch({ select: { PROJECT: "shop" } });
  const inventory = inventoryWith(target);
  for (const value of Object.keys(target.envs)) {
    const argv = pack.trigger({ target, value, sha: LIVE });
    assert.deepEqual(argv, ["jenkins", "build", `Shop/api/${value}`, "-p", "PROJECT=shop"]);
    const found = classifyArgv(argv, inventory);
    assert.equal(found.deploy, true, argv.join(" "));
    assert.equal(found.cls, "P", argv.join(" "));
    assert.deepEqual(found.deployTarget, { kind: "jenkins-multibranch", map: "shop", target: "shop-api", env: value }, argv.join(" "));
  }
  assert.equal(classifyArgv(["jenkins", "build", "Shop/api/dev"], inventory).tier, "dev");
  assert.equal(classifyArgv(["jenkins", "build", "Shop/api/main"], inventory).tier, "prod");
  assert.equal(classifyArgv(["jenkins", "build", "Shop/api/release"], inventory).tier, "prod");
  assert.equal(classifyArgv(["jenkins", "build", "Shop/api"], inventory).tier, "prod");
});

test("an exact job match wins over a multibranch root that prefixes it, and a promote job is never read as a branch", () => {
  const inventory = inventoryWith(multibranch({ job: "Shop" }));
  inventory.maps[0].deploy.targets.push({ name: "shop-promote", repo: "api", kind: "jenkins-promote", jenkins: "infra:ci", job: "Shop/api-promote", env_param: "PROMOTE_TO", sha_param: "IMAGE_TAG", envs: { dev: "dev" } });
  const promote = classifyArgv(["jenkins", "build", "Shop/api-promote", "-p", "PROMOTE_TO=dev", "-p", `IMAGE_TAG=${LIVE}`], inventory);
  assert.deepEqual(promote.deployTarget, { kind: "jenkins-promote", map: "shop", target: "shop-promote", env: "dev", sha: LIVE });
  const branch = classifyArgv(["jenkins", "build", "Shop/dev"], inventory);
  assert.deepEqual(branch.deployTarget, { kind: "jenkins-multibranch", map: "shop", target: "shop-api", env: "dev" });
  const promoteOnly = inventoryWith({ name: "shop-promote", repo: "api", kind: "jenkins-promote", jenkins: "infra:ci", job: "Shop/api", env_param: "PROMOTE_TO", sha_param: "IMAGE_TAG", envs: { dev: "dev" } });
  assert.equal(classifyArgv(["jenkins", "build", "Shop/api/dev"], promoteOnly).deployTarget, undefined);
});

test("a multibranch deploy previews the branch head as the SHA it deploys, reads the live SHA from the last build's revision of the repository, and runs only that head", async () => {
  const ws = await workspace((remote) => ({ "Shop/api/dev": [{ number: 6, result: "FAILURE", revisions: [{ sha: "1".repeat(40), remotes: [remote] }] }, { number: 5, result: "SUCCESS", revisions: [{ sha: "2".repeat(40), remotes: [SHARED] }, { sha: LIVE, remotes: [remote] }] }], "Shop/apix": [{ number: 1, result: "SUCCESS", revisions: [{ sha: LIVE, remotes: [remote] }] }] }));
  try {
    const head = ws.head();
    const build = ["--", "jenkins", "build", "Shop/api/dev"];
    assert.match((await ws.run(["preview", "shop/dev", ...build])).stderr, /a deploy needs --sha/);
    const preview = await ws.run(["preview", "shop/dev", "--sha", head, ...build]);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, new RegExp(`^live: ${LIVE}\\nto deploy: ${head}\\nbranch head: ${head}$`, "m"));
    const ran = await ws.run(["run", "shop/dev", "--sha", head, "--preview", ws.previewOf(preview), ...build]);
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stdout, "Started Shop/api/dev #42\n");
    const posts = ws.jenkins.requests.filter((request) => request.method === "POST");
    assert.deepEqual(posts.map((request) => [request.path, request.body]), [["/job/Shop/job/api/job/dev/buildWithParameters", ""]]);
    const other = "b".repeat(40);
    const wrong = ws.previewOf(await ws.run(["preview", "shop/dev", "--sha", other, ...build]));
    assert.match((await ws.run(["run", "shop/dev", "--sha", other, "--preview", wrong, ...build])).stderr, new RegExp(`the command deploys ${head}, not --sha ${other}`));
    const before = ws.previewOf(await ws.run(["preview", "shop/dev", "--sha", head, ...build]));
    const moved = ws.push("second");
    const stale = await ws.run(["run", "shop/dev", "--sha", head, "--preview", before, ...build]);
    assert.equal(stale.status, 3);
    assert.match(stale.stderr, new RegExp(`the preview changed since ${before}`));
    assert.notEqual(moved, head);
    const key = repoKey(`file://${ws.remote}`);
    const read = await ws.run(["read", "shop/dev", "--sha", LIVE, "--", "jenkins", "last-build", "Shop/api/dev"]);
    assert.equal(read.status, 0, read.stderr);
    assert.ok(read.stdout.includes(`\nrevision ${LIVE} ${key}\n`), read.stdout);
    assert.ok(read.stdout.includes("\nrevision *** git.example.com/shop/pipeline-library\n"), read.stdout);
    assert.ok(read.stdout.includes("\nrevision matches --sha\n"), read.stdout);
    for (const form of ["lib-pa", "ss@", "ci-bot"]) assert.ok(!read.stdout.includes(form), form);
    const other40 = "c".repeat(40);
    const differs = await ws.run(["read", "shop/dev", "--sha", other40, "--", "jenkins", "last-build", "Shop/api/dev"]);
    assert.equal(differs.status, 0, differs.stderr);
    assert.ok(differs.stdout.includes(`\nrevision *** ${key}\nrevision differs from --sha\n`), differs.stdout);
    const blind = await ws.run(["read", "shop/dev", "--", "jenkins", "last-build", "Shop/api/dev"]);
    assert.ok(blind.stdout.includes(`\nrevision *** ${key}\n`), blind.stdout);
    assert.doesNotMatch(blind.stdout, /--sha/);
    const single = await ws.run(["read", "shop/dev", "--sha", LIVE, "--", "jenkins", "last-build", "Shop/apix"]);
    assert.equal(single.status, 0, single.stderr);
    assert.doesNotMatch(single.stdout, /--sha/);
    assert.deepEqual(ws.calls().filter((call) => call.bin === "jenkins"), []);
    assert.equal(ws.jenkins.requests.filter((request) => request.method === "POST").length, 1);
  } finally {
    await ws.jenkins.close();
  }
});

test("a multibranch preview fails loudly when the last build records no revision of the repository or more than one, and shows none before the first build", async () => {
  const ws = await workspace((remote) => ({ "Shop/api/dev": [{ number: 3, result: "SUCCESS", revisions: [{ sha: "3".repeat(40), remotes: [SHARED] }] }], "Shop/api/main": [{ number: 2, result: "SUCCESS", parameters: { DEPLOY: true }, revisions: [{ sha: "4".repeat(40), remotes: [remote] }, { sha: "5".repeat(40), remotes: [remote] }] }] }));
  try {
    const head = ws.head();
    const none = await ws.run(["preview", "shop/dev", "--sha", head, "--", "jenkins", "build", "Shop/api/dev"]);
    assert.equal(none.status, 3);
    assert.match(none.stderr, /preview failed: build #3 of Shop\/api\/dev records no revision of .*remote, so its live SHA is unknown/);
    const many = await ws.run(["preview", "shop/prod", "--sha", head, "--", "jenkins", "build", "Shop/api/main", "-p", "DEPLOY=true"]);
    assert.equal(many.status, 3);
    assert.match(many.stderr, /preview failed: build #2 of Shop\/api\/main records 2 revisions of .*remote, so its live SHA is unknown/);
    const unconfirmed = await ws.run(["preview", "shop/prod", "--sha", head, "--", "jenkins", "build", "Shop/api/main"]);
    assert.match(unconfirmed.stderr, /refused: a prod deploy of shop-api must set the job parameter DEPLOY; nothing ran/);
    const unmapped = await ws.run(["preview", "shop/dev", "--sha", head, "--", "jenkins", "build", "Shop/api/main", "-p", "DEPLOY=true"]);
    assert.match(unmapped.stderr, /preview failed: the build deploys shop-api with main, which is not a target of shop\/dev/);
    const fresh = await startFakeJenkins({ builds: { "Shop/fresh/dev": [] } });
    try {
      ws.setInventory(inventoryWith(multibranch({ job: "Shop/fresh" })), fresh.url);
      const first = await ws.run(["preview", "shop/dev", "--sha", head, "--", "jenkins", "build", "Shop/fresh/dev"]);
      assert.equal(first.status, 0, first.stderr);
      assert.match(first.stdout, new RegExp(`^live: none\\nto deploy: ${head}\\nbranch head: ${head}$`, "m"));
    } finally {
      await fresh.close();
    }
    assert.equal(ws.jenkins.requests.filter((request) => request.method === "POST").length, 0);
  } finally {
    await ws.jenkins.close();
  }
});

test("the live SHA on dev is the newest successful build whatever its deploy switch says, and on prod the newest successful build with the confirm parameter true", async () => {
  const built = "6".repeat(40);
  const deployed = "7".repeat(40);
  const ws = await workspace((remote) => {
    const pair = () => [{ number: 9, result: "SUCCESS", parameters: { DEPLOY: false }, revisions: [{ sha: built, remotes: [remote] }] }, { number: 8, result: "SUCCESS", parameters: { DEPLOY: true }, revisions: [{ sha: deployed, remotes: [remote] }] }];
    return { "Shop/api/dev": pair(), "Shop/api/main": pair(), "Shop/api/release": [{ number: 4, result: "SUCCESS", parameters: { DEPLOY: false }, revisions: [{ sha: built, remotes: [remote] }] }] };
  });
  try {
    const head = ws.head();
    const dev = await ws.run(["preview", "shop/dev", "--sha", head, "--", "jenkins", "build", "Shop/api/dev"]);
    assert.equal(dev.status, 0, dev.stderr);
    assert.match(dev.stdout, new RegExp(`^live: ${built}$`, "m"));
    const prod = await ws.run(["preview", "shop/prod", "--sha", head, "--", "jenkins", "build", "Shop/api/main", "-p", "DEPLOY=true"]);
    assert.equal(prod.status, 0, prod.stderr);
    assert.match(prod.stdout, new RegExp(`^live: ${deployed}$`, "m"));
    ws.setInventory(inventoryWith(multibranch({ envs: { dev: "dev", release: "prod" } })));
    const never = await ws.run(["preview", "shop/prod", "--sha", head, "--", "jenkins", "build", "Shop/api/release", "-p", "DEPLOY=true"]);
    assert.equal(never.status, 0, never.stderr);
    assert.match(never.stdout, /^live: none$/m);
    ws.setInventory(inventoryWith(multibranch({ confirm_param: undefined })));
    const unconfirmed = await ws.run(["preview", "shop/prod", "--sha", head, "--", "jenkins", "build", "Shop/api/main"]);
    assert.equal(unconfirmed.status, 0, unconfirmed.stderr);
    assert.match(unconfirmed.stdout, new RegExp(`^live: ${built}$`, "m"));
    const reads = ws.jenkins.requests.filter((request) => request.method === "GET" && request.path.startsWith("/job/")).map((request) => request.path);
    assert.deepEqual(reads, ["/job/Shop/job/api/job/dev/api/json", "/job/Shop/job/api/job/main/api/json", "/job/Shop/job/api/job/release/api/json", "/job/Shop/job/api/job/main/api/json"]);
    assert.equal(ws.jenkins.requests.filter((request) => request.method === "POST").length, 0);
  } finally {
    await ws.jenkins.close();
  }
});

test("a multibranch map syncs its secret file through the shared Jenkins client, only to a credential the map pairs with a pass entry", async () => {
  const ws = await workspace(() => ({}));
  try {
    const preview = await ws.run(["preview", "shop/dev", "--", "jenkins", "update-secret-file", "shop-api-env-dev"]);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /^class: P,/m);
    const unmapped = await ws.run(["preview", "shop/dev", "--", "jenkins", "update-secret-file", "shop-api-env-main"]);
    assert.equal(unmapped.status, 3);
    assert.match(unmapped.stderr, /refused: shop\/dev maps no pass entry to jenkins-credential:shop-api-env-main/);
    const ran = await ws.run(["run", "shop/dev", "--preview", ws.previewOf(preview), "--", "jenkins", "update-secret-file", "shop-api-env-dev"]);
    assert.equal(ran.status, 0, ran.stderr);
    assert.match(ran.stdout, /^updated secret file credential shop-api-env-dev \(\.env\)$/m);
    assert.deepEqual(ws.jenkins.requests.filter((request) => request.method === "POST").map((request) => request.path), ["/job/Shop/job/api/credentials/store/folder/domain/_/credential/shop-api-env-dev/config.xml"]);
    assert.equal(ws.jenkins.store.get("Shop/api\nshop-api-env-dev").bytes, "DB_PASSWORD=fake-s3cr3t-value\nTOKEN=fake-token-789");
    assert.ok(!`${ran.stdout}${ran.stderr}`.includes("fake-s3cr3t-value"));
  } finally {
    await ws.jenkins.close();
  }
});
