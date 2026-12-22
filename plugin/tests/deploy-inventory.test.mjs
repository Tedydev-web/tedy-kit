import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { jsonSchema, validateMap } from "../lib/project-map-schema.mjs";
import { deployGaps, infraJsonSchema, INFRA_SCHEMA_FILE, secretFindings, unusedInfra, validateInfra } from "../lib/deploy-inventory.mjs";
import { BASE, clone, DEPLOY, INFRA } from "./deploy-inventory-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const SHIPPED_INFRA = new URL(`../shared/${INFRA_SCHEMA_FILE}`, import.meta.url).pathname;
const at = (findings) => findings.map((finding) => `${finding.status} ${finding.path}`);
const gapsOf = (gaps) => gaps.map((gap) => `${gap.role} ${gap.ready}: ${gap.detail}`);

function passRoot(...entries) {
  const root = tempDir("tedy-pass-");
  for (const entry of entries) {
    mkdirSync(dirname(join(root, entry)), { recursive: true });
    writeFileSync(join(root, entry), "");
  }
  return root;
}

const withPass = (root) => ({ ...clone(INFRA), pass: { root } });
const fullPass = () => passRoot("projects/shop-api/.env.dev.pass.gpg", "projects/amplify-app/shop/prod/dotenv.pass.gpg");

test("a deploy block of references passes the schema, and wrong tiers, kinds, approvals and reference shapes fail with their path", () => {
  assert.deepEqual(validateMap({ ...BASE, deploy: DEPLOY }), []);
  const deploy = clone(DEPLOY);
  deploy.environments.prod.tier = "production";
  deploy.environments.staging.approval = "maybe";
  deploy.environments.dev.hosts = ["dev-box"];
  deploy.environments.prod.allowed_hours = ["9 to 5"];
  deploy.environments.prod.freeze[0].from = "tomorrow";
  deploy.targets[0].kind = "helm";
  deploy.targets[0].jobb = "x";
  deploy.secrets[0].source = "projects/shop-api/.env.dev.pass.gpg";
  deploy.secrets[1].sync = "vault:shop";
  assert.deepEqual(at(validateMap({ ...BASE, deploy })), [
    "fail deploy.environments.dev.hosts[0]",
    "fail deploy.environments.staging.approval",
    "fail deploy.environments.prod.tier",
    "fail deploy.environments.prod.allowed_hours[0]",
    "fail deploy.environments.prod.freeze[0].from",
    "warn deploy.targets[0].jobb",
    "fail deploy.secrets[0].source",
    "fail deploy.secrets[1].sync",
  ]);
  const { tier, ...untiered } = DEPLOY.environments.dev;
  assert.deepEqual(at(validateMap({ ...BASE, deploy: { environments: { dev: untiered } } })), ["fail deploy.environments.dev.tier"]);
});

test("an environment may state the resources that must keep deletion protection on, as <service>:<name>", () => {
  const deploy = clone(DEPLOY);
  deploy.environments.prod.expect = { deletion_protection: ["rds:shop-db", "elbv2:shop-alb", "dynamodb:shop-sessions"] };
  assert.deepEqual(validateMap({ ...BASE, deploy }), []);
  deploy.environments.prod.expect = { deletion_protection: ["shop-db", "rds:"], backups: true };
  assert.deepEqual(at(validateMap({ ...BASE, deploy })), ["fail deploy.environments.prod.expect.deletion_protection[0]", "fail deploy.environments.prod.expect.deletion_protection[1]", "warn deploy.environments.prod.expect.backups"]);
});

test("a target kind no installed deployer pack provides is a devops gap, not a schema failure", () => {
  const deploy = clone(DEPLOY);
  deploy.targets[0].kind = "helm";
  assert.deepEqual(validateMap({ ...BASE, deploy }), []);
  assert.ok(gapsOf(deployGaps({ ...BASE, deploy }, withPass(fullPass()))).includes("devops false: deploy.targets[0].kind helm is not an installed deployer pack (jenkins-promote, jenkins-multibranch, amplify-pointer), so promote and status cannot run for shop-api"));
});

