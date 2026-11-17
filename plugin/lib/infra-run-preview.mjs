import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listOr } from "./deploy-tiers.mjs";
import { awsWords } from "./infra-classify-aws.mjs";
import { expandHome } from "./shell-segments.mjs";

export const shownArgv = (argv) => argv.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`)).join(" ");

export const previewHash = (fields) => createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 16);

const recordPath = (state, hash) => join(state, "infra-previews", `${hash}.json`);

export function writeRecord(state, record) {
  mkdirSync(join(state, "infra-previews"), { recursive: true });
  writeFileSync(recordPath(state, record.hash), `${JSON.stringify(record, null, 2)}\n`);
}

export function readRecord(state, hash) {
  if (!/^[0-9a-f]{16}$/.test(hash ?? "")) return null;
  try {
    return JSON.parse(readFileSync(recordPath(state, hash), "utf8"));
  } catch {
    return null;
  }
}

export const valueOf = (args, flag) => {
  const at = args.findIndex((word) => word === flag || word.startsWith(`${flag}=`));
  return at === -1 ? undefined : args[at].includes("=") ? args[at].slice(flag.length + 1) : args[at + 1];
};

const failed = (what, result) => ({ failure: `${what} failed (exit ${result.status}): ${result.stderr.trim().split("\n").at(-1) ?? ""}`.trim() });
const plain = (argv) => ({ text: "", shas: null, images: [], execArgv: argv });

async function terraformPreview({ execute, argv, env, state }) {
  const [, ...args] = argv;
  const chdir = args.filter((word) => /^-chdir=/.test(word));
  const rest = args.filter((word) => !/^-chdir=/.test(word));
  const [verb, ...after] = rest;
  if (verb !== "apply" && verb !== "destroy") return plain(argv);
  const destroy = verb === "destroy" || after.includes("-destroy");
  const saved = after.find((word) => !word.startsWith("-"));
  const options = after.filter((word) => word.startsWith("-") && !["-auto-approve", "-destroy", "-input=false"].includes(word));
  let plan = saved;
  if (!saved) {
    mkdirSync(join(state, "infra-plans"), { recursive: true });
    plan = join(state, "infra-plans", `${randomBytes(8).toString("hex")}.tfplan`);
    const planned = await execute("terraform", [...chdir, "plan", "-input=false", `-out=${plan}`, ...(destroy ? ["-destroy"] : []), ...options], { env });
    if (planned.status !== 0) return failed("terraform plan", planned);
  }
  const shown = await execute("terraform", [...chdir, "show", "-json", plan], { env });
  if (shown.status !== 0) return failed("terraform show -json", shown);
  let changes;
  try {
    changes = listOr(JSON.parse(shown.stdout).resource_changes)
      .filter((change) => !listOr(change?.change?.actions).every((action) => action === "no-op"))
      .map((change) => `${listOr(change.change.actions).join("+")} ${change.address}`);
  } catch (error) {
    return { failure: `terraform show -json printed no plan JSON (${error.message})` };
  }
  return { text: changes.join("\n") || "no changes", shas: null, images: [], execArgv: ["terraform", ...chdir, "apply", "-input=false", plan], plan: saved ? null : plan };
}

async function ansiblePreview({ execute, argv, env }) {
  const checked = await execute(argv[0], [...argv.slice(1), "--check", "--diff"], { env });
  return checked.status === 0 ? { ...plain(argv), text: checked.stdout } : failed("ansible-playbook --check --diff", checked);
}

const imagesIn = (text) => [...text.matchAll(/^\s*image:\s*["']?([^\s"']+)/gm)].map((match) => match[1]);

async function composePreview({ execute, argv, env }) {
  const [program, ...args] = argv;
  const stack = args.indexOf("stack");
  let configArgs;
  if (stack !== -1 && args[stack + 1] === "deploy") {
    const files = args.slice(stack + 2).flatMap((word, index, list) => (["-c", "--compose-file"].includes(list[index - 1]) ? ["-c", word] : /^--compose-file=/.test(word) ? ["-c", word.slice(15)] : []));
    configArgs = [...args.slice(0, stack), "stack", "config", ...files];
  } else {
    const up = args.indexOf("up");
    configArgs = [...args.slice(0, up), "config"];
  }
  const rendered = await execute(program, configArgs, { env });
  return rendered.status === 0 ? { ...plain(argv), text: rendered.stdout, images: imagesIn(rendered.stdout) } : failed(`${program} ${configArgs.slice(-1)[0]}`, rendered);
}

async function jenkinsPreview({ execute, argv, env, context, finding }) {
  const deploy = finding.deployTarget;
  const found = context.targets.find(({ target, value }) => target.name === deploy?.target && value === deploy?.env);
  if (!found) return { failure: `the build deploys ${deploy?.target ?? "a job"} with ${deploy?.env ?? "no environment value"}, which is not a target of ${context.spec}` };
  const { target, value } = found;
  const live = await execute(argv[0], ["last-build", target.job, "-p", `${target.env_param}=${value}`, "--sha-param", target.sha_param], { env });
  const sha = live.stdout.trim().split("\n")[0];
  if (live.status !== 0 || !sha) return live.status === 0 ? { failure: `jenkins last-build printed no SHA for ${target.job}` } : failed("jenkins last-build", live);
  return { ...plain(argv), text: `live ${sha}`, shas: { live: sha, deploy: deploy.sha ?? null, head: null } };
}

async function amplifyPreview({ execute, argv, env, context }) {
  const args = argv.slice(1);
  const app = valueOf(args, "--app-id");
  const branch = valueOf(args, "--branch-name");
  const commit = valueOf(args, "--commit-id");
  const found = context.targets.find(({ target, value }) => target.app === app && String(target.branch ?? "").replace("<env>", value) === branch);
  if (!found) return { failure: `app ${app} branch ${branch} is not a deploy target of ${context.spec}` };
  const jobs = await execute("aws", ["amplify", "list-jobs", "--app-id", app, "--branch-name", branch, "--max-items", "10", "--output", "json"], { env });
  if (jobs.status !== 0) return failed("aws amplify list-jobs", jobs);
  let live;
  try {
    live = listOr(JSON.parse(jobs.stdout).jobSummaries).find((job) => job?.status === "SUCCEED")?.commitId ?? null;
  } catch (error) {
    return { failure: `aws amplify list-jobs printed no JSON (${error.message})` };
  }
  const repo = join(expandHome(String(listOr(context.map.paths)[0] ?? "")), found.target.repo);
  const remote = await execute("git", ["-C", repo, "ls-remote", "origin", `refs/heads/${branch}`], { env });
  const head = remote.stdout.trim().split(/\s+/)[0];
  if (remote.status !== 0 || !head) return remote.status === 0 ? { failure: `origin of ${repo} has no branch ${branch}` } : failed("git ls-remote", remote);
  return { ...plain(argv), text: `live ${live}\nhead ${head}`, shas: { live, deploy: commit ?? head, head } };
}

export function preflight(options) {
  const { argv, finding } = options;
  const [program, ...args] = argv;
  if (program === "terraform") return terraformPreview(options);
  if (program === "ansible-playbook" && finding.cls !== "R0" && finding.cls !== "R1") return ansiblePreview(options);
  if (!finding.deploy) return Promise.resolve(plain(argv));
  if (program === "jenkins" || program === "jenkins-cli") return jenkinsPreview(options);
  if (program === "aws" && awsWords(args).service === "amplify") return amplifyPreview(options);
  if ((program === "docker" || program === "docker-compose") && (args.includes("up") || args.includes("stack"))) return composePreview(options);
  const image = valueOf(args, "--image");
  return Promise.resolve({ ...plain(argv), images: image ? [image] : [] });
}

const pins = (tag, sha) => [...String(tag).matchAll(/[0-9a-f]{7,40}/g)].some((match) => sha.startsWith(match[0]));

export function pinCheck(preview, sha) {
  if (preview.shas) {
    const deploy = preview.shas.deploy ?? "";
    return deploy === sha || (deploy.length >= 7 && sha.startsWith(deploy)) ? null : `the command deploys ${deploy || "no SHA"}, not --sha ${sha}`;
  }
  const tags = preview.images.map((image) => image.slice(image.lastIndexOf(":") + 1));
  return tags.some((tag) => pins(tag, sha)) ? null : `no image the deploy names is tagged with --sha ${sha} (${preview.images.join(", ") || "no image"})`;
}
