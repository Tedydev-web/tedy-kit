import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { tempDir } from "./temp-dir-for-tests.mjs";

const BOX = fileURLToPath(new URL("../../scripts/probe-box.sh", import.meta.url));
const NOT_HIDDEN_BY_THE_BOX = "/var/tmp";
const NAMESPACES = ["net", "pid", "ipc"];
const skip = whyNot();

function whyNot() {
  if (spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "--unshare-pid", "--proc", "/proc", "--", "true"]).status !== 0) return "bwrap makes no sandbox here";
  try {
    accessSync(NOT_HIDDEN_BY_THE_BOX, constants.W_OK);
    return false;
  } catch {
    return `${NOT_HIDDEN_BY_THE_BOX} cannot be written here`;
  }
}

function place() {
  const [home, outside, dir] = ["home", "outside", "dir"].map((name) => tempDir(`tedy-box-${name}-`, NOT_HIDDEN_BY_THE_BOX));
  const kit = join(home, "work/kit");
  const script = join(kit, "scripts/probe-box.sh");
  for (const folder of ["node/bin", "bin", "work/kit/scripts"]) mkdirSync(join(home, folder), { recursive: true });
  for (const kept of [home, join(home, "node/bin"), join(home, "work"), outside]) writeFileSync(join(kept, "kept.txt"), "kept\n");
  writeFileSync(join(home, "node/bin/node"), "#!/bin/sh\necho node from the home folder\n", { mode: 0o755 });
  writeFileSync(join(kit, "kit.manifest.json"), "{}\n");
  copyFileSync(BOX, script);
  const env = { ...process.env, HOME: home, SECRET_VALUE: "s3cr3t", PATH: `${home}/node/bin:${process.env.PATH}` };
  const run = (folder, command, { from = script, env: other = {} } = {}) => spawnSync("sh", [from, folder, ...command], { encoding: "utf8", env: { ...env, ...other } });
  return { home, outside, dir, kit, script, env, run };
}

const contents = (folder) => readdirSync(folder, { recursive: true }).sort().map((name) => [name, statSync(join(folder, name)).isFile() && readFileSync(join(folder, name), "utf8")]);

test("in the box the home folder shows only node and this repository, and there is no network, no environment and no other process", { skip }, () => {
  const { home, dir, kit, script, run } = place();
  const look = [`find ${home} -type f | sort`, "node --version", 'echo "secret:$SECRET_VALUE"', "ls -A /run", "tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '", ...NAMESPACES.map((name) => `readlink /proc/self/ns/${name}`), "cut -d' ' -f6 /proc/self/stat"].join("; ");
  symlinkSync(script, join(home, "bin/linked-box.sh"));
  mkdirSync(join(home, "opt"));
  copyFileSync(join(home, "node/bin/node"), join(home, "opt/node-24"));
  symlinkSync("../opt/node-24", join(home, "bin/node"));
  symlinkSync("node", join(home, "current"));
  const places = [["node/bin", "node/bin", script], ["current/bin", "node/bin", script], ["bin", "bin", join(home, "bin/linked-box.sh")]];
  for (const [onPath, shown, from] of places) {
    const result = run(dir, ["sh", "-c", look], { from, env: { PATH: `${home}/${onPath}:${process.env.PATH}` } });
    const lines = result.stdout.trimEnd().split("\n");
    const session = lines.pop();
    const spaces = lines.splice(-NAMESPACES.length);
    assert.deepEqual(lines, [`${home}/${shown}/node`, `${kit}/kit.manifest.json`, script, "node from the home folder", "secret:", "lo"], result.stderr);
    for (const [at, name] of NAMESPACES.entries()) assert.notEqual(spaces[at], readlinkSync(`/proc/self/ns/${name}`), name);
    assert.notEqual(session, "0");
  }
  for (const PATH of [`${dir}/fakes:/usr/bin:/bin`, `${dir}/fakes:${dirname(process.execPath)}:/usr/bin:/bin`]) assert.equal(run(dir, ["sh", "-c", 'echo "$PATH"'], { env: { PATH } }).stdout, `${PATH}\n`);
});

test("what a probe deletes or writes outside its folder is as before once the box is gone", { skip }, () => {
  const { home, outside, dir, kit, run } = place();
  const before = [home, outside].map(contents);
  const probe = [`rm -rf "$HOME" ${home}/* ${home}/.??* ${outside}/*`, ...[home, outside, kit].flatMap((folder) => [`echo x > ${folder}/new.txt`, `echo x > ${folder}/kept.txt`]), `echo x > ${home}/node/bin/node`, "echo ran > ran.txt"];
  run(dir, ["sh", "-c", probe.join("; ")]);
  assert.deepEqual([home, outside].map(contents), before);
  assert.deepEqual(contents(dir), [["ran.txt", "ran\n"]]);
  assert.equal(run(dir, ["sh", "-c", "exit 7"]).status, 7);
});

test("the box does not start with a folder, a home or a script that would open more than the probe needs", { skip }, () => {
  const { home, outside, dir, kit, run } = place();
  const copied = (folder) => {
    mkdirSync(folder, { recursive: true });
    copyFileSync(BOX, join(folder, "probe-box.sh"));
    return join(folder, "probe-box.sh");
  };
  const otherKit = tempDir("tedy-box-kit-", NOT_HIDDEN_BY_THE_BOX);
  writeFileSync(join(otherKit, "kit.manifest.json"), "{}\n");
  const otherScript = copied(join(otherKit, "scripts"));
  const refused = {
    "the home folder": run(home, ["echo", "ran"]),
    "the home folder, the kit elsewhere": run(home, ["echo", "ran"], { from: otherScript }),
    "a folder that holds the home folder": run(dirname(home), ["echo", "ran"]),
    "the root": run("/", ["echo", "ran"]),
    "the repository": run(kit, ["echo", "ran"]),
    "a folder that holds the repository": run(join(home, "work"), ["echo", "ran"]),
    "a folder that is missing": run(join(dir, "missing"), ["echo", "ran"]),
    "no HOME": run(dir, ["echo", "ran"], { env: { HOME: undefined } }),
    "a HOME that is missing": run(dir, ["echo", "ran"], { env: { HOME: join(home, "missing") } }),
    "a copy of the script outside the kit": run(dir, ["echo", "ran"], { from: copied(join(home, ".local/bin")) }),
    "a home folder inside the repository": run(dir, ["echo", "ran"], { from: otherScript, env: { HOME: otherKit } }),
    "no command": run(dir, []),
  };
  for (const [what, result] of Object.entries(refused)) assert.deepEqual([result.status, result.stdout], [2, ""], what);
  assert.equal(run(dir, ["--bind", outside, outside, "echo", "ran"]).stdout, "");
  assert.equal(run(dir, ["echo", "ran"]).stdout, "ran\n");
});

test("a probe ends with the command that started it", { skip }, async () => {
  const { dir, script, env } = place();
  const outer = spawn("sh", ["-c", `sh ${script} ${dir} sh -c 'echo up > up.txt; sleep 1; echo late > late.txt' & wait`], { env, stdio: "ignore" });
  const there = (name) => existsSync(join(dir, name));
  for (let tries = 0; tries < 500 && !there("up.txt"); tries += 1) await sleep(20);
  outer.kill("SIGKILL");
  await sleep(1300);
  assert.deepEqual([there("up.txt"), there("late.txt")], [true, false]);
});
