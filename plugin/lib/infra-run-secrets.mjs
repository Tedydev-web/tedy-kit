import { redact } from "./api-request.mjs";
import { awsWords } from "./infra-classify-aws.mjs";
import { packSecretReads, packSyncs } from "./deployers.mjs";
import { valueOf } from "./infra-run-preview.mjs";

const SECRET_FIELDS = new Set(["SecretString", "SecretBinary", "Value", "value", "PasswordData", "Plaintext", "basicAuthCredentials", "ClientSecret", "UserData", "id"]);
const SECRET_MAPS = new Set(["Variables", "environmentVariables"]);
export const SECRET_VALUE_READS = new Set([
  "secretsmanager get-secret-value",
  "secretsmanager batch-get-secret-value",
  "ssm get-parameter",
  "ssm get-parameters",
  "ssm get-parameters-by-path",
  "ssm get-parameter-history",
  "ec2 get-password-data",
  "kms decrypt",
  "lambda get-function",
  "lambda get-function-configuration",
  "ecs describe-task-definition",
  "lambda list-functions",
  "cognito-idp describe-user-pool-client",
  "elasticbeanstalk describe-configuration-settings",
  "batch describe-job-definitions",
  "autoscaling describe-launch-configurations",
  "appsync list-api-keys",
  ...packSecretReads(),
]);
const NAME_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const HIDDEN_TEXT = "*** (this output holds secret values and is not JSON, so none of it is shown; run it with --output json to see the names)\n";

export function secretForms(value) {
  const parts = [value, ...value.split(/\r?\n/).map((line) => (NAME_LINE.test(line) ? line.slice(line.indexOf("=") + 1).trim().replace(/^(['"])(.*)\1$/, "$2") : line.trim()))];
  const forms = parts.filter((part) => part.length >= 4).flatMap((part) => {
    const base64 = Buffer.from(part).toString("base64");
    return [part, base64, base64.replace(/=+$/, ""), encodeURIComponent(part)];
  });
  return [...new Set(forms)];
}

const shapeRedact = (text, kept) => {
  const [first, ...rest] = kept;
  return first === undefined ? redact(text) : text.split(first).map((piece) => shapeRedact(piece, rest)).join(first);
};

export function redactor(values, kept = new Set()) {
  const forms = values.flatMap(secretForms).sort((a, b) => b.length - a.length);
  return (text) => shapeRedact(forms.reduce((out, form) => out.split(form).join("***"), String(text ?? "")), [...kept].filter((sha) => /^[0-9a-f]{7,40}$/.test(sha ?? "") && !forms.includes(sha)));
}

function names(value) {
  if (typeof value !== "string") return "***";
  const lines = value.split(/\r?\n/).flatMap((line) => [line.match(NAME_LINE)?.[1]].filter(Boolean));
  if (lines.length) return lines.map((name) => `${name}=***`).join("\n");
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return Object.keys(parsed).map((name) => `${name}=***`).join("\n");
  } catch {
    return `*** (${value.length} characters)`;
  }
  return `*** (${value.length} characters)`;
}

function project(node) {
  if (Array.isArray(node)) return node.map(project);
  if (!node || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => {
      if (SECRET_FIELDS.has(key)) return [key, names(value)];
      if (SECRET_MAPS.has(key) && value && typeof value === "object") return [key, Object.fromEntries(Object.keys(value).map((name) => [name, "***"]))];
      return [key, project(value)];
    }),
  );
}

export function projectSecrets(text) {
  try {
    return `${JSON.stringify(project(JSON.parse(text)), null, 2)}\n`;
  } catch {
    return HIDDEN_TEXT;
  }
}

export function secretFor(context, argv) {
  const [program, ...args] = argv;
  const aws = program === "aws" ? awsWords(args) : null;
  const parameter = aws?.service === "ssm" && aws.op === "put-parameter" ? valueOf(args, "--name") : undefined;
  const syncs = Object.entries(packSyncs());
  const packMatch = (sync) => syncs.some(([prefix, matches]) => sync.startsWith(`${prefix}:`) && matches(argv, sync.slice(prefix.length + 1)));
  const match = context.secrets.find((secret) => typeof secret.sync === "string" && ((parameter !== undefined && secret.sync === `ssm:${parameter}`) || packMatch(secret.sync)));
  if (!match) return parameter === undefined ? null : { refusal: `${context.spec} maps no pass entry to ssm:${parameter}` };
  if (!String(match.source).startsWith("pass:")) return { refusal: `secret source ${match.source} is not a pass: entry` };
  if (!context.passRoot) return { refusal: "infra.json names no pass.root, so the runner cannot read the secret" };
  const entry = passEntry(match.source);
  if (parameter === undefined) return { entry, sync: match.sync };
  const named = valueOf(args, "--value");
  if (!named?.startsWith("pass:")) return { refusal: `name the mapped pass entry as --value ${match.source.replace(/\.gpg$/, "")}; the runner writes it to a temp file of its own and passes that file to aws` };
  if (passEntry(named) !== entry) return { refusal: `--value ${named} is not the pass entry ${context.spec} maps to ${match.sync} (${match.source})` };
  return { entry, sync: match.sync, flag: "--value" };
}

const passEntry = (source) => String(source).slice("pass:".length).replace(/\.gpg$/, "");

export const withFlag = (argv, flag, value) => argv.map((word, index) => (argv[index - 1] === flag ? value : word.startsWith(`${flag}=`) ? `${flag}=${value}` : word));
