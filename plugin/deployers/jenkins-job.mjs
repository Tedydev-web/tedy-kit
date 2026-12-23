import { infraEntry, isObject, listOr, objectOr, refName } from "../lib/deploy-tiers.mjs";
import { httpRequest, positionals } from "../lib/infra-classify-tools.mjs";
import { expandHome } from "../lib/shell-segments.mjs";
import { MULTIBRANCH, SECTION } from "./jenkins-job-meta.mjs";
import { jenkinsClient, jobName } from "./jenkins-rest-client.mjs";

const CLI_VALUE_FLAGS = new Set(["-s", "-auth", "-i", "-user", "-logger", "-bearer"]);
const CLI = new Map([
  ...[..."who-am-i list-jobs get-job version help list-plugins list-views get-view get-node session-id".split(" ")].map((verb) => [verb, "R0"]),
  ...[..."console last-build list-credentials list-credentials-as-xml get-credentials-as-xml list-changes".split(" ")].map((verb) => [verb, "R1"]),
  ...[..."create-job update-job copy-job enable-job disable-job reload-job set-build-description set-build-display-name create-view update-view create-node update-node connect-node disconnect-node offline-node online-node quiet-down cancel-quiet-down clear-queue stop-builds".split(" ")].map((verb) => [verb, "M"]),
  ...[..."reload-configuration restart safe-restart shutdown safe-shutdown install-plugin update-secret-file import-credentials-as-xml create-credentials-by-xml update-credentials-by-xml create-credentials-domain-by-xml update-credentials-domain-by-xml".split(" ")].map((verb) => [verb, "P"]),
  ...[..."delete-job delete-builds delete-node delete-view delete-credentials delete-credentials-domain".split(" ")].map((verb) => [verb, "D"]),
]);
const CLI_PROGRAMS = new Set(["jenkins", "jenkins-cli"]);
const CLI_JAR = /jenkins-cli[^/]*\.jar$/;

export const programs = ["jenkins", "jenkins-cli"];

export function cliWords(args) {
  const flags = new Map();
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) {
    if (CLI_VALUE_FLAGS.has(args[at])) {
      flags.set(args[at], args[at + 1] ?? "");
      at += 2;
    } else at += 1;
  }
  const [verb, ...rest] = args.slice(at);
  const params = {};
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] !== "-p") continue;
    const pair = rest[index + 1] ?? "";
    if (pair.includes("=")) params[pair.slice(0, pair.indexOf("="))] = pair.slice(pair.indexOf("=") + 1);
    index += 1;
  }
  return { flags, verb, job: positionals(rest, new Set(["-p", "-c", "-f", "-v", "-w", "-s"]))[0], params };
}


function targetForJob(inventory, job) {
  if (job === undefined) return null;
  const wanted = jobName(job);
  const pairs = listOr(inventory?.maps)
    .filter(isObject)
    .flatMap((map) => listOr(map.deploy?.targets).filter((target) => isObject(target) && target.job !== undefined).map((target) => ({ map, target, root: jobName(target.job) })));
  const exact = pairs.find(({ root }) => root === wanted);
  if (exact) return { map: exact.map, target: exact.target };
  const branch = pairs.find(({ target, root }) => target.kind === MULTIBRANCH && wanted.startsWith(`${root}/`));
  return branch ? { map: branch.map, target: branch.target, branch: wanted.slice(branch.root.length + 1) } : null;
}

function buildVerdict(job, params, inventory, verdict) {
  const found = targetForJob(inventory, job);
  if (!found) return verdict("P", `jenkins build of ${job ?? "a job"} no map lists, so it counts as prod`);
  const { map, target, branch } = found;
  const deployTarget = branch === undefined ? { kind: target.kind, map: map.name, target: target.name, env: params[target.env_param], sha: params[target.sha_param] } : { kind: target.kind, map: map.name, target: target.name, env: branch };
  return verdict("P", `jenkins build of ${job} deploys ${target.name}`, { deploy: true, deployTarget });
}

function classifyCli(args, inventory) {
  const { flags, verb, job, params } = cliWords(args);
  const verdict = (cls, why, extra = {}) => ({ tool: "jenkins", target: null, cls, why, ...extra });
  if (flags.has("-bearer") || (flags.has("-auth") && !flags.get("-auth").startsWith("@"))) return verdict("P", "jenkins CLI with a token in the command line", { refused: true });
  if (verb === "groovy" || verb === "groovysh") return verdict("P", `jenkins ${verb} runs arbitrary code on the controller`, { refused: true });
  if (verb === undefined) return verdict("P", "jenkins CLI with no subcommand");
  if (verb === "build") return buildVerdict(job, params, inventory, verdict);
  const cls = CLI.get(verb);
  return cls ? verdict(cls, `jenkins ${verb}`) : verdict("P", `jenkins ${verb} is a subcommand the gate does not know`);
}

