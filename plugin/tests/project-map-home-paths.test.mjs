import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveMap } from "../lib/project-map.mjs";
import { migrateMap } from "../lib/project-map-files.mjs";
import { validateMap } from "../lib/project-map-schema.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const mapFile = (data) => `# Project map\n\n\`\`\`json\n${JSON.stringify(data, null, 2)}\n\`\`\`\n`;
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const CLI = new URL("../lib/project-map.mjs", import.meta.url).pathname;

function withHome(fn) {
  const saved = process.env.HOME;
  const home = tempDir("tedy-home-");
  process.env.HOME = home;
  try {
    return fn(home);
  } finally {
    process.env.HOME = saved;
  }
}

function mapsWith(paths, repos = [{ path: "fe", role: "FE" }]) {
  const maps = tempDir("tedy-home-maps-");
  writeFileSync(join(maps, "proj.md"), mapFile({ name: "proj", paths, repos, language: { pr_review: "en" } }));
  return maps;
}

test("a map path starting with ~/ matches a cwd under the current user's home", () =>
  withHome((home) => {
    const cwd = join(home, "ws", "proj", "fe", "src");
    mkdirSync(cwd, { recursive: true });
    const resolved = resolveMap(cwd, mapsWith(["~/ws/proj"]));
    assert.equal(resolved?.map.name, "proj");
    assert.equal(resolved?.by, "path");
    assert.deepEqual(resolved?.map.paths, [join(home, "ws", "proj")]);
    assert.equal(resolveMap(home, mapsWith(["~"]))?.by, "path");
  }));

test("a worktree outside the paths resolves by repository when the paths start with ~/", () =>
  withHome((home) => {
    const fe = join(home, "ws", "proj", "fe");
    mkdirSync(fe, { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", fe]);
    git(fe, "commit", "-q", "--allow-empty", "-m", "init");
    const outside = join(tempDir("tedy-home-t3-"), "thread-1");
    git(fe, "worktree", "add", "-q", "-b", "thread-1", outside);
    const resolved = resolveMap(outside, mapsWith(["~/ws/proj"]));
    assert.equal(resolved?.map.name, "proj");
    assert.equal(resolved?.by, "repository");
  }));

test("an absolute map path still matches, and ~/ is a valid paths entry", () =>
  withHome(() => {
    const root = tempDir("tedy-home-abs-");
    assert.equal(resolveMap(join(root, "fe"), mapsWith([root]))?.by, "path");
    assert.deepEqual(validateMap({ name: "proj", paths: ["~/ws/proj", "~"], repos: [{ path: "fe", role: "FE" }], language: { pr_review: "en" } }), []);
  }));

test("migrate keeps a ~/ path as written, so the synced map stays portable", () =>
  withHome(() => {
    const maps = mapsWith(["~/ws/proj"]);
    const { target } = migrateMap("proj", maps);
    assert.deepEqual(JSON.parse(readFileSync(target, "utf8")).paths, ["~/ws/proj"]);
  }));

test("explain and doctor show the expanded path", () => {
  const home = tempDir("tedy-home-cli-");
  const root = join(home, "ws", "proj");
  mkdirSync(root, { recursive: true });
  const profile = tempDir("tedy-home-profile-");
  mkdirSync(join(profile, "projects"));
  writeFileSync(join(profile, "projects", "proj.md"), mapFile({ name: "proj", paths: ["~/ws/proj"], repos: [{ path: "missing", role: "FE" }], language: { pr_review: "en" } }));
  const bin = tempDir("tedy-home-bin-");
  writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: home, TEDY_PROFILE_DIR: profile };
  const explain = spawnSync(process.execPath, [CLI, "explain", "paths"], { cwd: root, encoding: "utf8", env });
  assert.equal(explain.status, 0, explain.stderr);
  assert.match(explain.stdout, new RegExp(`= \\["${root}"\\]`));
  const doctor = spawnSync(process.execPath, [CLI, "doctor", root], { encoding: "utf8", env });
  assert.match(doctor.stdout, new RegExp(`fail repo missing \\(FE\\): ${join(root, "missing")} does not exist`));
});
