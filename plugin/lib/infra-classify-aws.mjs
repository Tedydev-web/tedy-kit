import { join, resolve } from "node:path";
import { stateDir } from "./state-dir.mjs";

const VALUE_GLOBALS = new Set(["--profile", "--region", "--endpoint-url", "--output", "--query", "--color", "--ca-bundle", "--cli-read-timeout", "--cli-connect-timeout", "--cli-binary-format"]);

const SERVICES = new Set(
  "acm apigateway apigatewayv2 application-autoscaling appsync athena autoscaling backup batch budgets ce cloudformation cloudfront cloudtrail cloudwatch codeartifact codebuild codecommit codedeploy codepipeline cognito-identity cognito-idp configservice configure dax dlm docdb ds dynamodb ebs ec2 ec2-instance-connect ecr ecr-public ecs efs eks elasticache elasticbeanstalk elb elbv2 emr es events firehose glacier glue guardduty health iam identitystore inspector2 kafka kinesis kms lambda lightsail logs mq neptune opensearch organizations pricing rds redshift resourcegroupstaggingapi route53 route53domains s3 s3api scheduler secretsmanager securityhub servicequotas ses sesv2 sns sqs ssm sso sso-admin stepfunctions storagegateway sts support transfer waf wafv2 xray"
    .split(" "),
);

const SPECIFIC = new Map(
  Object.entries({
    R0: "sts get-caller-identity|sts decode-authorization-message|configure list|configure list-profiles|cloudformation get-template|cloudformation get-template-summary|cloudformation validate-template|ssm describe-parameters|iam simulate-principal-policy|iam simulate-custom-policy|iam generate-credential-report|iam get-credential-report",
    R1: "secretsmanager get-secret-value|secretsmanager batch-get-secret-value|ssm get-parameter|ssm get-parameters|ssm get-parameters-by-path|ssm get-parameter-history|ssm get-command-invocation|kms decrypt|kms generate-data-key|kms generate-data-key-pair|ec2 get-password-data|ec2 get-console-output|ec2 get-console-screenshot|ec2 describe-launch-template-versions|lambda get-function|lambda get-function-configuration|codebuild batch-get-projects|ecs describe-task-definition|lambda list-functions|cognito-idp describe-user-pool-client|elasticbeanstalk describe-configuration-settings|batch describe-job-definitions|autoscaling describe-launch-configurations|appsync list-api-keys|logs filter-log-events|logs get-log-events|logs tail|logs get-query-results|dynamodb scan|dynamodb query|dynamodb get-item|dynamodb batch-get-item|configure get|s3api get-object|s3api select-object-content",
    P: "ssm put-parameter|ssm send-command|ssm start-session|ssm start-automation-execution|secretsmanager put-secret-value|secretsmanager create-secret|secretsmanager update-secret|secretsmanager restore-secret|secretsmanager rotate-secret|route53 change-resource-record-sets|logs start-query|logs start-live-tail",
  }).flatMap(([cls, forms]) => forms.split("|").map((form) => [form, cls])),
);

const MINTS = new Set(
  "sts assume-role|sts assume-role-with-saml|sts assume-role-with-web-identity|sts get-session-token|sts get-federation-token|sso get-role-credentials|sso login|sso logout|iam create-access-key|ecr get-login-password|ecr get-authorization-token|ecr-public get-login-password|ecr-public get-authorization-token|eks get-token|rds generate-db-auth-token|codeartifact login|codeartifact get-authorization-token|configure export-credentials|configure set|configure sso|configure import|s3 presign|cloudfront sign|lambda invoke|sqs receive-message".split("|"),
);

const ALWAYS_PROD = new Set(["iam", "organizations", "route53domains", "kms", "sso-admin", "identitystore"]);
const DNS_SERVICES = new Set(["route53", "route53domains"]);
const READ_PREFIX = /^(?:describe-|list-)/;
const SECRET_READ_PREFIX = /^(?:get-|batch-get-)/;
const DESTROY_PREFIX = /^(?:delete-|terminate-|remove-|purge-|deregister-)/;
const WRITE_PREFIX = /^(?:create-|put-|update-|start-|stop-|tag-|untag-|modify-|attach-|detach-|associate-|disassociate-|register-|enable-|disable-|set-|run-|reboot-|restore-|copy-|import-|export-|send-|publish-|add-|authorize-|revoke-|replace-|reset-|upload-|change-|accept-|reject-|cancel-|request-|rotate-|execute-|invoke-|apply-|allocate-|release-|assign-|unassign-|increase-|decrease-|deploy$|test-)/;
const S3_FLAGS = new Set(["--recursive", "--dryrun", "--quiet", "--no-progress", "--only-show-errors", "--delete", "--exact-timestamps", "--size-only", "--follow-symlinks", "--no-follow-symlinks", "--force", "--no-guess-mime-type", "--ignore-glacier-warnings", "--force-glacier-transfer", "--no-paginate", "--debug", "--no-verify-ssl", "--no-sign-request"]);