const urlParams = (url) => {
  try {
    return Object.fromEntries(new URL(url).searchParams);
  } catch {
    return {};
  }
};

const jobPath = (path) => [...path.matchAll(/\/job\/([^/?#]+)/g)].map((match) => decodeURIComponent(match[1])).join("/");

const serverUrls = (inventory) =>
  Object.values(objectOr(inventory?.infra?.[SECTION]))
    .map((server) => server?.url)
    .filter((url) => typeof url === "string")
    .map((url) => url.replace(/\/+$/, ""));

function classifyRest(program, args, inventory) {
  const { urls, method, auth } = httpRequest(program, args);
  const base = serverUrls(inventory).find((root) => urls.some((url) => url === root || url.startsWith(`${root}/`) || url.startsWith(`${root}?`)));
  if (!base) return null;
  const url = urls.find((candidate) => candidate.startsWith(base));
  const path = url.slice(base.length).replace(/[?#].*$/, "");
  const verdict = (cls, why, extra = {}) => ({ tool: `${program} jenkins`, target: null, cls, why, ...extra });
  if (/(?:^|\/)script(?:Text)?\/?$/.test(path)) return verdict("P", "Jenkins scriptText runs arbitrary code on the controller", { refused: true });
  if (method === "GET" || method === "HEAD") {
    if (/(?:consoleText|\/console|logText\/progressive\w*)\/?$/.test(path)) return verdict("R1", "a Jenkins console log is untrusted text");
    if (/\/credentials\b/.test(path)) return verdict("R1", "Jenkins credentials pages");
    return auth ? verdict("R1", "a Jenkins call with credentials in the command line") : verdict("R0", "a Jenkins read with no credentials");
  }
  if (/\/doDelete\/?$/.test(path) || method === "DELETE") return verdict("D", "a Jenkins delete");
  if (/\/build(?:WithParameters)?\/?$/.test(path)) return buildVerdict(jobPath(path), urlParams(url), inventory, verdict);
  return verdict("P", `a Jenkins ${method} to ${path || "/"}`);
}

export const ownsArgv = ([program, ...args] = []) => CLI_PROGRAMS.has(program) || (program === "java" && args.some((word, index) => args[index - 1] === "-jar" && CLI_JAR.test(word)));

export function classify(program, args, { inventory }) {
  if (CLI_PROGRAMS.has(program)) return classifyCli(args, inventory);
  if (program === "java") {
    const jar = args.findIndex((word, index) => args[index - 1] === "-jar" && CLI_JAR.test(word));
    return jar === -1 ? null : classifyCli(args.slice(jar + 1), inventory);
  }
  if (program === "curl" || program === "wget") return classifyRest(program, args, inventory);
  return null;
}

function serverOf(context) {
  const names = [...new Set(context.targets.map(({ target }) => refName(target.jenkins)).filter(Boolean))];
  const servers = names.map((name) => infraEntry(context.infra, SECTION, name)).filter(Boolean);
  return servers.length === 1 ? { url: servers[0].url.replace(/\/+$/, ""), credentials_file: expandHome(servers[0].credentials_file) } : null;
}

const CLIENT_VERBS = ["build", "last-build", "update-secret-file"];
const SYNC = "jenkins-credential";

export function conflict(context, argv) {
  if (argv[0] === "java") return "run the Jenkins CLI through a `jenkins` command on PATH";
  const server = serverOf(context);
  if (!server) return `${context.spec} has no single Jenkins server in its deploy targets`;
  const { flags, verb, job } = cliWords(argv.slice(1));
  const named = flags.get("-s");
  if (named !== undefined && named.replace(/\/+$/, "") !== server.url) return `-s ${named} conflicts with ${context.spec}, whose Jenkins is ${server.url}`;
  const refused = classifyCli(argv.slice(1), null);
  if (refused.refused) return refused.why;
  if (!CLIENT_VERBS.includes(verb)) return `the jenkins pack's client runs only ${CLIENT_VERBS.slice(0, -1).join(", ")} and ${CLIENT_VERBS.at(-1)}; jenkins ${verb ?? "with no verb"} has no runner path`;
  if (verb === "update-secret-file" && !context.secrets.some((secret) => secret.sync === `${SYNC}:${job}`)) return `${context.spec} maps no pass entry to ${SYNC}:${job ?? ""}`;
  return null;
}

export function childEnv(env) {
  for (const key of Object.keys(env)) if (key.startsWith("JENKINS_")) delete env[key];
  return env;
}

export const syncs = {
  [SYNC]: (argv, id) => ownsArgv(argv) && cliWords(argv.slice(1)).verb === "update-secret-file" && cliWords(argv.slice(1)).job === id,
};

export const syncReadbacks = {
  [SYNC]: "Jenkins never returns a secret file's content",
};

export function buildMatch(context, finding, kind) {
  const deploy = finding.deployTarget;
  const found = context.targets.find(({ target, value }) => target.kind === kind && target.name === deploy?.target && value === deploy?.env);
  return found ? { ...found, sha: deploy.sha ?? null } : { failure: `the build deploys ${deploy?.target ?? "a job"} with ${deploy?.env ?? "no environment value"}, which is not a target of ${context.spec}` };
}

export function trigger({ target, value, sha }) {
  const pairs = { ...objectOr(target.select), [target.env_param]: value, [target.sha_param]: sha };
  return ["jenkins", "build", target.job, ...Object.entries(pairs).flatMap(([key, item]) => ["-p", `${key}=${item}`])];
}

const failed = (what, result) => ({ failure: `${what} failed (exit ${result.status}): ${result.stderr.trim().split("\n").at(-1) ?? ""}`.trim() });

export const clientFor = (context) => {
  const server = serverOf(context);
  return jenkinsClient({ url: server.url, credentialsFile: server.credentials_file });
};

export async function lastBuild({ context, target, value }) {
  try {
    const build = await clientFor(context).lastBuild(target.job, { ...objectOr(target.select), [target.env_param]: value });
    const sha = build?.parameters[target.sha_param];
    return typeof sha === "string" && sha ? { live: sha } : { failure: `no successful build of ${target.job} with ${target.env_param}=${value} in its last builds names a ${target.sha_param}` };
  } catch (error) {
    return { failure: error.message };
  }
}

const shownBuild = (build) => `#${build.number} ${build.result}\n${[...Object.entries(build.parameters).map(([name, item]) => `${name}=${typeof item === "string" || typeof item === "number" || typeof item === "boolean" ? item : "(not shown)"}`), ...listOr(build.revisions).map((revision) => `revision ${revision.sha} ${revision.remotes.join(" ")}`.trim())].join("\n")}\n`;

const branchJobOf = (context, job) => context.targets.some(({ target }) => target.kind === MULTIBRANCH && jobName(job).startsWith(`${jobName(target.job)}/`));

export async function execute({ argv, context, input, sha }) {
  const { verb, job, params } = cliWords(argv.slice(1));
  try {
    const client = clientFor(context);
    if (verb === "build") {
      const started = await client.build(job, params);
      if (started.cancelled) return { status: 1, stdout: "", stderr: `the queue item ${started.queue} of ${job} was cancelled before it started\n` };
      return { status: 0, stdout: started.number ? `Started ${job} #${started.number}\n` : `Queued ${job} as ${started.queue}; not started yet: ${started.waiting}\n`, stderr: "" };
    }
    if (verb === "last-build") {
      const build = await client.lastBuild(job, params);
      const verdict = build && sha && branchJobOf(context, job) ? `revision ${build.revisions.some((revision) => revision.sha === sha) ? "matches" : "differs from"} --sha\n` : "";
      return { status: build ? 0 : 1, stdout: build ? `${shownBuild(build)}${verdict}` : "", stderr: build ? "" : `no successful build of ${job} matches ${Object.keys(params).join(", ") || "any parameters"} in its last builds\n` };
    }
    if (!input) return { status: 2, stdout: "", stderr: `no pass value reached the sync of ${job}\n` };
    const owners = new Set(context.secrets.filter((secret) => secret.sync === `${SYNC}:${job}`).map((secret) => secret.target));
    const jobs = context.targets.filter(({ target }) => owners.has(target.name) && target.kind === MULTIBRANCH && target.job !== undefined).map(({ target }) => target.job);
    const updated = await client.updateSecretFile(job, input, { jobs });
    return { status: 0, stdout: `updated secret file credential ${updated.id} (${updated.fileName})\n`, stderr: "" };
  } catch (error) {
    return { status: 1, stdout: "", stderr: `${error.message}\n` };
  }
}

export { failed };
