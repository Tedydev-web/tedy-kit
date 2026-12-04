import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { jsonSchema, validateMap } from "../lib/project-map-schema.mjs";
import { loadMaps, migrateMap, SCHEMA_FILE } from "../lib/project-map-files.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SCRIPT = new URL("../lib/project-map.mjs", import.meta.url).pathname;
const PROFILE_SCRIPT = new URL("../lib/profile.mjs", import.meta.url).pathname;
const SHIPPED = new URL(`../shared/${SCHEMA_FILE}`, import.meta.url).pathname;
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const mdMap = (data, note = "# Shop\n\nShop only; written by setup.\n") => `${note}\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;

function workspace() {
  const root = tempDir("tedy-json-ws-");
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  execFileSync("git", ["clone", "-q", remote, join(root, "fe")], { stdio: "ignore" });
  git(join(root, "fe"), "commit", "-q", "--allow-empty", "-m", "init");
  git(join(root, "fe"), "push", "-q", "origin", "main");
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const map = { name: "shop", paths: [root], repos: [{ path: "fe", role: "FE", branch: "main" }], language: { pr_review: "en" }, prd: false, figma: false, tracker: false };
  return { root, bin, map };
}

function profileWith(files) {
  const profile = tempDir("tedy-json-profile-");
  mkdirSync(join(profile, "projects"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(profile, "projects", name), text);
  return profile;
}

const cli = (args, profile, { bin, cwd } = {}) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", cwd, env: { ...process.env, PATH: bin ? `${bin}:${process.env.PATH}` : process.env.PATH, TEDY_PROFILE_DIR: profile } });

test("the shipped JSON Schema is generated from the schema object doctor checks, so the two cannot drift", () => {
  assert.equal(readFileSync(SHIPPED, "utf8"), `${JSON.stringify(jsonSchema(), null, 2)}\n`, "regenerate it: node plugin/scripts/project-map.mjs schema, written to plugin/shared/project-map.schema.json");
  const schema = jsonSchema();
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.deepEqual(schema.required, ["name", "paths", "repos", "language"]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.language.required, ["pr_review"]);
  assert.deepEqual(schema.properties.language.properties.tracker.enum, ["vi", "en"]);
  assert.deepEqual(schema.properties.prd.anyOf[1], { const: false });
  assert.deepEqual(schema.properties.repos.items.required, ["path", "role"]);
  assert.equal(schema.properties.sessions.deprecated, true);
  assert.equal(schema.properties.tracker.anyOf[0].properties.flow.additionalProperties.properties.merged.anyOf.length, 2);
});

test("$schema and description are map keys, and a map missing paths, repos or language fails the schema check", () => {
  const map = { $schema: "./project-map.schema.json", version: 1, name: "shop", description: "Shop only.", paths: ["/w"], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" } };
  assert.deepEqual(validateMap(map), []);
  const { paths, repos, language, ...bare } = map;
  assert.deepEqual(validateMap(bare).map((finding) => [finding.status, finding.path]), [["fail", "paths"], ["fail", "repos"], ["fail", "language"]]);
  assert.deepEqual(validateMap({ ...map, language: {} }).map((finding) => finding.path), ["language.pr_review"]);
});

test("loadMaps reads .json maps, skips the schema copy, keeps a legacy .md, and lets the .json win over a .md of the same name", () => {
  const dir = join(profileWith({
    "a.json": JSON.stringify({ name: "a" }),
    "b.md": mdMap({ name: "b" }),
    "c.json": JSON.stringify({ name: "c-json" }),
    "c.md": mdMap({ name: "c-md" }),
    [SCHEMA_FILE]: "{}",
    "_draft.json": "{",
  }), "projects");
  const maps = loadMaps(dir).map((entry) => [entry.map.name, entry.format, entry.shadows?.endsWith("c.md") ?? false]);
  assert.deepEqual(maps.sort(), [["a", "json", false], ["b", "md", false], ["c-json", "json", true]]);
});

test("a map that does not parse names its file", () => {
  const dir = join(profileWith({ "a.json": "{ \"name\": \"a\", }" }), "projects");
  assert.throws(() => loadMaps(dir), (error) => error.message.startsWith(join(dir, "a.json")) && /not valid JSON/.test(error.message));
  const md = join(profileWith({ "b.md": "# no block\n" }), "projects");
  assert.throws(() => loadMaps(md), (error) => error.message.startsWith(join(md, "b.md")) && /no ```json block/.test(error.message));
});