test("a value still to verify passes the schema, so a drafted block with <verify> loads", () => {
  const deploy = clone(DEPLOY);
  deploy.targets[0].job = "<verify>";
  deploy.environments.prod.hosts = ["<verify: the prod host>"];
  deploy.secrets[1].sync = "ssm:<verify>";
  deploy.secrets[1].aws = "<verify>";
  assert.deepEqual(validateMap({ ...BASE, deploy }), []);
});

test("the generated JSON Schemas carry the deploy block and infra.json, and the shipped infra schema is the generated one", () => {
  const deploy = jsonSchema().properties.deploy;
  assert.equal(deploy.additionalProperties, false);
  const environment = deploy.properties.environments.additionalProperties;
  assert.deepEqual(environment.required, ["tier", "approval"]);
  assert.deepEqual(environment.properties.tier.enum, ["prod", "staging", "dev"]);
  const kind = deploy.properties.targets.items.properties.kind;
  assert.equal(kind.enum, undefined);
  assert.match(kind.description, /^deployer pack installed in the kit: jenkins-promote: .*; amplify-pointer: /);
  assert.match("ssm:/a/b", new RegExp(deploy.properties.secrets.items.properties.sync.pattern));
  assert.equal(readFileSync(SHIPPED_INFRA, "utf8"), `${JSON.stringify(infraJsonSchema(), null, 2)}\n`, "regenerate it: node plugin/scripts/project-map.mjs schema infra, written to plugin/shared/infra.schema.json");
  const infra = infraJsonSchema();
  assert.equal(infra.title, "tedy-kit infra inventory");
  assert.deepEqual(infra.properties.ssh.additionalProperties.required, ["tier"]);
  assert.deepEqual(infra.properties.aws.additionalProperties.required, ["account_id", "region"]);
  assert.deepEqual(infra.properties.jenkins.additionalProperties.required, ["url", "credentials_file"]);
  assert.deepEqual(infra.properties.pass.required, ["root"]);
});

test("infra.json passes with paths and names only, and fails on a bad tier, account id, a URL carrying credentials or a secret value", () => {
  assert.deepEqual(validateInfra(INFRA), []);
  const token = ["ghp", "_", "b".repeat(36)].join("");
  const bad = clone(INFRA);
  bad.ssh["dev-box"].tier = "live";
  bad.aws.shop_aws.account_id = "12";
  bad.jenkins.ci.url = "https://user:pw@ci.example.com";
  bad.jenkins.ci.token = token;
  const findings = validateInfra(bad);
  assert.deepEqual(at(findings), ["fail jenkins.ci.url", "warn jenkins.ci.token", "fail ssh.dev-box.tier", "fail aws.shop_aws.account_id", "fail jenkins.ci.url", "fail jenkins.ci.token"]);
  assert.match(findings.at(-1).detail, /looks like a secret value; infra\.json holds names and paths only/);
  assert.doesNotMatch(JSON.stringify(findings), new RegExp(token));
  assert.deepEqual(at(validateInfra([])), ["fail "]);
});

test("a secret pasted into the deploy block is a failure that never repeats the value", () => {
  const deploy = clone(DEPLOY);
  deploy.gotchas = ["password=hunter2-hunter2"];
  const findings = secretFindings(deploy, "deploy", "the map");
  assert.deepEqual(at(findings), ["fail deploy.gotchas[0]"]);
  assert.match(findings[0].detail, /looks like a secret value; the map holds names and paths only/);
  assert.doesNotMatch(findings[0].detail, /hunter2/);
  assert.deepEqual(secretFindings(DEPLOY, "deploy", "the map"), []);
});

