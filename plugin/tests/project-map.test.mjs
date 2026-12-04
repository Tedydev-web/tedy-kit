import "./test-isolation.mjs";
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkRepos, missingFields, parseMap, prdFiles, resolveMap } from "../lib/project-map.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const mapFile = (data) => `# Project map\n\nNotes for people.\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;

let dir;
before(() => {
  dir = tempDir("tedy-maps-");
  writeFileSync(join(dir, "alpha.md"), mapFile({ name: "alpha", paths: ["/w/acme"], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "vi" } }));
  writeFileSync(join(dir, "alpha-fe.md"), mapFile({ name: "alpha-fe", paths: ["/w/acme/acme-shop-fe"], repos: [{ path: ".", role: "FE" }], language: { pr_review: "vi" } }));
  writeFileSync(join(dir, "_schema.md"), "# schema, not a map\n");
});

test("parseMap reads the single json block and reports a broken one loudly", () => {
  assert.equal(parseMap(mapFile({ name: "x" })).name, "x");
  assert.throws(() => parseMap("# no block"), /no ```json block/);
  assert.throws(() => parseMap("```json\n{ name: x }\n```"), /JSON/);
});

test("resolveMap picks the longest path prefix and respects directory boundaries", () => {
  assert.equal(resolveMap("/w/acme/acme-shop-be/src", dir).map.name, "alpha");
  assert.equal(resolveMap("/w/acme/acme-shop-fe/apps", dir).map.name, "alpha-fe");
  assert.equal(resolveMap("/w/acme", dir).map.name, "alpha");
  assert.equal(resolveMap("/w/acme-other", dir), null);
  assert.equal(resolveMap("/elsewhere", dir), null);
});

test("missingFields separates required gaps from optional ones", () => {
  assert.deepEqual(missingFields({ name: "a", paths: ["/w"], repos: [{ path: ".", role: "FE" }], language: { pr_review: "vi" } }).required, []);
  const gaps = missingFields({ name: "a", paths: [], repos: [{ path: "." }] });
  assert.deepEqual(gaps.required, ["paths", "repos[0].role", "language.pr_review"]);
  assert.ok(gaps.optional.includes("prd"));
  assert.equal(missingFields({ prd: { files: ["docs/prd/a.md"] } }).optional.includes("prd"), false);
});

test("prd: false and figma: false record a project without them, so neither is reported unset", () => {
  const gaps = missingFields({ name: "a", paths: ["/w"], repos: [{ path: ".", role: "engine" }], language: { pr_review: "en" }, prd: false, figma: false });
  assert.deepEqual(gaps.required, []);
  assert.deepEqual(gaps.optional, ["tracker.type"]);
  assert.deepEqual(missingFields({ name: "a", paths: ["/w"], repos: [{ path: ".", role: "engine" }], language: { pr_review: "en" }, prd: false, figma: false, tracker: false }).optional, []);
});

test("a prd.files directory stands for every markdown file under it, in path order", () => {
  const root = tempDir("tedy-prd-files-");
  mkdirSync(join(root, "research", "docs", "adr", "old"), { recursive: true });
  writeFileSync(join(root, "research", "docs", "adr", "0002-b.md"), "B");
  writeFileSync(join(root, "research", "docs", "adr", "0001-a.md"), "A");
  writeFileSync(join(root, "research", "docs", "adr", "old", "0000-z.md"), "Z");
  writeFileSync(join(root, "research", "docs", "adr", "notes.txt"), "no");
  writeFileSync(join(root, "research", "docs", "system-architecture.md"), "S");
  const map = { paths: [root], prd: { files: ["research/docs/adr", "research/docs/system-architecture.md"] } };
  assert.deepEqual(prdFiles(map).map((file) => file.slice(root.length + 1)), [
    "research/docs/adr/0001-a.md",
    "research/docs/adr/0002-b.md",
    "research/docs/adr/old/0000-z.md",
    "research/docs/system-architecture.md",
  ]);
  assert.deepEqual(prdFiles({ paths: [root], prd: false }), []);
  assert.throws(() => prdFiles({ paths: [root], prd: { files: ["research/missing"] } }), /research\/missing/);
});

test("checkRepos reports a missing directory and a missing integration branch", () => {
  const root = tempDir("tedy-ws-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, join(root, "fe")], { stdio: "ignore" });
  execFileSync("git", ["-C", join(root, "fe"), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
  execFileSync("git", ["-C", join(root, "fe"), "push", "-q", "origin", "main"], { stdio: "ignore" });
  mkdirSync(join(root, "plain"));
  const results = checkRepos({ paths: [root], repos: [{ path: "fe", role: "FE", branch: "main" }, { path: "fe", role: "FE", branch: "dev" }, { path: "plain", role: "BE" }, { path: "gone", role: "BE" }] });
  assert.deepEqual(results.map((result) => result.status), ["ok", "fail", "fail", "fail"]);
  assert.match(results[1].detail, /origin\/dev/);
  assert.match(results[2].detail, /not a git repository/);
  assert.match(results[3].detail, /does not exist/);
});

test("maps are read from the profile's projects folder, and a miss names that folder", () => {
  const profile = tempDir("tedy-maps-profile-");
  const env = { ...process.env, TEDY_PROFILE_DIR: profile };
  const printed = spawnSync(process.execPath, ["--input-type=module", "-e", "import { PROJECTS_DIR } from '../lib/project-map.mjs'; console.log(PROJECTS_DIR);"], { encoding: "utf8", env, cwd: new URL(".", import.meta.url).pathname });
  assert.equal(printed.stdout.trim(), join(profile, "projects"));
  const missing = spawnSync(process.execPath, [new URL("../lib/project-map.mjs", import.meta.url).pathname, "resolve", "/elsewhere"], { encoding: "utf8", env });
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout.trim(), `no project map in ${join(profile, "projects")} covers /elsewhere; run /tedy:setup`);
});

test("a map path written with a trailing slash still covers the project root itself", () => {
  const profile = tempDir("tedy-maps-slash-");
  mkdirSync(join(profile, "projects"));
  const root = tempDir("tedy-maps-root-");
  writeFileSync(join(profile, "projects", "x.md"), `# x\n\n\`\`\`json\n${JSON.stringify({ name: "x", paths: [`${root}/`] })}\n\`\`\`\n`);
  assert.equal(resolveMap(root, join(profile, "projects"))?.map.name, "x");
});

test("doctor names the sessions and jobs keys an older kit used as ignored in one warn line, and stays READY", () => {
  const root = tempDir("tedy-maps-doctor-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, join(root, "fe")], { stdio: "ignore" });
  execFileSync("git", ["-C", join(root, "fe"), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
  execFileSync("git", ["-C", join(root, "fe"), "push", "-q", "origin", "main"], { stdio: "ignore" });
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const offline = join(root, "offline-doc-export.mjs");
  writeFileSync(offline, 'globalThis.fetch = async (input) => (new URL(input).host === "docs.google.com" ? new Response("", { status: 200 }) : Promise.reject(new Error(`no network in this test: ${input}`)));\n');
  const doctor = (extra) => {
    const profile = tempDir("tedy-maps-doctor-profile-");
    mkdirSync(join(profile, "projects"));
    writeFileSync(join(profile, "projects", "shop.md"), mapFile({ name: "shop", paths: [root], repos: [{ path: "fe", role: "FE", branch: "main" }], language: { pr_review: "en" }, prd: { doc: "d" }, figma: { file: "f" }, ...extra }));
    return spawnSync(process.execPath, [new URL("../lib/project-map.mjs", import.meta.url).pathname, "doctor", root], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: profile, NODE_OPTIONS: `--import=${offline}` } });
  };
  const legacy = doctor({ sessions: [{ name: "PM - Shop", role: "pm" }], jobs: true });
  assert.equal(legacy.status, 0, legacy.stdout);
  assert.match(legacy.stdout, /^READY with gaps$/m);
  assert.deepEqual(legacy.stdout.split("\n").filter((line) => line.startsWith("gap ")).map((line) => line.split(":")[0]), ["gap devops"]);
  assert.deepEqual(legacy.stdout.split("\n").filter((line) => /sessions|jobs/.test(line)), ["warn obsolete fields: sessions, jobs are ignored: each role skill runs inline in the session the user types into; remove them with /tedy:setup update"]);
  assert.match(doctor({ jobs: false }).stdout, /^warn obsolete fields: jobs is ignored: /m);
  const current = doctor({});
  assert.equal(current.status, 0, current.stdout);
  assert.doesNotMatch(current.stdout, /obsolete/);
});