test("doctor reads a JSON map, warns until the schema copy is in the profile, and init-schema copies it", () => {
  const ws = workspace();
  const profile = profileWith({ "shop.json": JSON.stringify({ $schema: "./project-map.schema.json", version: 1, ...ws.map }) });
  const before = cli(["doctor", ws.root], profile, ws);
  assert.equal(before.status, 0, before.stdout + before.stderr);
  assert.match(before.stdout, new RegExp(`^ok map: ${join(profile, "projects", "shop.json")}$`, "m"));
  assert.match(before.stdout, /^warn schema copy: .*project-map\.schema\.json is missing; run `project-map\.mjs init-schema` so editors check the map$/m);
  const init = cli(["init-schema"], profile);
  assert.equal(init.status, 0, init.stderr);
  assert.equal(readFileSync(join(profile, "projects", SCHEMA_FILE), "utf8"), readFileSync(SHIPPED, "utf8"));
  assert.match(cli(["init-schema"], profile).stdout, /already current/);
  assert.match(cli(["doctor", ws.root], profile, ws).stdout, /^ok schema copy: /m);
  writeFileSync(join(profile, "projects", SCHEMA_FILE), "{}\n");
  assert.match(cli(["doctor", ws.root], profile, ws).stdout, /^warn schema copy: .*differs from the kit's; run `project-map\.mjs init-schema`$/m);
  assert.match(cli(["resolve", ws.root], profile).stdout.trim(), /shop\.json$/);
});

test("doctor says a .md map is the legacy format, and warns when a .json shadows a .md", () => {
  const ws = workspace();
  const legacy = cli(["doctor", ws.root], profileWith({ "shop.md": mdMap(ws.map) }), ws);
  assert.equal(legacy.status, 0, legacy.stdout);
  assert.match(legacy.stdout, /^warn map format: legacy format; run `project-map\.mjs migrate shop`$/m);
  const both = cli(["doctor", ws.root], profileWith({ "shop.md": mdMap(ws.map), "shop.json": JSON.stringify({ $schema: "./project-map.schema.json", ...ws.map }), [SCHEMA_FILE]: readFileSync(SHIPPED, "utf8") }), ws);
  assert.match(both.stdout, /^warn map format: shop\.md is ignored because shop\.json exists; delete shop\.md once the JSON is right$/m);
  const noRef = cli(["doctor", ws.root], profileWith({ "shop.json": JSON.stringify(ws.map) }), ws);
  assert.match(noRef.stdout, /^warn map format: no "\$schema": "\.\/project-map\.schema\.json", so editors do not check this map$/m);
});

test("doctor fails and names the file when a hand-edited JSON map does not parse", () => {
  const ws = workspace();
  const profile = profileWith({ "shop.json": "{ \"name\": \"shop\",\n}" });
  const doctor = cli(["doctor", ws.root], profile, ws);
  assert.equal(doctor.status, 1);
  assert.match(doctor.stdout, /^NOT_READY$/m);
  assert.ok(doctor.stdout.includes(`fail map: ${join(profile, "projects", "shop.json")}: not valid JSON`), doctor.stdout);
});

test("migrate writes <name>.json from the .md with $schema, version and the prose as description, keeps the .md, and never overwrites", () => {
  const ws = workspace();
  const profile = profileWith({ "shop.md": mdMap(ws.map) });
  const dir = join(profile, "projects");
  const result = cli(["migrate", "shop"], profile);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /wrote .*shop\.json; .*shop\.md is left for you to delete/);
  const written = readFileSync(join(dir, "shop.json"), "utf8");
  const map = JSON.parse(written);
  assert.deepEqual(Object.keys(map).slice(0, 4), ["$schema", "version", "name", "description"]);
  assert.equal(map.$schema, "./project-map.schema.json");
  assert.equal(map.version, 1);
  assert.equal(map.description, "Shop\nShop only; written by setup.");
  assert.deepEqual(validateMap(map), []);
  assert.ok(existsSync(join(dir, "shop.md")));
  assert.ok(written.endsWith("}\n"));
  const again = cli(["migrate", "shop"], profile);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /shop\.json already exists; migrate never overwrites it/);
  assert.equal(readFileSync(join(dir, "shop.json"), "utf8"), written);
  assert.match(cli(["migrate", "nothing"], profile).stderr, /nothing\.md does not exist/);
  const kept = profileWith({ "v.md": mdMap({ version: 1, name: "v", description: "Own." }, "") });
  migrateMap("v", join(kept, "projects"));
  assert.equal(JSON.parse(readFileSync(join(kept, "projects", "v.json"), "utf8")).description, "Own.");
});

test("profile doctor counts JSON maps and legacy .md maps without a JSON twin", () => {
  const profile = profileWith({ "a.json": "{}", "b.md": "x", "c.json": "{}", "c.md": "x", [SCHEMA_FILE]: "{}" });
  const doctor = spawnSync(process.execPath, [PROFILE_SCRIPT, "doctor"], { encoding: "utf8", env: { ...process.env, TEDY_PROFILE_DIR: profile, TEDY_CLAUDE_VERSION: "2.1.400" } });
  assert.match(doctor.stdout, /^projects: 3 maps \(1 legacy \.md\)$/m);
});
