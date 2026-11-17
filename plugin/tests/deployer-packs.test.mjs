import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("the profile guard loads no infra runner, classifier or pack", () => {
  const guard = readFileSync(new URL("../gates/profile-guard-gate.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(guard, /from "[^"]*(?:infra-run|infra-classify|deployers)[^"]*"/);
});