const SECRET_FLAGS = ["--secret-string", "--secret-binary"];
const DB_PASSWORD = ["--master-user-password"];
const SECRET_VALUE_FLAGS = new Map([
  ["ssm put-parameter", ["--value"]],
  ["secretsmanager put-secret-value", SECRET_FLAGS],
  ["secretsmanager create-secret", SECRET_FLAGS],
  ["secretsmanager update-secret", SECRET_FLAGS],
  ["kms encrypt", ["--plaintext"]],
  ["rds create-db-instance", DB_PASSWORD],
  ["rds modify-db-instance", DB_PASSWORD],
  ["rds create-db-cluster", DB_PASSWORD],
  ["rds modify-db-cluster", DB_PASSWORD],
  ["lambda create-function", ["--environment"]],
  ["lambda update-function-configuration", ["--environment"]],
  ["ecs register-task-definition", ["--container-definitions"]],
]);
const INPUT_FLAGS = ["--cli-input-json", "--cli-input-yaml"];
export const RUNNER_SECRET_DIR = "infra-secrets";
const PASS_FORM = "ssm put-parameter";
const PASS_FLAG = "--value";

const flagValues = (words, flag) => words.flatMap((word, index) => (word === flag ? [words[index + 1] ?? ""] : word.startsWith(`${flag}=`) ? [word.slice(flag.length + 1)] : []));

export function literalSecret(form, words, state = stateDir()) {
  const flags = SECRET_VALUE_FLAGS.get(form);
  if (!flags) return null;
  const runnerDir = join(resolve(state), RUNNER_SECRET_DIR);
  for (const flag of [...flags, ...INPUT_FLAGS]) {
    for (const value of flagValues(words, flag)) {
      const substituted = form === PASS_FORM && flag === PASS_FLAG;
      if (value.startsWith("pass:") && substituted) continue;
      const file = value.match(/^fileb?:\/\/(.*)$/)?.[1];
      if ((file === "/dev/stdin" || file === "-") && substituted) return `aws ${form} ${flag} ${value} cannot reach the CLI from the runner, whose child stdin is a socket the CLI cannot open as a paramfile; name the mapped pass entry as ${flag} pass:<entry>, and the runner writes it to a temp file of its own`;
      if (file !== undefined && resolve(file).startsWith(`${runnerDir}/`)) continue;
      const shown = file === undefined ? "a literal value" : `${value.slice(0, value.indexOf("://") + 3)}<a file the runner did not make>`;
      return `aws ${form} ${flag} with ${shown} puts a secret in the command line or in a file the agent can write; ${substituted ? `name the mapped pass entry as ${flag} pass:<entry> instead` : `the runner hands a pass entry only to ${PASS_FORM} ${PASS_FLAG}, so tell the user what this write needs and let them run it`}`;
    }
  }
  return null;
}

export function awsWords(args) {
  const words = [];
  let profile = null;
  let endpoint = false;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    const [name, inline] = token.startsWith("--") && token.includes("=") ? [token.slice(0, token.indexOf("=")), token.slice(token.indexOf("=") + 1)] : [token, undefined];
    if (VALUE_GLOBALS.has(name)) {
      const value = inline ?? args[index + 1];
      if (inline === undefined) index += 1;
      if (name === "--profile") profile = value ?? "";
      if (name === "--endpoint-url") endpoint = true;
      continue;
    }
    words.push(token);
  }
  const positional = words.filter((word) => !word.startsWith("-"));
  return { service: positional[0], op: positional[1], words, profile, endpoint };
}

function s3Paths(words) {
  const paths = [];
  let seen = 0;
  for (let index = 0; index < words.length; index += 1) {
    const token = words[index];
    if (seen < 2) seen += token.startsWith("-") ? 0 : 1;
    else if (!token.startsWith("-")) paths.push(token);
    else if (!S3_FLAGS.has(token) && !token.includes("=")) index += 1;
  }
  return paths;
}

