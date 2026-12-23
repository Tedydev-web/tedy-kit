import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../gates/infra-gate.mjs";
import { join } from "node:path";
import { stateDir } from "../lib/state-dir.mjs";
import { infraInventory } from "./infra-fixtures-for-tests.mjs";

const inventory = infraInventory();
const JENKINS = "https://ci.example.com";
const REFUSED = "refused";
const PROD = "refused on prod";
const NO_RUNNER = /^(?:echo \$\()?(?:pass(?! insert| git push)|kubectl|curl|wget|java)\b/;

const ROWS = {
  aws: [
    ["aws sts get-caller-identity", "R0"],
    ["aws ec2 describe-instances --profile shop_aws", "R0"],
    ["aws s3 ls s3://shop-assets", "R0"],
    ["aws configure list", "R0"],
    ["aws amplify list-jobs --app-id d000example --branch-name deploy/prod", "R0"],
    ["aws ec2 terminate-instances --instance-ids i-1 --dry-run", "R0"],
    ["aws secretsmanager get-secret-value --secret-id shop/db --profile dev_aws", "R1"],
    ["aws ssm get-parameter --name /shop/db --with-decryption", "R1"],
    ["aws ssm get-parameter --name /shop/flag", "R1"],
    ["aws ec2 get-password-data --instance-id i-1", "R1"],
    ["aws s3api get-object --bucket b --key k out.bin", "R1"],
    ["aws s3 cp s3://b/k -", "R1"],
    ["aws s3 cp s3://b/k ./local.txt", "R1"],
    ["aws lambda get-function-configuration --function-name api", "R1"],
    ["aws ecs describe-task-definition --task-definition api", "R1"],
    ["aws logs tail /aws/lambda/api", "R1"],
    ["aws configure get region", "R1"],
    ["aws ec2 describe-instance-attribute --instance-id i-1 --attribute userData", "R1"],
    ["aws lambda list-functions", "R1"],
    ["aws cognito-idp describe-user-pool-client --user-pool-id p --client-id c", "R1"],
    ["aws elasticbeanstalk describe-configuration-settings --application-name a", "R1"],
    ["aws batch describe-job-definitions", "R1"],
    ["aws autoscaling describe-launch-configurations", "R1"],
    ["aws appsync list-api-keys --api-id a", "R1"],
    ["aws s3 cp ./a.txt s3://b/a.txt --profile dev_aws", "M"],
    ["aws s3 sync ./dist s3://b --profile dev_aws", "M"],
    ["aws ec2 start-instances --instance-ids i-1 --profile dev_aws", "M"],
    ["AWS_PROFILE=dev_aws aws ec2 start-instances --instance-ids i-1", "M"],
    ["env AWS_PROFILE=dev_aws aws ec2 start-instances --instance-ids i-1", "M"],
    ["aws ec2 start-instances --instance-ids i-1 --profile shop_aws", "P"],
    ["aws ec2 start-instances --instance-ids i-1", "P"],
    ["aws ec2 start-instances --instance-ids i-1 --profile nobody", "P"],
    ["aws iam attach-role-policy --role-name r --policy-arn a --profile dev_aws", "P"],
    ["aws route53 change-resource-record-sets --hosted-zone-id z --change-batch file://c.json --profile dev_aws", "P"],
    ["aws ssm put-parameter --name /shop/db --type SecureString --value pass:projects/shop/db --profile dev_aws", "P"],
    ["aws ssm put-parameter --name /shop/db --type SecureString --value file:///dev/stdin --profile dev_aws", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value hunter2-literal", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value=hunter2-literal", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file://./db.env", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file:///home/someone/outside-the-repo/db.env", REFUSED],
    ["aws ssm put-parameter --name /shop/db --value file:///tmp/../tmp/db.env", REFUSED],
    ["aws secretsmanager put-secret-value --secret-id shop/db --secret-string '{\"pw\":\"x\"}'", REFUSED],
    ["aws secretsmanager create-secret --name shop/db --secret-binary fileb://blob.bin", REFUSED],
    ["aws secretsmanager update-secret --secret-id shop/db --cli-input-json '{\"SecretString\":\"x\"}'", REFUSED],
    ["aws kms encrypt --key-id k --plaintext hunter2", REFUSED],
    ["aws secretsmanager put-secret-value --secret-id shop/db --secret-string pass:projects/shop/db", REFUSED],
    ["aws kms encrypt --key-id k --plaintext pass:projects/shop/db", REFUSED],
    ["aws rds modify-db-instance --db-instance-identifier db --master-user-password pass:projects/shop/db", REFUSED],
    ["aws rds modify-db-instance --db-instance-identifier db --master-user-password hunter2", REFUSED],
    ["aws lambda update-function-configuration --function-name api --environment Variables={DB_PW=hunter2}", REFUSED],
    ["aws ecs register-task-definition --family api --container-definitions file://defs.json", REFUSED],
    ["aws ec2 frobnicate-things --profile dev_aws", "P"],
    ["aws myalias", "P"],
    ["aws whoami list-things", "P"],
    ["aws ssm put-parameter --cli-input-json file://p.json --profile dev_aws", REFUSED],
    ["aws ec2 run-instances --cli-input-json file://p.json --profile dev_aws", "P"],
    ["aws ec2 terminate-instances --instance-ids i-1 --profile dev_aws", "D"],
    ["aws s3 rm s3://b/k --profile dev_aws", "D"],
    ["aws s3 rb s3://b", PROD],
    ["aws s3 sync ./dist s3://b --delete --profile dev_aws", "D"],
    ["aws cloudformation delete-stack --stack-name shop", PROD],
    ["aws sts assume-role --role-arn arn:aws:iam::1:role/x --role-session-name s", REFUSED],
    ["aws ecr get-login-password", REFUSED],
    ["aws s3 presign s3://b/k", REFUSED],
    ["aws configure export-credentials", REFUSED],
    ["aws configure get aws_secret_access_key", REFUSED],
    ["aws lambda invoke --function-name api out.json", REFUSED],
    ["aws --endpoint-url https://elsewhere.example s3 ls", REFUSED],
    ["AWS_ENDPOINT_URL=https://elsewhere.example aws s3 ls", REFUSED],
  ],
  amplify: [
    ["aws amplify list-apps", "R1"],
    ["aws amplify get-app --app-id d000example", "R1"],
    ["aws amplify get-branch --app-id d000example --branch-name deploy/prod", "R1"],
    ["aws amplify get-job --app-id d000example --branch-name deploy/prod --job-id 7", "R1"],
    ["aws amplify start-job --app-id d000example --branch-name deploy/dev --job-type RELEASE --profile dev_aws", "P"],
    ["aws amplify update-branch --app-id d000example --branch-name deploy/dev --enable-auto-build --profile dev_aws", "M"],
    ["aws amplify delete-branch --app-id d000example --branch-name deploy/dev", PROD],
    ["aws amplify get-artifact-url --artifact-id a", REFUSED],
  ],
  ssh: [
    ["ssh -V", "R0"],
    ["ssh -G prod-box", "R0"],
    ["ssh dev-box uptime", "R0"],
    ["ssh -p 2222 deploy@dev-box df -h", "R0"],
    ["ssh prod-box 'docker ps'", "R0"],
    ["ssh prod-box 'cat /srv/app/.env'", "R1"],
    ["ssh prod-box printenv", "R1"],
    ["ssh dev-box 'docker restart api'", "M"],
    ["ssh prod-box 'docker restart api'", "P"],
    ["ssh unknown-box 'docker restart api'", "P"],
    ["ssh prod-box claude --version", "R0"],
    ["ssh dev-box python3 -V", "R0"],
    ["ssh dev-box ./deploy.sh --version", "M"],
    ["ssh dev-box 'claude --version --foo'", "M"],
    ["ssh dev-box claude -v", "M"],
    ["ssh dev-box rm --version", "D"],
    ["ssh dev-box 'cd /srv && docker compose up -d'", "P"],
    ["ssh dev-box 'rm -rf /srv/data'", "D"],
    ["ssh prod-box 'docker system prune -a --volumes'", PROD],
    ["ssh dev-box", "P"],
    ["ssh dev-box 'ssh prod-box \"docker restart api\"'", "P"],
    ["ssh dev-box \"ssh dev-box 'ssh dev-box uptime'\"", "R0"],
    ["ssh a \"ssh b 'ssh c ssh d uptime'\"", "X"],
    ["ssh dev-box bash -s < deploy.sh", "X"],
    ["ssh -o ProxyCommand=nc dev-box uptime", "X"],
    ["ssh -L 5432:db:5432 prod-box", REFUSED],
    ["scp prod-box:/srv/app/.env .", "R1"],
    ["scp ./build.tgz dev-box:/tmp/", "M"],
    ["rsync -av ./dist/ prod-box:/srv/www/", PROD],
    ["rsync -av --delete ./dist/ dev-box:/srv/www/", "D"],
  ],
  jenkins: [
    [`curl ${JENKINS}/api/json`, "R0"],
    [`curl -u me:tok ${JENKINS}/api/json`, "R1"],
    [`curl ${JENKINS}/job/Shop/job/api-promote/lastBuild/consoleText`, "R1"],
    [`curl -X POST '${JENKINS}/job/Shop/job/api-promote/buildWithParameters?PROMOTE_TO=dev&IMAGE_TAG=abc'`, "P"],
    [`curl -X POST ${JENKINS}/job/Other/build`, "P"],
    [`wget --post-data=x ${JENKINS}/job/Other/build`, "P"],
    [`curl -X POST ${JENKINS}/job/Old/doDelete`, PROD],
    [`curl -d 'script=println 1' ${JENKINS}/scriptText`, REFUSED],
    [`curl -X POST ${JENKINS}/manage/script`, REFUSED],
    ["jenkins-cli who-am-i", "R0"],
    ["jenkins list-jobs", "R0"],
    ["jenkins-cli console Shop/api-promote", "R1"],
    ["jenkins-cli get-credentials-as-xml system::system::jenkins _ shop-api-env-dev", "R1"],
    ["jenkins-cli build Shop/api-promote -p PROMOTE_TO=dev -p IMAGE_TAG=abc", "P"],
    ["jenkins-cli update-credentials-by-xml system::system::jenkins _ shop-api-env-dev", "P"],
    ["jenkins last-build Shop/api-promote -p PROMOTE_TO=dev", "R1"],
    ["jenkins update-secret-file shop-api-env-dev", "P"],
    ["jenkins-cli delete-job Shop/old", PROD],
    ["jenkins-cli groovy =", REFUSED],
    ["java -jar jenkins-cli.jar -s https://ci.example.com groovysh", REFUSED],
    ["jenkins-cli -auth me:tok list-jobs", REFUSED],
  ],
  docker: [
    ["docker ps", "R0"],
    ["docker images", "R0"],
    ["docker version", "R0"],
    ["docker context ls", "R0"],
    ["docker compose ps", "R0"],
    ["docker inspect api", "R1"],
    ["docker logs api", "R1"],
    ["docker compose -f stack.yml config", "R1"],
    ["docker exec api env", "P"],
    ["docker -H ssh://dev-box restart api", "M"],
    ["DOCKER_HOST=ssh://prod-box docker restart api", "P"],
    ["docker --context prodctx restart api", "P"],
    ["docker restart api", "P"],
    ["docker -H unix:///var/run/docker.sock restart api", "M"],
    ["docker -H ssh://dev-box compose up -d", "P"],
    ["docker stack deploy -c stack.yml shop", "P"],
    ["docker -H ssh://dev-box secret create db -", "P"],
    ["docker login -u me --password-stdin", "P"],
    ["docker-compose down -v", PROD],
    ["docker system prune -a --volumes", PROD],
    ["docker -H ssh://dev-box volume rm data", "D"],
    ["docker login -u me -p hunter2", REFUSED],
  ],
  kubectl: [
    ["kubectl get pods", "R0"],
    ["kubectl get secrets", "R0"],
    ["kubectl describe deploy api", "R0"],
    ["kubectl apply -f api.yml --dry-run=server", "R0"],
    ["kubectl get secret db -o yaml", "R1"],
    ["kubectl get secret db -oyaml", "R1"],
    ["kubectl get secret db --template={{.data.password}}", "R1"],
    ["kubectl get secret/db -o yaml", "R1"],
    ["kubectl get pods,secrets -o yaml", "R1"],
    ["kubectl get secrets -ojsonpath={.items}", "R1"],
    ["kubectl get all -o yaml", "R1"],
    ["kubectl logs api", "R1"],
    ["kubectl exec -it api -- sh", "R1"],
    ["kubectl --context dev apply -f api.yml", "P"],
    ["kubectl apply -f api.yml", "P"],
    ["kubectl rollout restart deploy/api", "P"],
    ["kubectl delete pod api", PROD],
    ["kubectl drain node-1", PROD],
  ],
  terraform: [
    ["terraform fmt", "R0"],
    ["terraform validate", "R0"],
    ["terraform version", "R0"],
    ["terraform plan", "R1"],
    ["terraform -chdir=infra plan -out=tf.plan", "R1"],
    ["terraform output", "R1"],
    ["terraform state pull", "R1"],
    ["terraform apply tf.plan", "P"],
    ["terraform apply", "P"],
    ["terraform destroy", PROD],
    ["terraform apply -destroy", PROD],
    ["terraform state rm aws_instance.api", PROD],
    ["terraform force-unlock 1234", PROD],
  ],
  ansible: [
    ["ansible-playbook site.yml --syntax-check", "R0"],
    ["ansible all -m ping", "R0"],
    ["ansible-playbook -i hosts site.yml --check --diff", "R1"],
    ["ansible-vault view group_vars/all/vault.yml", "R1"],
    ["ansible-inventory --graph", "R0"],
    ["ansible-inventory --graph --vars", "R1"],
    ["ansible-playbook -i hosts site.yml", "P"],
    ["ansible web -m shell -a 'systemctl restart api'", "P"],
  ],
  dns: [
    ["dig shop.example.com", null],
    ["curl -X POST https://api.cloudflare.com/client/v4/zones/z/dns_records -d '{}'", PROD],
    ["curl -X DELETE https://api.cloudflare.com/client/v4/zones/z/dns_records/r", PROD],
  ],
  pass: [
    ["pass", "R0"],
    ["pass ls", "R0"],
    ["pass list", "R0"],
    ["pass --version", "R0"],
    ["pass find shop", "R0"],
    ["pass search .env", "R0"],
    ["pass git log", "R0"],
    ["pass git log --name-only -- projects/shop-api", "R0"],
    ["pass git log --oneline --stat -n 5", "R0"],
    ["pass git ls-files projects/shop-api", "R0"],
    ["pass git ls-files -- projects/shop-api", "R0"],
    ["pass git ls-files -z --full-name projects/shop-api", "R0"],
    ["pass git log --name-only HEAD~3..HEAD -- projects/shop-api 2>&1", "R0"],
    ["pass git status", "R0"],
    ["pass git log --name-only $X -- projects/shop-api", "R1"],
    ["pass git log --name-only {-p,x}", "R1"],
    ["pass git log --name-only [-]p", "R1"],
    ["pass ls projects/shop-api/.env.dev.pass", "R1"],
    ["pass list projects/shop-api", "R1"],
    ["pass show", "R0"],
    ["pass -- -dev.pass", "R1"],
    ["pass -- find projects", "R1"],
    ["pass git show", "R1"],
    ["pass git show HEAD --stat", "R1"],
    ["pass git diff", "R1"],
    ["pass git diff --name-only", "R1"],
    ["pass git log -p", "R1"],
    ["pass git log --patch -- projects/shop-api", "R1"],
    ["pass git log -U1", "R1"],
    ["pass git log --cc", "R1"],
    ["pass git log -Svalue --oneline", "R1"],
    ["pass git log --textconv --name-only", "R1"],
    ["pass git log --output=/tmp/log --name-only", "R1"],
    ["pass git status -v", "R1"],
    ["pass git --no-pager show", "P"],
    ["pass git -c diff.gpg.textconv=cat log", REFUSED],
    ["pass git --git-dir=/tmp/x log -p", "P"],
    ["pass git blame projects/shop-api/.env.dev.pass.gpg", "P"],
    ["pass show projects/shop-api/.env.dev.pass", "R1"],
    ["pass projects/shop-api/.env.dev.pass", "R1"],
    ["pass grep DB_URL", "R1"],
    ["echo $(pass show projects/shop-api/.env.dev.pass)", "R1"],
    ["pass insert projects/new", "P"],
    ["pass generate projects/new 32", "P"],
    ["pass git push", "P"],
    ["pass rm -r projects/old", "D"],
    ["pass -c projects/shop-api/.env.dev.pass", REFUSED],
    ["pass otp mfa/aws", REFUSED],
  ],
  gpg: [
    ["gpg --list-keys", null],
    ["gpg --batch --with-colons --list-secret-keys", null],
    ["gpg -K", null],
    ["gpg --verify release.sig release.tgz", null],
    ["gpg --dearmor -o /tmp/key.gpg", null],
    ["gpg --import /tmp/key.asc", null],
    ["gpg --export -a someone", null],
    ["gpg --recv-keys 0xABCDEF", null],
    ["gpg -e -r someone notes.txt", null],
    ["gpg -ser someone notes.txt", null],
    ["gpg --detach-sign -o x.sig x.tgz", null],
    ["find . -name '*.sig' -exec gpg --verify {} ;", null],
    ["find / -name gpg -type f", null],
    ["find . -name '*.md' -exec grep -l gpg {} ;", null],
    ["gpg --show-keys /tmp/key.asc", null],
    ["gpg --list-packets /tmp/key.asc", null],
    ["command -v gpg", null],
    ["command -V gpg2", null],
    ["builtin command -pv gpg", null],
    ["command -v gpg >/dev/null && echo found", null],
    ["if command -v gpg >/dev/null; then echo found; fi", null],
    ["timeout 5 command -v gpg", null],
    ["node plugin/scripts/verify-secret.mjs init", null],
    ["node plugin/scripts/verify-secret.mjs set verify/pin --from /tmp/pin.txt", null],
    ["node plugin/scripts/verify-secret.mjs run --file PIN_FILE=verify/pin -- node helper.mjs", null],
    ["env -u command -v gpg -d store/entry.gpg", REFUSED],
    ["time -o command -v gpg -d store/entry.gpg", REFUSED],
    ["strace -o command -v gpg store/entry.gpg", REFUSED],
    ["xargs -I command -v gpg -d store/entry.gpg", REFUSED],
    ["command -v gpg && gpg -d store/entry.gpg", REFUSED],
    ["command gpg -d store/entry.gpg", REFUSED],
    ["command -p gpg store/entry.gpg", REFUSED],
    ["command env -v gpg -d store/entry.gpg", REFUSED],
    ["env -v gpg -d store/entry.gpg", REFUSED],
    ["find store -name '*.gpg' -execdir gpg -d {} ;", REFUSED],
    ["unbuffer gpg -d store/entry.gpg", REFUSED],
    ["gpg --show-session-key --list-packets store/entry.gpg", REFUSED],
    ["gpg --with-fingerprint /tmp/key.asc", REFUSED],
    ["gpg --export-secret-ssh-key personal-verify", REFUSED],
    ["gpg --send-keys 0xABCDEF", REFUSED],
    ["gpg --tofu-policy bad 0xABCDEF", REFUSED],
    ["gpg --quick-add-key 0xABCDEF", REFUSED],
    ["gpg -d store/entry.gpg", REFUSED],
    ["gpg --decrypt store/entry.gpg", REFUSED],
    ["gpg2 -qd store/entry.gpg", REFUSED],
    ["gpg --batch --quiet --decr store/entry.gpg", REFUSED],
    ["gpg --decrypt-files store/a.gpg store/b.gpg", REFUSED],
    ["gpg store/entry.gpg", REFUSED],
    ["gpg --batch --yes -o /tmp/out store/entry.gpg", REFUSED],
    ["gpg --list-keys --decrypt store/entry.gpg", REFUSED],
    ["cat store/entry.gpg | gpg -d", REFUSED],
    ["timeout 5 gpg -d store/entry.gpg", REFUSED],
    ["echo store/entry.gpg | xargs gpg -d", REFUSED],
    ["env GNUPGHOME=/tmp/g gpg -d store/entry.gpg", REFUSED],
    ["/usr/bin/gpg -d store/entry.gpg", REFUSED],
    ["bash -c 'gpg -d store/entry.gpg'", REFUSED],
    ["find store -name '*.gpg' -exec gpg -d {} ;", REFUSED],
    ["gpg --export-secret-keys -a", REFUSED],
    ["gpg --export-secret-subkeys", REFUSED],
    ["gpg --batch --passphrase '' --quick-generate-key personal-verify", REFUSED],
    ["gpg --full-generate-key", REFUSED],
    ["gpg --delete-secret-keys personal-verify", REFUSED],
    ["gpg --delete-keys personal-verify", REFUSED],
    ["gpg --edit-key personal-verify", REFUSED],
    ["gpg --passwd personal-verify", REFUSED],
  ],
  "curl and wget": [
    ["curl https://example.org/api", null],
    ["wget https://example.org/file.tgz", null],
  ],
  "wrappers and forms": [
    ["/usr/local/bin/aws s3 rm s3://b/k --profile dev_aws", "D"],
    ["sudo -u deploy docker restart api", "P"],
    ["timeout 30 aws s3 rm s3://b/k", PROD],
    ["echo k | xargs aws s3 rm", PROD],
    ["find . -name '*.txt' -exec aws s3 rm {} ;", "P"],
    ["bash -c 'aws s3 rm s3://b/k'", PROD],
    ["eval \"aws s3 ls\"", "X"],
    ["ls -la && git status", null],
    ["npm test", null],
  ],
};

const X_CAUSE = {
  "ssh a \"ssh b 'ssh c ssh d uptime'\"": /^tedy infra gate: the gate cannot check this command: on a: .*ssh nested more than \d+ deep\. Rewrite it/,
  "ssh -o ProxyCommand=nc dev-box uptime": /^tedy infra gate: the gate cannot check this command: an ssh -o option that runs a command\. Rewrite it/,
};

const classOf = (verdict) => (verdict === null ? null : verdict.allow ? "R0" : /both refuse it on a prod-tier or unknown target/.test(verdict.reason) ? PROD : /refused in every form/.test(verdict.reason) ? REFUSED : verdict.cls);

for (const [tool, rows] of Object.entries(ROWS)) {
  for (const [command, expected] of rows) {
    test(`${tool}: ${command} is ${expected ?? "not an infra command"}`, () => {
      assert.equal(classOf(evaluate(command, "/", inventory)), expected);
    });
  }
}

test("every refusal outside R0 names the runner form or says it is refused everywhere", () => {
  for (const rows of Object.values(ROWS)) {
    for (const [command, expected] of rows) {
      const verdict = evaluate(command, "/", inventory);
      if (!verdict || verdict.allow) continue;
      if (expected === PROD) assert.match(verdict.reason, /Draft the exact command and its preview for the user to run by hand/, command);
      else if (expected === REFUSED) assert.match(verdict.reason, /refused in every form, the runner included/, command);
      else if (expected === "X") assert.match(verdict.reason, X_CAUSE[command] ?? /code the gate cannot read/, command);
      else if (/^pass (?:insert|git push)\b/.test(command)) assert.match(verdict.reason, /infra-run\.mjs input <map>\/<environment> -- pass insert|`git -C <pass store> push` as a plain command/, command);
      else if (NO_RUNNER.test(command)) assert.match(verdict.reason, /infra-run\.mjs has no path for/, command);
      else assert.match(verdict.reason, new RegExp(`infra-run\\.mjs ${expected === "R1" ? "read" : "run"} <map>/<environment> -- `), command);
      if ((expected === "P" || expected === "D") && !NO_RUNNER.test(command) && !/^pass (?:insert|git push)\b/.test(command)) assert.match(verdict.reason, /infra-run\.mjs preview <map>\/<environment> -- .*--preview <hash>/, command);
    }
  }
});

test("a secret value flag accepts only a pass: entry or a file the runner made, and the refusal never repeats the value", () => {
  const runnerFile = join(stateDir(), "infra-secrets", "run-abc", "value");
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${runnerFile}`, "/", inventory)), "P");
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${join(stateDir(), "infra-secrets-other", "value")}`, "/", inventory)), REFUSED);
  assert.equal(classOf(evaluate(`aws ssm put-parameter --name /shop/db --value file://${join(stateDir(), "infra-secrets", "..", "value")}`, "/", inventory)), REFUSED);
  const literal = evaluate("aws ssm put-parameter --name /shop/db --value hunter2-literal-xyz", "/", inventory);
  assert.doesNotMatch(literal.reason, /hunter2-literal-xyz/);
  assert.match(literal.reason, /name the mapped pass entry as --value pass:<entry>/);
  assert.match(evaluate("aws ssm put-parameter --name /shop/db --value file:///dev/stdin", "/", inventory).reason, /child stdin is a socket/);
});

