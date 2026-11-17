import { basename, join } from "node:path";
import { MAX_COMMAND, strippedWords, unreadable } from "../gates/git-gate.mjs";
import { readInfra } from "./deploy-inventory.mjs";
import { isObject, listOr, objectOr, tierOf } from "./deploy-tiers.mjs";
import { classifyAws } from "./infra-classify-aws.mjs";
import { classifyCompose, classifyDocker, classifyKubectl } from "./infra-classify-containers.mjs";
import { classifyAnsible, classifyCopy, classifyHttp, classifyJenkinsCli, classifyPass, classifyRemote, classifyTerraform } from "./infra-classify-tools.mjs";
import { profileDir } from "./profile.mjs";
import { loadMaps } from "./project-map-files.mjs";
import { tokenize, walkCommands } from "./shell-segments.mjs";

export const CLASSES = Object.freeze(["R0", "R1", "M", "P", "D", "X"]);
export const MEANING = Object.freeze({
  R0: "a metadata read",
  R1: "a sensitive read that can print a secret or pull untrusted text into the session",
  M: "a mutation outside prod",
  P: "a prod change, a deploy, or a command whose target is unknown or implicit",
  D: "a destroy",
  X: "a form the gate cannot read",
});
const rank = (cls) => CLASSES.indexOf(cls);
export const worse = (a, b) => (!a || rank(b.cls) > rank(a.cls) ? b : a);

const ANSIBLE = ["ansible", "ansible-playbook", "ansible-vault", "ansible-inventory", "ansible-galaxy", "ansible-doc", "ansible-config", "ansible-pull", "ansible-lint"];
export const INFRA_PROGRAMS = new Set(["aws", "ssh", "scp", "rsync", "docker", "docker-compose", "kubectl", "terraform", "pass", "jenkins", "jenkins-cli", "curl", "wget", ...ANSIBLE]);
const RUNNERS = new Set(["find", "parallel", "watch", "script", "busybox", "su", "runuser", "sg", "tmux", "screen", "expect", "unbuffer", "at", "batch", "chroot", "systemd-run", "nsenter", "unshare", "firejail", "bwrap"]);
const ENV_ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
const SSH_VALUE = new Set([..."bcDEeFIiJLlmOopQRSWwB"]);
const SSH_FORWARDS = ["L", "R", "D", "W", "w"];
const SSH_COMMAND_OPTION = /^(?:RemoteCommand|ProxyCommand|LocalCommand|PermitLocalCommand|KnownHostsCommand)\b/i;
export const MAX_SSH_DEPTH = 3;
const CLOUDFLARE_API = "https://api.cloudflare.com";

export function loadInventory(profile = profileDir()) {
  try {
    const maps = loadMaps(join(profile, "projects")).map((entry) => entry.map);
    const { infra, error } = readInfra(profile);
    return error ? { maps: [], infra: null, error } : { maps, infra };
  } catch (error) {
    return { maps: [], infra: null, error: error.message };
  }
}

export const jenkinsUrls = (inventory) =>
  Object.values(objectOr(inventory?.infra?.jenkins))
    .map((server) => server?.url)
    .filter((url) => typeof url === "string")
    .map((url) => url.replace(/\/+$/, ""));

export function findTarget(inventory, { job, app }) {
  for (const map of listOr(inventory?.maps).filter(isObject)) {
    const target = listOr(map.deploy?.targets).find((candidate) => isObject(candidate) && ((job !== undefined && candidate.job === job) || (app !== undefined && candidate.app === app)));
    if (target) return { map, target };
  }
  return null;
}

export function tierOfTarget(inventory, target) {
  if (!target) return null;
  if (target.kind === "local") return "dev";
  if (target.kind === "profile") return tierOf(inventory, { profile: target.name });
  if (target.kind === "host") return tierOf(inventory, { host: target.name });
  return "prod";
}

