import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const bin = basename(process.argv[1]);
const args = process.argv.slice(2);
const env = process.env;
const stdin = (() => {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
})();
const kept = ["AWS_PROFILE", "AWS_REGION", "DOCKER_HOST", "JENKINS_URL", "JENKINS_CREDENTIALS_FILE", "PASSWORD_STORE_DIR", "AWS_ACCESS_KEY_ID", "KUBECONFIG"];
appendFileSync(env.FAKE_LOG, `${JSON.stringify({ bin, args, env: Object.fromEntries(kept.filter((key) => key in env).map((key) => [key, env[key]])), stdin })}\n`);
const exitCode = Number(env[`FAKE_EXIT_${bin.toUpperCase()}`] ?? env.FAKE_EXIT ?? 0);
const out = (text) => process.stdout.write(text);
const has = (...words) => words.every((word) => args.includes(word));
const value = (flag) => args.find((word) => word.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? args[args.indexOf(flag) + 1];
const ACCOUNTS = { dev_aws: "210987654321", shop_aws: "123456789012" };

if (bin === "aws") {
  if (has("sts", "get-caller-identity")) out(JSON.stringify({ Account: env.FAKE_ACCOUNT ?? ACCOUNTS[env.AWS_PROFILE] ?? "000000000000" }));
  else if (has("secretsmanager", "get-secret-value")) out(JSON.stringify({ Name: "shop/db", SecretString: "DB_URL=postgres://u:FAKEPASS-123@h/db\nAPI_KEY=fake-api-key-456" }));
  else if (has("ssm", "get-parameter")) out(JSON.stringify({ Parameter: { Name: value("--name"), Type: "SecureString", Value: env.FAKE_TARGET ?? env.FAKE_SECRET } }));
  else if (has("amplify", "list-jobs")) out(JSON.stringify({ jobSummaries: [{ status: "FAILED", commitId: "1".repeat(40) }, { status: "SUCCEED", commitId: env.FAKE_LIVE }] }));
  else if (has("ssm", "put-parameter")) {
    const source = value("--value");
    let loaded = source;
    if (source?.startsWith("file://")) {
      try {
        loaded = readFileSync(source.slice("file://".length), "utf8");
      } catch (error) {
        process.stderr.write(`aws: [ERROR]: Unable to load paramfile ${source}: ${error.code}\n`);
        process.exit(252);
      }
      appendFileSync(env.FAKE_LOG, `${JSON.stringify({ bin: "aws-paramfile", mode: (statSync(source.slice("file://".length)).mode & 0o777).toString(8), sameAsSecret: loaded === env.FAKE_SECRET })}\n`);
    }
    out(`${loaded}\n${Buffer.from(loaded).toString("base64")}\n${encodeURIComponent(loaded)}\n{"Version":3}\n`);
    if (env.FAKE_PUT_EXIT) process.exit(Number(env.FAKE_PUT_EXIT));
  }
  else if (has("ec2", "start-instances")) out("started\n");
  else out("ok\n");
} else if (bin === "terraform") {
  const plan = args.find((word) => word.startsWith("-out="))?.slice(5);
  if (args.includes("plan")) {
    writeFileSync(plan, env.FAKE_PLAN ?? "create aws_s3_bucket.assets");
    out("Plan: 1 to add\n");
  } else if (has("show", "-json")) {
    const [action, address, after = "{}"] = readFileSync(args.at(-1), "utf8").split(" ");
    const change = { actions: [action], before: action === "update" ? { acl: "private", password: "FAKE-OLD-PW" } : null, after: JSON.parse(after), after_sensitive: { password: true } };
    out(JSON.stringify({ resource_changes: [{ address, change }, { address: "aws_iam_role.same", change: { actions: ["no-op"] } }], output_changes: {} }));
  } else if (args.includes("apply")) out(`Apply complete: ${readFileSync(args.at(-1), "utf8")}\n`);
  else out("ok\n");
} else if (bin === "ansible-playbook") {
  out(args.includes("--check") ? `TASK [deploy] changed: [web] ${env.FAKE_CHECK ?? "v1"}\n` : "PLAY RECAP applied\n");
} else if (bin === "docker") {
  if (args.includes("config")) out(`services:\n  api:\n    image: shop/api:${env.FAKE_TAG ?? "latest"}\n`);
  else out(`docker ${args.join(" ")}\n`);
} else if (bin === "pass") {
  if (args[0] === "init" && exitCode === 0) {
    mkdirSync(env.PASSWORD_STORE_DIR, { recursive: true });
    writeFileSync(join(env.PASSWORD_STORE_DIR, ".gpg-id"), `${args[1]}\n`);
  }
  if (args[0] === "insert" && exitCode === 0 && !env.FAKE_SKIP_INSERT) {
    const entry = args.at(-1);
    mkdirSync(join(env.PASSWORD_STORE_DIR, entry, ".."), { recursive: true });
    writeFileSync(join(env.PASSWORD_STORE_DIR, `${entry}.gpg`), "fake encrypted placeholder");
  }
  if (args[0] !== "insert") out(`${env.FAKE_SECRET ?? "DB_PASSWORD=fake-s3cr3t-value\nTOKEN=fake-token-789"}\n`);
} else if (bin === "gpg") {
  if (args.includes("--list-keys")) {
    const known = JSON.parse(env.FAKE_GPG_KEYS ?? "{}");
    const ids = args.slice(args.indexOf("--") + 1);
    for (const id of ids) if (known[id]) out(`pub:u:4096:1:${known[id].fingerprint.slice(-16)}:1700000000:::u:::scESC:\nfpr:::::::::${known[id].fingerprint}:\nuid:u::::1700000000::${"0".repeat(40)}::${known[id].uid}::::::::::0:\n`);
    if (exitCode === 0 && ids.some((id) => !known[id])) process.exit(2);
  } else out(env.FAKE_GPG ?? "");
} else if (bin === "ssh") {
  out(`ssh ${value("-p") ?? ""} ${args.join(" ")}\n`);
}
process.exit(exitCode);
