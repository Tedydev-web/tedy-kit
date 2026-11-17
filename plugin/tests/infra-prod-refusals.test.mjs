import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "../gates/infra-gate.mjs";
import { infraInventory, writeInfraProfile } from "./infra-fixtures-for-tests.mjs";
import { tempDir } from "./temp-dir-for-tests.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNNER = join(HERE, "../scripts/infra-run.mjs");
const FAKE = join(HERE, "fake-infra-bin-for-tests.mjs");
const STAGE_ACCOUNT = "345678901234";
const PROD_REFUSAL = /both refuse it on a prod-tier or unknown target/;
const DRAFT = /draft the exact command and its preview for the user to run by hand/i;
const RUNNER_FORM = /infra-run\.mjs (?:read|run|preview) <map>\/<environment> -- /;

function tieredInventory() {
  const inventory = infraInventory();
  const [map] = inventory.maps;
  map.deploy.environments.staging.aws = "infra:stage_aws";
  map.deploy.environments.staging.hosts = ["infra:stage-box"];
  inventory.infra.aws.stage_aws = { account_id: STAGE_ACCOUNT, region: "ap-southeast-1" };
  inventory.infra.ssh["stage-box"] = { tier: "staging" };
  return inventory;
}

const inventory = tieredInventory();
const TIERS = {
  prod: { profile: " --profile shop_aws", host: "prod-box", refused: true },
  staging: { profile: " --profile stage_aws", host: "stage-box", refused: false },
  dev: { profile: " --profile dev_aws", host: "dev-box", refused: false },
  implicit: { profile: "", host: "unlisted-box", refused: true },
};

const TEMPLATES = {
  IAM: [
    "aws iam attach-role-policy --role-name app --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess{profile}",
    "aws iam put-role-policy --cli-input-json file://policy.json{profile}",
    "aws kms schedule-key-deletion --key-id key-1{profile}",
    "aws organizations frobnicate-accounts{profile}",
    "aws sso-admin create-permission-set --instance-arn arn:aws:sso:::instance/i --name ops{profile}",
    "aws identitystore create-user --identity-store-id d-1 --user-name ops{profile}",
  ],
  destroy: [
    "aws s3 rm s3://shop-assets/old.txt{profile}",
    "aws ec2 terminate-instances --instance-ids i-1{profile}",
    "ssh {host} rm -rf /srv/app/old",
    "rsync -a --delete conf/ {host}:/etc/app/",
  ],
  DNS: [
    "aws route53 change-resource-record-sets --hosted-zone-id Z1 --change-batch file://change.json{profile}",
    "aws route53 create-hosted-zone --name example.com --caller-reference r1{profile}",
    "aws route53domains update-domain-nameservers --domain-name example.com --nameservers Name=ns1.example.com{profile}",
  ],
  "host file edit": [
    "ssh {host} 'echo x > /etc/app.conf'",
    "ssh {host} 'cat >> /etc/app.conf'",
    "ssh {host} sudo tee /etc/app.conf",
    "ssh {host} sed -i s/a/b/ /etc/app.conf",
    "ssh {host} \"sh -c 'echo x > /etc/app.conf'\"",
    "ssh {host} cp /tmp/app.conf /etc/app.conf",
    "ssh {host} chmod 600 /etc/app.conf",
    "scp app.conf {host}:/etc/app.conf",
    "rsync -a conf/ {host}:/etc/app/",
  ],
};

const fill = (template, tier) => template.replace("{profile}", TIERS[tier].profile).replaceAll("{host}", TIERS[tier].host);

for (const [kind, templates] of Object.entries(TEMPLATES)) {
  for (const template of templates) {
    for (const [tier, { refused }] of Object.entries(TIERS)) {
      const command = fill(template, tier);
      test(`${kind}, ${tier}: ${command} is ${refused ? "refused for the user to run" : "the runner's pinned path"}`, () => {
        const verdict = evaluate(command, "/", inventory);
        assert.ok(verdict && !verdict.allow, `${command} must not run raw`);
        if (refused) {
          assert.match(verdict.reason, PROD_REFUSAL, command);
          assert.match(verdict.reason, DRAFT, command);
          assert.doesNotMatch(verdict.reason, RUNNER_FORM, command);
          assert.ok(!verdict.ask, command);
        } else {
          assert.doesNotMatch(verdict.reason, PROD_REFUSAL, command);
          assert.match(verdict.reason, RUNNER_FORM, command);
        }
      });
    }
  }
}

const IMPLICIT_ONLY = [
  "terraform destroy",
  "terraform state rm aws_s3_bucket.assets",
  "terraform apply -destroy",
  "curl -X POST https://api.cloudflare.com/client/v4/zones/z1/dns_records",
];
for (const command of IMPLICIT_ONLY) {
  test(`no explicit target: ${command} is refused for the user to run`, () => {
    const verdict = evaluate(command, "/", inventory);
    assert.match(verdict?.reason ?? "", PROD_REFUSAL, command);
    assert.match(verdict.reason, DRAFT, command);
  });
}

const STILL_TODAY = [
  ["aws iam list-roles --profile shop_aws", "R0"],
  ["aws iam get-role --role-name app --profile shop_aws", "R1"],
  ["aws kms decrypt --ciphertext-blob fileb://blob --profile shop_aws", "R1"],
  ["aws route53 list-resource-record-sets --hosted-zone-id Z1 --profile shop_aws", "R0"],
  ["ssh prod-box 'cat /etc/app.conf'", "R1"],
  ["ssh prod-box 'ls /etc 2>/dev/null'", "R0"],
  ["ssh prod-box 'ls /etc >&2'", "R0"],
  ["ssh prod-box 'docker ps 2>&1'", "R0"],
];
for (const [command, cls] of STILL_TODAY) {
  test(`reads keep today's path on prod: ${command} is ${cls}`, () => {
    const verdict = evaluate(command, "/", inventory);
    assert.equal(verdict.allow ? "R0" : verdict.cls, cls, command);
    if (!verdict.allow) assert.doesNotMatch(verdict.reason, PROD_REFUSAL, command);
  });
}

