import { infraEntry, isObject, listOr, objectOr, refName, tierOf } from "./deploy-tiers.mjs";
import { awsWords } from "./infra-classify-aws.mjs";
import { dockerTarget } from "./infra-classify-containers.mjs";
import { sshWords } from "./infra-classify.mjs";
import { jenkinsWords } from "./infra-classify-tools.mjs";
import { expandHome } from "./shell-segments.mjs";

const DROPPED = /^(?:AWS_|DOCKER_HOST$|DOCKER_CONTEXT$|KUBECONFIG$|JENKINS_)/;

export function resolveEnvironment(inventory, spec) {
  if (inventory.error) return { refusal: `the inventory could not be read (${inventory.error})` };
  const [mapName, name, extra] = String(spec ?? "").split("/");
  if (!mapName || !name || extra !== undefined) return { refusal: `the environment must be <map>/<environment>, got ${spec ?? "nothing"}` };
  const map = listOr(inventory.maps).find((candidate) => isObject(candidate) && candidate.name === mapName);
  const environment = objectOr(objectOr(map?.deploy).environments)[name];
  if (!isObject(environment)) return { refusal: `${spec} is not a deploy environment in any map` };
  const { infra } = inventory;
  const profile = refName(environment.aws);
  const awsEntry = infraEntry(infra, "aws", profile);
  const targets = listOr(map.deploy.targets).filter(isObject).flatMap((target) => Object.entries(objectOr(target.envs)).filter(([, env]) => env === name).map(([value]) => ({ target, value })));
  const servers = [...new Set(targets.map(({ target }) => refName(target.jenkins)).filter(Boolean))].map((server) => infraEntry(infra, "jenkins", server)).filter(Boolean);
  return {
    spec,
    map,
    name,
    environment,
    tier: tierOf(inventory, { map: mapName, environment: name }),
    aws: awsEntry ? { profile, account_id: awsEntry.account_id, region: awsEntry.region } : null,
    hosts: listOr(environment.hosts).map(refName).filter(Boolean),
    jenkins: servers.length === 1 ? { url: servers[0].url.replace(/\/+$/, ""), credentials_file: expandHome(servers[0].credentials_file) } : null,
    targets,
    secrets: listOr(map.deploy.secrets).filter((secret) => isObject(secret) && secret.env === name),
    passRoot: typeof infra?.pass?.root === "string" ? expandHome(infra.pass.root) : null,
  };
}

const DOCKER_VALUE_FLAGS = new Set(["-H", "--host", "-c", "--context", "--config", "-l", "--log-level"]);

function dockerGlobals(args) {
  const found = {};
  for (let index = 0; index < args.length && args[index].startsWith("-"); index += 1) {
    const [name, inline] = args[index].includes("=") ? [args[index].slice(0, args[index].indexOf("=")), args[index].slice(args[index].indexOf("=") + 1)] : [args[index], undefined];
    if (!DOCKER_VALUE_FLAGS.has(name)) continue;
    found[name === "-H" ? "--host" : name === "-c" ? "--context" : name] = inline ?? args[index + 1];
    if (inline === undefined) index += 1;
  }
  return found;
}

export function conflict(context, argv) {
  const [program, ...args] = argv;
  const hosts = new Set(context.hosts);
  if (program === "aws" || program === "terraform") {
    if (!context.aws) return `${context.spec} names no AWS profile, so ${program} has no account to run in`;
    const { profile } = program === "aws" ? awsWords(args) : { profile: null };
    if (profile !== null && profile !== context.aws.profile) return `--profile ${profile} conflicts with ${context.spec}, whose profile is ${context.aws.profile}`;
    return null;
  }
  if (program === "docker" || program === "docker-compose") {
    const { "--host": host, "--context": dockerContext } = dockerGlobals(args);
    if (dockerContext !== undefined) return "a docker context is not in the inventory; name the host with -H ssh://<alias>";
    if (host !== undefined) {
      const target = dockerTarget(host);
      return target?.kind === "host" && hosts.has(target.name) ? null : `-H ${host} is not a host of ${context.spec} (${context.hosts.join(", ") || "none"})`;
    }
    return context.hosts.length === 1 ? null : `${context.spec} has ${context.hosts.length} hosts; name one with -H ssh://<alias>`;
  }
  if (program === "ssh" || program === "scp" || program === "rsync") {
    const named = program === "ssh" ? [sshWords(args).host] : args.filter((word) => /^(?:[^@/:]+@)?[A-Za-z0-9][\w.-]*:(?!\/\/)/.test(word)).map((word) => word.replace(/^[^@]*@/, "").replace(/:.*$/, ""));
    const outside = named.filter((host) => !hosts.has(host));
    return outside.length || !named.length ? `${outside.join(", ") || "no host"} is not a host of ${context.spec} (${context.hosts.join(", ") || "none"})` : null;
  }
  if (program === "jenkins" || program === "jenkins-cli") {
    if (!context.jenkins) return `${context.spec} has no single Jenkins server in its deploy targets`;
    const server = jenkinsWords(args).flags.get("-s");
    return server !== undefined && server.replace(/\/+$/, "") !== context.jenkins.url ? `-s ${server} conflicts with ${context.spec}, whose Jenkins is ${context.jenkins.url}` : null;
  }
  if (program === "kubectl") return "the inventory names no kube context, so the runner cannot pin kubectl to an environment";
  if (program === "pass") return "the runner reads pass entries itself and never prints them";
  if (program === "curl" || program === "wget") return `the runner cannot authenticate ${program}; run Jenkins calls as \`jenkins <subcommand>\``;
  if (program === "java") return "run the Jenkins CLI through a `jenkins` command on PATH";
  return null;
}

export function childEnv(parent, context, argv) {
  const [program, ...args] = argv;
  const env = Object.fromEntries(Object.entries(parent).filter(([key]) => !DROPPED.test(key)));
  if (context.aws && (program === "aws" || program === "terraform")) Object.assign(env, { AWS_PROFILE: context.aws.profile, AWS_REGION: context.aws.region, AWS_DEFAULT_REGION: context.aws.region });
  const docker = program === "docker" || program === "docker-compose";
  if (docker && dockerGlobals(args)["--host"] === undefined && context.hosts.length === 1) env.DOCKER_HOST = `ssh://${context.hosts[0]}`;
  if ((program === "jenkins" || program === "jenkins-cli") && context.jenkins) Object.assign(env, { JENKINS_URL: context.jenkins.url, JENKINS_CREDENTIALS_FILE: context.jenkins.credentials_file });
  return env;
}