test("a raw pass insert names the runner input form, and a raw pass git push names the plain git push git-gate asks for", () => {
  const insert = evaluate("pass insert -m projects/shop-api/.env.dev.pass", "/", inventory);
  assert.match(insert.reason, /infra-run\.mjs input <map>\/<environment> -- pass insert -m projects\/shop-api\/\.env\.dev\.pass/);
  assert.match(insert.reason, /fills? (?:it|the file) in (?:their|your) own editor/);
  const push = evaluate("pass git push", "/", inventory);
  assert.match(push.reason, /run `git -C <pass store> push` as a plain command of its own; git-gate holds it for one-way \[AP-<8hex>\] approval/);
});

test("a pass read that can decrypt an entry names the name-only listing that is left, dotfile entries included", () => {
  for (const command of ["pass ls projects/shop-api", "pass show projects/shop-api/.env.dev.pass", "pass git show HEAD", "pass git log -p"]) {
    const verdict = evaluate(command, "/", inventory);
    assert.equal(verdict.cls, "R1", command);
    assert.match(verdict.reason, /prints? (?:a secret value|decrypted entries)/, command);
    assert.match(verdict.reason, /list entry names, dotfile entries included, with `pass git ls-files <folder>`/, command);
  }
  assert.match(evaluate("pass git diff", "/", inventory).reason, /`pass git log --name-only -- <folder>`/);
});