const runnerCommand = (verb, spec, argv) => `node ${RUNNER} ${verb} ${spec}${verb === "run" ? " --preview 0123456789abcdef" : ""} -- ${argv}`;
const RUNNER_ROWS = [
  ["preview", "shop/prod", "aws s3 rm s3://shop-assets/old.txt", true],
  ["run", "shop/prod", "terraform destroy", true],
  ["preview", "shop/prod", "aws iam attach-role-policy --role-name app --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess", true],
  ["preview", "shop/prod", "aws route53 change-resource-record-sets --hosted-zone-id Z1 --change-batch file://change.json", true],
  ["preview", "shop/prod", "ssh prod-box tee /etc/app.conf", true],
  ["preview", "shop/nowhere", "aws s3 rm s3://shop-assets/old.txt", true],
  ["preview", "shop/dev", "ssh prod-box tee /etc/app.conf", true],
  ["preview", "shop/dev", "aws s3 rm s3://shop-assets/old.txt", false],
  ["preview", "shop/staging", "terraform destroy", false],
  ["preview", "shop/dev", "aws iam attach-role-policy --role-name app --policy-arn arn:aws:iam::aws:policy/ReadOnlyAccess", false],
  ["preview", "shop/staging", "ssh stage-box tee /etc/app.conf", false],
  ["read", "shop/prod", "aws iam list-roles", false],
];
for (const [verb, spec, argv, refused] of RUNNER_ROWS) {
  test(`the gate on a runner call: ${verb} ${spec} -- ${argv} ${refused ? "is refused" : "is not refused for its tier"}`, () => {
    const verdict = evaluate(runnerCommand(verb, spec, argv), "/", inventory, { settingsFile: "/nonexistent/settings.json", input: {} });
    if (refused) {
      assert.match(verdict?.reason ?? "", PROD_REFUSAL);
      assert.ok(!verdict.allow && !verdict.ask);
    } else assert.doesNotMatch(verdict?.reason ?? "", PROD_REFUSAL);
  });
}

function workspace() {
  const root = tempDir("tedy-prod-refusals-");
  const bin = join(root, "bin");
  mkdirSync(bin);
  for (const name of ["aws", "terraform", "ssh"]) {
    writeFileSync(join(bin, name), `#!/usr/bin/env node\nimport(${JSON.stringify(FAKE)});\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const tiered = tieredInventory();
  tiered.infra.pass.root = join(root, "store");
  tiered.infra.jenkins.ci.credentials_file = join(root, "ci-credentials.csv");
  const profile = writeInfraProfile(join(root, "profile"), tiered);
  const log = join(root, "fake.jsonl");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, TEDY_PROFILE_DIR: profile, TEDY_STATE_DIR: join(root, "state"), FAKE_LOG: log };
  const run = (args, extra = {}) => spawnSync(process.execPath, [RUNNER, ...args], { env: { ...env, ...extra }, encoding: "utf8", timeout: 30_000 });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []);
  return { run, calls };
}

const RUN_ROWS = [
  [["preview", "shop/prod", "--", "aws", "s3", "rm", "s3://shop-assets/old.txt"], true],
  [["preview", "shop/prod", "--", "terraform", "destroy"], true],
  [["preview", "shop/prod", "--", "aws", "iam", "attach-role-policy", "--role-name", "app", "--policy-arn", "arn:aws:iam::aws:policy/ReadOnlyAccess"], true],
  [["preview", "shop/prod", "--", "aws", "route53", "change-resource-record-sets", "--hosted-zone-id", "Z1", "--change-batch", "file://change.json"], true],
  [["preview", "shop/prod", "--", "ssh", "prod-box", "tee", "/etc/app.conf"], true],
  [["preview", "shop/dev", "--", "terraform", "destroy"], false],
  [["preview", "shop/staging", "--", "terraform", "destroy"], false],
  [["preview", "shop/dev", "--", "aws", "s3", "rm", "s3://shop-assets/old.txt"], false],
  [["preview", "shop/staging", "--", "ssh", "stage-box", "tee", "/etc/app.conf"], false],
];
for (const [args, refused] of RUN_ROWS) {
  test(`the runner: ${args.join(" ")} ${refused ? "is refused and nothing runs" : "keeps its pinned preview"}`, () => {
    const ws = workspace();
    const result = ws.run(args, { FAKE_ACCOUNT: args[1] === "shop/staging" ? STAGE_ACCOUNT : undefined });
    if (refused) {
      assert.equal(result.status, 3, result.stderr);
      assert.match(result.stderr, PROD_REFUSAL);
      assert.match(result.stderr, DRAFT);
      assert.deepEqual(ws.calls(), []);
    } else {
      assert.doesNotMatch(result.stderr, PROD_REFUSAL);
      assert.match(result.stdout, /^preview: [0-9a-f]{16}$/m, result.stderr);
    }
  });
}

test("the runner still pins a dev terraform apply of a saved plan behind a preview", () => {
  const ws = workspace();
  const result = ws.run(["run", "shop/dev", "--", "terraform", "apply", "plan.out"]);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /needs --preview <hash>/);
});