function s3Class(op, words) {
  if (op === "ls") return ["R0", "s3 ls lists names"];
  if (op === "rm" || op === "rb" || op === "mv") return ["D", `s3 ${op} deletes objects`];
  if (op === "mb" || op === "website") return ["M", `s3 ${op} changes a bucket`];
  if (op !== "cp" && op !== "sync") return null;
  const [source = "", destination = ""] = s3Paths(words);
  const remote = (path) => path.startsWith("s3://");
  if (op === "sync" && words.some((word) => word === "--delete")) return ["D", "s3 sync --delete deletes objects"];
  if (remote(destination)) return ["M", `s3 ${op} writes to S3`];
  if (remote(source)) return ["R1", `s3 ${op} downloads object data`];
  return ["P", `s3 ${op} with no s3:// side is a form the gate does not know`];
}

export function classifyAws(args, operations = {}, state) {
  const { service, op, words, profile, endpoint } = awsWords(args);
  const target = profile === null ? null : { kind: "profile", name: profile };
  const files = words.filter((word) => /^fileb?:\/\//.test(word) || /=fileb?:\/\//.test(word)).map((word) => word.replace(/^[^=]*=/, ""));
  const guarded = (cls) => ({ ...(ALWAYS_PROD.has(service) && cls !== "R0" && cls !== "R1" && { iam: true }), ...(DNS_SERVICES.has(service) && cls !== "R0" && cls !== "R1" && { dns: true }) });
  const verdict = (cls, why, extra = {}) => ({ tool: "aws", cls, why, target, files, ...guarded(cls), ...extra });
  if (endpoint) return verdict("P", "aws --endpoint-url sends signed requests to another host", { refused: true });
  if (service === undefined) return verdict("P", "aws with no service is a form the gate does not know");
  const form = `${service} ${op ?? ""}`.trim();
  const extra = Object.hasOwn(operations, form) ? operations[form] : null;
  if (extra?.refused || MINTS.has(form) || service === "login" || service === "logout") return verdict("P", `aws ${form} mints or prints credentials, runs code or changes local AWS config`, { refused: true });
  if (form === "configure get" && words.some((word) => /secret|session_token/i.test(word))) return verdict("P", "aws configure get prints a credential", { refused: true });
  const literal = literalSecret(form, words, state);
  if (literal) return verdict("P", literal, { refused: true, secretInArgv: true });
  if (!SERVICES.has(service) && !Object.keys(operations).some((known) => known.startsWith(`${service} `))) return verdict("P", `aws ${service} is not a service the gate knows, so it may be a CLI alias`);
  if (words.includes("--cli-input-json") || words.includes("--cli-input-yaml") || words.some((word) => /^--cli-input-(json|yaml)=/.test(word))) return verdict("P", `aws ${form} takes its parameters from --cli-input-*, which hides them`);
  if (op === undefined) return verdict(service === "configure" ? "R0" : "P", service === "configure" ? "aws configure prompts" : `aws ${service} with no operation`);
  if (op === "help" || op === "wait" || words.includes("--generate-cli-skeleton")) return verdict("R0", `aws ${form} reads metadata`);
  if (service === "ec2" && words.includes("--dry-run")) return verdict("R0", "an ec2 --dry-run changes nothing");
  if (form === "ec2 describe-instance-attribute" && words.some((word) => /userData/i.test(word))) return verdict("R1", "ec2 user data often holds secrets");
  if (extra) return verdict(extra.cls, `aws ${form}${extra.why ? `: ${extra.why}` : ""}`, extra.deploy ? { deploy: true } : {});
  if (SPECIFIC.has(form)) return verdict(SPECIFIC.get(form), `aws ${form}`);
  if (service === "s3") {
    const s3 = s3Class(op, words);
    if (s3) return verdict(...s3);
  }
  if (READ_PREFIX.test(op)) return verdict("R0", `aws ${form} reads metadata`);
  if (service === "s3api" && /^(?:get-bucket-|head-)/.test(op)) return verdict("R0", `aws ${form} reads metadata`);
  if (service === "ce" && op.startsWith("get-")) return verdict("R0", `aws ${form} reads cost data`);
  if (SECRET_READ_PREFIX.test(op)) return verdict("R1", `aws ${form} can return secret or customer data`);
  if (DESTROY_PREFIX.test(op)) return verdict("D", `aws ${form} deletes`);
  if (WRITE_PREFIX.test(op)) return ALWAYS_PROD.has(service) ? verdict("P", `aws ${form} changes ${service}`) : verdict("M", `aws ${form} changes state`);
  return verdict("P", `aws ${form} is an operation the gate does not know`);
}
