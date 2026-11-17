import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvedTiers, tierDowngrades, tierOf } from "../lib/deploy-tiers.mjs";
import { BASE, clone, DEPLOY, INFRA } from "./deploy-inventory-fixtures-for-tests.mjs";

const inventory = (deploy = DEPLOY, infra = INFRA) => ({ maps: [{ ...BASE, deploy }], infra });

test("a known host, profile, environment or target resolves to its tier", () => {
  const known = inventory();
  assert.equal(tierOf(known, { host: "dev-box" }), "dev");
  assert.equal(tierOf(known, { host: "prod-box" }), "prod");
  assert.equal(tierOf(known, { map: "shop", environment: "staging" }), "staging");
  assert.equal(tierOf(known, { map: "shop", target: "shop-api", env: "dev" }), "dev");
  assert.equal(tierOf(known, { map: "shop", target: "shop-api", env: "main" }), "prod");
  assert.equal(tierOf(known, { map: "shop", target: "shop-web", env: "staging" }), "staging");
  const devOnly = clone(INFRA);
  devOnly.aws.dev_only = { account_id: "210987654321", region: "us-east-1" };
  const deploy = clone(DEPLOY);
  deploy.environments.dev.aws = "infra:dev_only";
  assert.equal(tierOf(inventory(deploy, devOnly), { profile: "dev_only" }), "dev");
});

test("anything unknown or unresolvable resolves to prod, and the resolver never throws", () => {
  const known = inventory();
  assert.equal(tierOf(known, { host: "ghost-box" }), "prod");
  assert.equal(tierOf(known, { profile: "ghost" }), "prod");
  assert.equal(tierOf(known, { map: "shop", target: "ghost", env: "dev" }), "prod");
  assert.equal(tierOf(known, { map: "shop", target: "shop-api", env: "qa" }), "prod");
  assert.equal(tierOf(known, { map: "ghost", environment: "dev" }), "prod");
  assert.equal(tierOf(known, { map: "shop", environment: "qa" }), "prod");
  assert.equal(tierOf(known, {}), "prod");
  const typo = clone(DEPLOY);
  typo.environments.dev.tier = "dve";
  typo.targets[0].envs.dev = "development";
  assert.equal(tierOf(inventory(typo), { map: "shop", environment: "dev" }), "prod");
  assert.equal(tierOf(inventory(typo), { map: "shop", target: "shop-api", env: "dev" }), "prod");
  assert.equal(tierOf({ maps: [{ ...BASE, deploy: DEPLOY }], infra: null }, { host: "dev-box" }), "prod");
  for (const broken of [undefined, null, {}, { maps: "x", infra: "y" }, { maps: [null, 3, { deploy: { environments: [] } }], infra: { ssh: [] } }]) {
    assert.equal(tierOf(broken, { host: "dev-box" }), "prod");
    assert.equal(tierOf(broken, { map: "shop", target: "shop-api", env: "dev" }), "prod");
  }
  assert.equal(tierOf(known, null), "prod");
});

test("the stricter side wins: a host or profile any prod environment uses is prod, and an environment on a prod host is prod", () => {
  assert.equal(tierOf(inventory(), { profile: "shop_aws" }), "prod");
  const deploy = clone(DEPLOY);
  deploy.environments.prod.hosts = ["infra:dev-box"];
  assert.equal(tierOf(inventory(deploy), { host: "dev-box" }), "prod");
  deploy.environments.dev.hosts = ["infra:prod-box"];
  assert.equal(tierOf(inventory(deploy), { map: "shop", environment: "dev" }), "prod");
  assert.equal(tierOf(inventory(deploy), { map: "shop", target: "shop-api", env: "dev" }), "prod");
  deploy.environments.staging.hosts = ["infra:ghost-box"];
  assert.equal(tierOf(inventory(deploy), { map: "shop", environment: "staging" }), "prod");
});

test("a tier downgrade is found by comparing resolved tiers, so a target remapped to a lower environment counts and a removed entry does not", () => {
  const before = resolvedTiers(inventory(), "shop");
  assert.equal(before["environment prod"], "prod");
  assert.equal(before["target shop-api main"], "prod");
  assert.equal(before["host prod-box"], "prod");
  assert.deepEqual(tierDowngrades(before, before), []);
  const lowered = clone(DEPLOY);
  lowered.environments.prod.tier = "dev";
  assert.deepEqual(tierDowngrades(before, resolvedTiers(inventory(lowered), "shop")), [], "prod-box still holds the environment at prod");
  delete lowered.environments.prod.hosts;
  lowered.targets[0].envs.main = "dev";
  const downgrades = tierDowngrades(before, resolvedTiers(inventory(lowered), "shop"));
  assert.deepEqual(downgrades, [
    { key: "environment prod", from: "prod", to: "dev" },
    { key: "target shop-api main", from: "prod", to: "dev" },
    { key: "target shop-web prod", from: "prod", to: "dev" },
    { key: "profile shop_aws", from: "prod", to: "staging" },
  ]);
  const hostLowered = clone(INFRA);
  hostLowered.ssh["prod-box"].tier = "dev";
  const onProd = clone(DEPLOY);
  onProd.environments.staging.hosts = ["infra:prod-box"];
  const hostBefore = resolvedTiers(inventory(onProd), "shop");
  assert.deepEqual(tierDowngrades(hostBefore, resolvedTiers(inventory(onProd, hostLowered), "shop")).map((change) => change.key), ["environment staging", "target shop-api staging", "target shop-web staging"]);
  const removed = clone(DEPLOY);
  delete removed.environments.prod;
  removed.targets = [];
  assert.deepEqual(tierDowngrades(before, resolvedTiers(inventory(removed), "shop")), []);
  const raised = clone(DEPLOY);
  raised.environments.dev.tier = "staging";
  assert.deepEqual(tierDowngrades(before, resolvedTiers(inventory(raised), "shop")), []);
  assert.deepEqual(tierDowngrades(null, before), []);
  assert.deepEqual(tierDowngrades({ "environment prod": "bogus" }, before), []);
});

test("the record holds every ssh alias and AWS profile in infra.json, so lowering one no map lists, or dropping a profile's prod user, is a downgrade", () => {
  const infra = clone(INFRA);
  infra.ssh["old-box"] = { tier: "prod" };
  const before = resolvedTiers(inventory(DEPLOY, infra), "shop");
  assert.equal(before["host old-box"], "prod");
  assert.equal(before["profile shop_aws"], "prod");
  const lowered = clone(infra);
  lowered.ssh["old-box"].tier = "dev";
  assert.deepEqual(tierDowngrades(before, resolvedTiers(inventory(DEPLOY, lowered), "shop")), [{ key: "host old-box", from: "prod", to: "dev" }]);
  const unused = clone(DEPLOY);
  delete unused.environments.prod.aws;
  unused.secrets[1].aws = "infra:other";
  assert.deepEqual(tierDowngrades(before, resolvedTiers(inventory(unused, infra), "shop")), [{ key: "profile shop_aws", from: "prod", to: "staging" }]);
});

test("a profile used only by an ssm sync takes the tier of that secret's environment", () => {
  const infra = clone(INFRA);
  infra.aws.sync_only = { account_id: "210987654321", region: "us-east-1" };
  const deploy = clone(DEPLOY);
  deploy.secrets[1].aws = "infra:sync_only";
  assert.equal(tierOf(inventory(deploy, infra), { profile: "sync_only" }), "prod");
  deploy.secrets[1].env = "dev";
  assert.equal(tierOf(inventory(deploy, infra), { profile: "sync_only" }), "dev");
});