test("a complete deploy block with its infra.json leaves the devops role no gap", () => {
  assert.deepEqual(gapsOf(deployGaps({ ...BASE, deploy: DEPLOY }, withPass(fullPass()))), []);
  assert.deepEqual(deployGaps({ ...BASE }, null), []);
});

test("references that do not resolve are devops gaps that say what breaks, never schema failures", () => {
  const deploy = clone(DEPLOY);
  deploy.targets[0].repo = "worker";
  deploy.targets[0].envs.main = "live";
  deploy.targets[1].jenkins = "infra:other-ci";
  delete deploy.targets[1].app;
  deploy.environments.dev.hosts = ["infra:ghost-box"];
  deploy.secrets[0].target = "shop-worker";
  deploy.secrets[1].env = "qa";
  deploy.health[0].env = "qa";
  const gaps = gapsOf(deployGaps({ ...BASE, deploy }, withPass(fullPass())));
  assert.deepEqual(gaps, [
    "devops false: deploy.environments.dev.hosts[0] infra:ghost-box is not an ssh entry in infra.json, so it resolves to tier prod",
    "devops false: deploy.targets[0].repo worker is in no repos[] entry",
    "devops false: deploy.targets[0].envs.main live is not a deploy.environments key, so that value resolves to tier prod",
    "devops false: deploy.targets[1].jenkins infra:other-ci is not a jenkins entry in infra.json, so devops cannot reach the job",
    "devops false: deploy.targets[1] is an amplify-pointer with no app; promote and status cannot run for shop-web",
    "devops false: deploy.secrets[0].target shop-worker is not a deploy.targets name",
    "devops false: deploy.secrets[1].env qa is not a deploy.environments key",
    "devops false: deploy.health[0].env qa is not a deploy.environments key",
  ]);
});

test("a missing infra.json is one devops gap, and values still to verify, a stricter host, a missing pass file and a bad time zone are named", () => {
  const [missing] = gapsOf(deployGaps({ ...BASE, deploy: DEPLOY }, null));
  assert.equal(missing, "devops false: no infra.json in the profile, so every infra:<name> resolves to tier prod and devops reaches no CI server, host or AWS profile");
  const deploy = clone(DEPLOY);
  deploy.targets[0].job = "<verify>";
  deploy.secrets[1].sync = "ssm:<verify>";
  deploy.environments.staging.hosts = ["infra:prod-box"];
  deploy.timezone = "Mars/Olympus";
  const gaps = gapsOf(deployGaps({ ...BASE, deploy }, withPass(passRoot("projects/shop-api/.env.dev.pass.gpg"))));
  assert.deepEqual(gaps, [
    "devops false: deploy.timezone Mars/Olympus is not an IANA time zone, so allowed_hours and freeze cannot be read",
    "devops gaps: deploy.environments.staging uses infra:prod-box, which is tier prod, so staging resolves to tier prod",
    "devops gaps: deploy.secrets[1].source pass:projects/amplify-app/shop/prod/dotenv.pass.gpg is not in the pass store on this machine",
    "devops gaps: 2 values still <verify>: deploy.targets[0].job, deploy.secrets[1].sync; devops will not write through them",
  ]);
  const { timezone, ...zoneless } = DEPLOY;
  assert.deepEqual(gapsOf(deployGaps({ ...BASE, deploy: zoneless }, withPass(fullPass()))), ["devops false: deploy.environments.prod has allowed_hours or freeze but deploy.timezone is unset"]);
});

test("infra entries that no map uses are listed, so references are checked both ways", () => {
  const infra = clone(INFRA);
  infra.ssh["old-box"] = { tier: "prod" };
  infra.aws.spare = { account_id: "210987654321", region: "us-east-1" };
  assert.deepEqual(unusedInfra([{ ...BASE, deploy: DEPLOY }], infra), ["ssh old-box", "aws spare"]);
  assert.deepEqual(unusedInfra([{ ...BASE, deploy: DEPLOY }, { name: "broken", deploy: "x" }], INFRA), []);
});
