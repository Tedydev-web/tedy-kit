import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOYERS } from "../lib/deployers.mjs";
import { classifyArgv } from "../lib/infra-classify.mjs";
import { infraInventory } from "./infra-fixtures-for-tests.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";

test("each pack's trigger classifies back to a deploy of the same target, environment value and SHA", () => {
  const inventory = infraInventory();
  for (const target of inventory.maps[0].deploy.targets) {
    const pack = DEPLOYERS[target.kind];
    for (const value of Object.keys(target.envs)) {
      const argv = pack.trigger({ target, value, sha: SHA });
      const found = classifyArgv(argv, inventory);
      assert.equal(found.deploy, true, argv.join(" "));
      assert.equal(found.cls, "P", argv.join(" "));
      assert.deepEqual(found.deployTarget, { kind: target.kind, map: "shop", target: target.name, env: value, sha: SHA }, argv.join(" "));
    }
  }
});

test("a Jenkins job named with a doubled, leading or trailing slash is still the deploy job the client reaches", () => {
  const inventory = infraInventory();
  const target = inventory.maps[0].deploy.targets.find((candidate) => candidate.job === "Shop/api-promote");
  for (const job of ["Shop/api-promote/", "/Shop/api-promote", "Shop//api-promote"]) {
    const found = classifyArgv(["jenkins", "build", job, "-p", `${target.env_param}=dev`, "-p", `${target.sha_param}=${SHA}`], inventory);
    assert.equal(found.deploy, true, job);
    assert.equal(found.deployTarget?.target, target.name, job);
  }
});

test("the profile guard loads no infra runner, classifier or pack", () => {
  const guard = readFileSync(new URL("../gates/profile-guard-gate.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(guard, /from "[^"]*(?:infra-run|infra-classify|deployers)[^"]*"/);
});

const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

function staticImports(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const match of readFileSync(file, "utf8").matchAll(/^(?:import|export)[^"']*?from\s+["'](\.[^"']+)["']|^import\s+["'](\.[^"']+)["']/gm)) staticImports(resolve(dirname(file), match[1] ?? match[2]), seen);
  return seen;
}

test("only the infra gate loads deployer packs statically; no hook entry in hooks.json loads them at hook start", () => {
  const hooks = JSON.parse(readFileSync(join(PLUGIN, "hooks/hooks.json"), "utf8"));
  const scripts = [...new Set([...JSON.stringify(hooks).matchAll(/scripts\/([\w-]+\.mjs)/g)].map((match) => match[1]))];
  assert.ok(scripts.length >= 4, scripts.join(", "));
  const behavior = (file) => (file.includes(`${join(PLUGIN, "deployers")}/`) && !/meta\.mjs$/.test(file)) || file.endsWith("/lib/deployers.mjs");
  const loading = scripts.filter((script) => [...staticImports(join(PLUGIN, "scripts", script))].some(behavior));
  assert.deepEqual(loading, []);
  assert.equal([...staticImports(join(PLUGIN, "scripts", "infra-gate.mjs"))].some(behavior), true);
});