export function sshWords(args) {
  const options = new Map();
  const extra = [];
  let at = 0;
  while (at < args.length && args[at].startsWith("-") && args[at] !== "--") {
    const token = args[at];
    at += 1;
    for (let index = 1; index < token.length; index += 1) {
      const letter = token[index];
      if (!SSH_VALUE.has(letter)) {
        options.set(letter, true);
        continue;
      }
      const value = token.slice(index + 1) || args[at++] || "";
      options.set(letter, value);
      if (letter === "o") extra.push(value);
      break;
    }
  }
  if (args[at] === "--") at += 1;
  const destination = args[at];
  const host = destination?.replace(/^ssh:\/\//, "").replace(/^[^@]*@/, "").replace(/:\d+$/, "");
  return { options, extra, host, remote: args.slice(at + 1).join(" ") };
}

function classifySsh(args, context) {
  const { options, extra, host, remote } = sshWords(args);
  const verdict = (cls, why, more = {}) => ({ tool: "ssh", target: host ? { kind: "host", name: host } : null, cls, why, ...more });
  if (options.has("V")) return verdict("R0", "ssh -V prints the version");
  if (options.has("G")) return verdict("R0", "ssh -G prints the resolved config");
  if (extra.some((value) => SSH_COMMAND_OPTION.test(value))) return verdict("X", "an ssh -o option that runs a command");
  if (SSH_FORWARDS.some((letter) => options.has(letter))) return verdict("P", "ssh port or stdio forwarding opens a tunnel; the user runs it", { refused: true });
  if (!host) return verdict("P", "ssh with no host");
  if (!remote.trim()) return verdict("P", "an ssh session with no remote command hangs with no terminal", { interactive: true });
  if (context.depth + 1 > MAX_SSH_DEPTH) return verdict("X", `ssh nested more than ${MAX_SSH_DEPTH} deep`);
  const inner = classifyCommand(remote, "/", context.inventory, { depth: context.depth + 1, host });
  if (!inner.worst) return verdict("P", `ssh ${host} runs a command the gate found no program in`);
  return verdict(inner.worst.cls, `on ${host}: ${inner.worst.why}`, { refused: inner.worst.refused, deploy: inner.worst.deploy, inner: inner.findings });
}

function classifyWords(program, args, context, env) {
  const hostTarget = context.host ? { kind: "host", name: context.host } : null;
  const findJob = (query) => findTarget(context.inventory, query);
  if (program === "aws") {
    const found = classifyAws(args);
    if (Object.keys(env).some((name) => /^AWS_(?:ENDPOINT_URL|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)/.test(name))) return { ...found, cls: "P", why: "aws with an endpoint or credentials set in the command line", refused: true };
    return found.target || !env.AWS_PROFILE ? found : { ...found, target: { kind: "profile", name: env.AWS_PROFILE } };
  }
  if (program === "docker") return classifyDocker(args, { env, defaultTarget: hostTarget });
  if (program === "docker-compose") return classifyCompose(args, { env, defaultTarget: hostTarget });
  if (program === "kubectl") return classifyKubectl(args);
  if (program === "terraform") return classifyTerraform(args);
  if (ANSIBLE.includes(program)) return classifyAnsible(program, args);
  if (program === "pass") return classifyPass(args);
  if (program === "jenkins" || program === "jenkins-cli") return classifyJenkinsCli(args, findJob);
  if (program === "java") {
    const jar = args.findIndex((word, index) => args[index - 1] === "-jar" && /jenkins-cli[^/]*\.jar$/.test(word));
    return jar === -1 ? null : classifyJenkinsCli(args.slice(jar + 1), findJob);
  }
  if (program === "curl" || program === "wget") return classifyHttp(program, args, [...jenkinsUrls(context.inventory), CLOUDFLARE_API], findJob);
  if (program === "scp" || program === "rsync") return classifyCopy(program, args);
  if (program === "ssh") return classifySsh(args, context);
  if (context.host) return { ...classifyRemote(program, args), target: hostTarget };
  if (RUNNERS.has(program) && args.some((word) => INFRA_PROGRAMS.has(basename(word)))) return { tool: program, target: null, cls: "P", why: `an infra program run through ${program}` };
  return null;
}

function settle(finding, inventory) {
  const deployTier = finding.deployTarget ? tierOf(inventory, { map: finding.deployTarget.map, target: finding.deployTarget.target, env: finding.deployTarget.env }) : null;
  const tier = deployTier ?? tierOfTarget(inventory, finding.target);
  let cls = finding.cls;
  if (cls === "M" && (tier === null || tier === "prod")) cls = "P";
  if (finding.deploy && rank(cls) < rank("P")) cls = "P";
  return { ...finding, cls, tier: tier ?? "implicit" };
}

export function classifyCommand(command, cwd, inventory, { depth = 0, host = null } = {}) {
  if (command.length > MAX_COMMAND) {
    const finding = { tool: "shell", cls: "X", why: `longer than ${MAX_COMMAND} characters`, segment: command.slice(0, 200), tier: "implicit" };
    return { worst: finding, findings: [finding] };
  }
  const { parts, tooDeep } = walkCommands(command, cwd);
  const findings = tooDeep ? [{ tool: "shell", cls: "X", why: "command substitutions nested too deeply", segment: command.slice(0, 200), tier: "implicit" }] : [];
  for (const { text, piped, changesDir } of parts) {
    if (changesDir) continue;
    if (unreadable(text, piped)) {
      findings.push({ tool: "shell", cls: "X", why: "the gate cannot read it", segment: text, tier: "implicit" });
      continue;
    }
    const all = tokenize(text);
    const { tokens } = strippedWords(text);
    const env = Object.fromEntries(all.slice(0, all.length - tokens.length).flatMap((token) => [token.match(ENV_ASSIGNMENT)].filter(Boolean).map((match) => [match[1], match[2]])));
    const found = tokens.length ? classifyWords(basename(tokens[0]), tokens.slice(1), { inventory, host, depth }, env) : null;
    if (found) findings.push(settle({ ...found, segment: text, argv: [basename(tokens[0]), ...tokens.slice(1)] }, inventory));
  }
  return { worst: findings.reduce(worse, null), findings };
}

export function classifyArgv(argv, inventory, { host = null, env = {} } = {}) {
  const [program = "", ...args] = argv;
  const found = classifyWords(basename(program), args, { inventory, host, depth: 0 }, env);
  return found ? settle({ ...found, segment: argv.join(" "), argv }, inventory) : null;
}
