import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listOr } from "./deploy-tiers.mjs";
import { packOf } from "./deployers.mjs";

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

const canonical = (value) => (Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value);
const scalar = (value) => value === null || ["string", "number", "boolean"].includes(typeof value);
const shownValue = (value) => (value === undefined ? "absent" : JSON.stringify(value));

function attributeDiff(change) {
  const before = change.before && typeof change.before === "object" ? change.before : {};
  const after = change.after && typeof change.after === "object" ? change.after : {};
  const sensitive = (key) => Boolean(change.before_sensitive?.[key] || change.after_sensitive?.[key]);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]) || change.after_unknown?.[key])
    .map((key) => (sensitive(key) ? `${key} (sensitive)` : change.after_unknown?.[key] ? `${key} (known after apply)` : scalar(before[key] ?? null) && scalar(after[key] ?? null) ? `${key} ${shownValue(before[key])} -> ${shownValue(after[key])}` : `${key} (changed)`))
    .join(", ");
}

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
    mkdirSync(join(state, "infra-plans"), { recursive: true, mode: 0o700 });
    plan = join(state, "infra-plans", `${randomBytes(8).toString("hex")}.tfplan`);
    const planned = await execute("terraform", [...chdir, "plan", "-input=false", `-out=${plan}`, ...(destroy ? ["-destroy"] : []), ...options], { env });
    if (planned.status !== 0) {
      rmSync(plan, { force: true });
      return failed("terraform plan", planned);
    }
  }
  const shown = await execute("terraform", [...chdir, "show", "-json", plan], { env });
  if (shown.status !== 0) {
    if (!saved) rmSync(plan, { force: true });
    return failed("terraform show -json", shown);
  }
  let planned;
  try {
    planned = JSON.parse(shown.stdout);
  } catch (error) {
    if (!saved) rmSync(plan, { force: true });
    return { failure: `terraform show -json printed no plan JSON (${error.message})` };
  }
  const changes = listOr(planned.resource_changes).filter((change) => !listOr(change?.change?.actions).every((action) => action === "no-op"));
  const text = changes.map((change) => [`${listOr(change.change.actions).join("+")} ${change.address}`, attributeDiff(change.change)].filter(Boolean).join(": ")).join("\n") || "no changes";
  const pinned = JSON.stringify(canonical({ changes: changes.map(({ address, change }) => ({ address, change })), outputs: planned.output_changes ?? null }));
  return { text, pinned, shas: null, images: [], execArgv: ["terraform", ...chdir, "apply", "-input=false", plan], plan: saved ? null : plan };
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

async function packPreview(options) {
  const { kind } = options.finding.deployTarget;
  const pack = packOf(kind);
  if (!pack) return { failure: `target kind ${kind} has no installed deployer pack` };
  const read = await pack.preflight(options);
  return read.failure ? read : { ...plain(options.argv), ...read };
}

export function preflight(options) {
  const { argv, finding } = options;
  const [program, ...args] = argv;
  if (program === "terraform") return terraformPreview(options);
  if (program === "ansible-playbook" && finding.cls !== "R0" && finding.cls !== "R1") return ansiblePreview(options);
  if (!finding.deploy) return Promise.resolve(plain(argv));
  if (finding.deployTarget) return packPreview(options);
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
  if (!preview.images.length) return "this deploy matches no target in the map's deploy block, so the runner cannot pin its SHA; deploy through the target's own job";
  const tags = preview.images.map((image) => image.slice(image.lastIndexOf(":") + 1));
  return tags.some((tag) => pins(tag, sha)) ? null : `no image the deploy names is tagged with --sha ${sha} (${preview.images.join(", ") || "no image"})`;
}
