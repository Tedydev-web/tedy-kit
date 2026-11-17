import { infraEntry, isObject, listOr, objectOr, refName } from "../lib/deploy-tiers.mjs";
import { httpRequest, positionals } from "../lib/infra-classify-tools.mjs";
import { infraRef, mapOf, object, string } from "../lib/schema-builders.mjs";
import { expandHome } from "../lib/shell-segments.mjs";

const SECTION = "jenkins";
const CLI_VALUE_FLAGS = new Set(["-s", "-auth", "-i", "-user", "-logger", "-bearer"]);
const CLI = new Map([
  ...[..."who-am-i list-jobs get-job version help list-plugins list-views get-view get-node session-id last-build".split(" ")].map((verb) => [verb, "R0"]),
  ...[..."console list-credentials list-credentials-as-xml get-credentials-as-xml list-changes".split(" ")].map((verb) => [verb, "R1"]),
  ...[..."create-job update-job copy-job enable-job disable-job reload-job set-build-description set-build-display-name create-view update-view create-node update-node connect-node disconnect-node offline-node online-node quiet-down cancel-quiet-down clear-queue stop-builds".split(" ")].map((verb) => [verb, "M"]),
  ...[..."reload-configuration restart safe-restart shutdown safe-shutdown install-plugin import-credentials-as-xml create-credentials-by-xml update-credentials-by-xml create-credentials-domain-by-xml update-credentials-domain-by-xml".split(" ")].map((verb) => [verb, "P"]),
  ...[..."delete-job delete-builds delete-node delete-view delete-credentials delete-credentials-domain".split(" ")].map((verb) => [verb, "D"]),
]);
const CLI_PROGRAMS = new Set(["jenkins", "jenkins-cli"]);
const CLI_JAR = /jenkins-cli[^/]*\.jar$/;

export const programs = ["jenkins", "jenkins-cli"];

export const infraSections = {
  [SECTION]: mapOf(
    object(
      {
        url: string("base URL, with no user or token in it", { required: true, pattern: "^https?://[^\\s/@]+(?:/\\S*)?$" }),
        credentials_file: string("path of the file that holds the API user and token, ~/ allowed; never the token itself", { required: true }),
      },
      "one Jenkins server",
    ),
    "Jenkins servers keyed by name",
  ),
};

export const jobFields = {
  jenkins: infraRef("Jenkins the job runs on"),
  job: string("Jenkins job path that promotes the target"),
};

export const paramFields = {
  env_param: string("job parameter that names the environment"),
  sha_param: string("job parameter that takes the SHA or image tag"),
  confirm_param: string("job parameter a prod run must set"),
  select: mapOf(string("value"), "job parameters this map always sets, such as the project or app"),
};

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
  for (const map of listOr(inventory?.maps).filter(isObject)) {
    const target = listOr(map.deploy?.targets).find((candidate) => isObject(candidate) && candidate.job !== undefined && candidate.job === job);
    if (target) return { map, target };
  }
  return null;
}

function buildVerdict(job, params, inventory, verdict) {
  const found = targetForJob(inventory, job);
  if (!found) return verdict("P", `jenkins build of ${job ?? "a job"} no map lists, so it counts as prod`);
  const { map, target } = found;
  return verdict("P", `jenkins build of ${job} deploys ${target.name}`, { deploy: true, deployTarget: { kind: target.kind, map: map.name, target: target.name, env: params[target.env_param], sha: params[target.sha_param] } });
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

export function conflict(context, argv) {
  if (argv[0] === "java") return "run the Jenkins CLI through a `jenkins` command on PATH";
  const server = serverOf(context);
  if (!server) return `${context.spec} has no single Jenkins server in its deploy targets`;
  const named = cliWords(argv.slice(1)).flags.get("-s");
  return named !== undefined && named.replace(/\/+$/, "") !== server.url ? `-s ${named} conflicts with ${context.spec}, whose Jenkins is ${server.url}` : null;
}

export function childEnv(env, context, argv) {
  for (const key of Object.keys(env)) if (key.startsWith("JENKINS_")) delete env[key];
  const server = ownsArgv(argv) ? serverOf(context) : null;
  if (server) Object.assign(env, { JENKINS_URL: server.url, JENKINS_CREDENTIALS_FILE: server.credentials_file });
  return env;
}

export const syncs = {
  "jenkins-credential": (argv, id) => ownsArgv(argv) && /credentials-by-xml$/.test(cliWords(argv.slice(1)).verb ?? "") && argv.includes(id),
};

export const refs = (target) => [[SECTION, target?.jenkins]];

export function gaps(target, at, infra) {
  const name = refName(target.jenkins);
  return name !== null && isObject(infra) && !infraEntry(infra, SECTION, name) ? [`${at}.jenkins ${target.jenkins} is not a jenkins entry in infra.json, so devops cannot reach the job`] : [];
}

export const infraPaths = (infra) => Object.entries(objectOr(infra?.[SECTION])).map(([name, server]) => [`${SECTION}.${name}.credentials_file`, server?.credentials_file]);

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

export async function lastBuild({ execute, env, target, value }) {
  const live = await execute("jenkins", ["last-build", target.job, "-p", `${target.env_param}=${value}`, "--sha-param", target.sha_param], { env });
  const sha = live.stdout.trim().split("\n")[0];
  if (live.status !== 0) return failed("jenkins last-build", live);
  return sha ? { live: sha } : { failure: `jenkins last-build printed no SHA for ${target.job}` };
}

export { failed };