test("a gpg refusal names the route that is left: verify-secret.mjs run for a value, the user's own terminal for key work, a named command for the bare form", () => {
  const reason = (command) => evaluate(command, "/", inventory).reason;
  assert.match(reason("gpg -d store/entry.gpg"), /prints a secret.*verify-secret\.mjs run/);
  assert.match(reason("gpg --export-secret-keys"), /prints a secret.*verify-secret\.mjs run/);
  assert.match(reason("gpg --delete-secret-keys personal-verify"), /makes, changes, deletes or publishes a key.*the user's own terminal/);
  assert.match(reason("gpg store/entry.gpg"), /names no command.*decrypts.*name the command/);
  for (const command of ["gpg -d store/entry.gpg", "gpg --edit-key personal-verify", "gpg store/entry.gpg"]) assert.doesNotMatch(reason(command), /infra-run\.mjs (?:read|run|preview)/, command);
});

test("pass:<entry> is accepted only on ssm put-parameter --value, the one flag the runner substitutes", () => {
  const reason = evaluate("aws secretsmanager put-secret-value --secret-id shop/db --secret-string pass:projects/shop/db", "/", inventory).reason;
  assert.match(reason, /the runner hands a pass entry only to ssm put-parameter --value/);
  assert.doesNotMatch(reason, /--secret-string pass:<entry>/);
});

test("infra-run.mjs input only makes an empty file in the state dir, so it runs with no prompt, like preview", () => {
  for (const verb of ["input", "preview"]) assert.equal(evaluate(`node /x/plugin/scripts/infra-run.mjs ${verb} shop/prod -- pass insert -m projects/amplify-app/shop/prod/dotenv.pass`, "/", inventory, { settingsFile: "/nonexistent/settings.json" }), null, verb);
});
