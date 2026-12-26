import { basename, join } from "node:path";
import { STDIN_WRAPPERS, TOO_LONG, WRAPPERS, decodedFileExecCause, plainArguments, strippedWords, tooLongToCheck, unreadable } from "./shell-unreadable.mjs";
import { readInfra } from "./deploy-inventory.mjs";
import { tierOf } from "./deploy-tiers.mjs";
import { classifyAws } from "./infra-classify-aws.mjs";
import { classifyCompose, classifyDocker, classifyKubectl } from "./infra-classify-containers.mjs";
import { classifyAnsible, classifyCopy, classifyGpg, classifyHttp, classifyPass, classifyRemote, classifyTerraform, writeRedirect } from "./infra-classify-tools.mjs";
import { classifyHostForm, unclearLine } from "./infra-classify-host-forms.mjs";
import { packAwsOperations, packClassifiers, packPrograms } from "./deployers.mjs";
import { profileDir } from "./profile-config.mjs";
import { loadMaps, sharedNames } from "./project-map-files.mjs";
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
export const INFRA_PROGRAMS = new Set(["aws", "ssh", "scp", "rsync", "docker", "docker-compose", "kubectl", "terraform", "pass", "curl", "wget", ...ANSIBLE, ...packPrograms()]);
const RUNNERS = new Set(["find", "parallel", "watch", "script", "busybox", "su", "runuser", "sg", "tmux", "screen", "expect", "unbuffer", "at", "batch", "chroot", "systemd-run", "nsenter", "unshare", "firejail", "bwrap"]);
const GPG = new Set(["gpg", "gpg2"]);
const RUN_END = new Set([";", "+"]);
const FIND_RUNS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const LOOKUP_FLAG = /^-[a-zA-Z]*[vV]/;
const ENV_ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
const SSH_VALUE = new Set([..."bcDEeFIiJLlmOopQRSWwB"]);
const SSH_FORWARDS = ["L", "R", "D", "W", "w"];
const SSH_COMMAND_OPTION = /^(?:RemoteCommand|ProxyCommand|LocalCommand|PermitLocalCommand|KnownHostsCommand)\b/i;
export const MAX_SSH_DEPTH = 3;
export const UNREADABLE_WHY = "the gate cannot read it";
const LOWER_TIERS = new Set(["dev", "staging"]);
const CLOUDFLARE_API = "https://api.cloudflare.com";

export function loadInventory(profile = profileDir()) {
  try {
    const entries = loadMaps(join(profile, "projects"));
    const shared = sharedNames(entries);
    if (shared.length) return { maps: [], infra: null, error: shared.join("; ") };
    const { infra, error } = readInfra(profile);
    return error ? { maps: [], infra: null, error } : { maps: entries.map((entry) => entry.map), infra };
  } catch (error) {
    return { maps: [], infra: null, error: error.message };
  }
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
  if (extra.some((value) => SSH_COMMAND_OPTION.test(value))) return verdict("X", "an ssh -o option that runs a command", { unchecked: true });
  if (SSH_FORWARDS.some((letter) => options.has(letter))) return verdict("P", "ssh port or stdio forwarding opens a tunnel; the user runs it", { refused: true });
  if (!host) return verdict("P", "ssh with no host");
  if (!remote.trim()) return verdict("P", "an ssh session with no remote command hangs with no terminal", { interactive: true });
  if (context.depth + 1 > MAX_SSH_DEPTH) return verdict("X", `ssh nested more than ${MAX_SSH_DEPTH} deep`, { unchecked: true });
  const inner = classifyCommand(remote, "/", context.inventory, { depth: context.depth + 1, host });
  if (!inner.worst) return verdict("P", `ssh ${host} runs a command the gate found no program in`);
  const top = inner.findings.find((finding) => finding.refused) ?? inner.worst;
  const secretInArgv = inner.findings.some((finding) => finding.secretInArgv);
  return verdict(inner.worst.cls, `on ${host}: ${top.why}`, { refused: top.refused, prodRefused: top.prodRefused, prodWhy: top.prodWhy, unchecked: top.unchecked, deploy: inner.worst.deploy, ...(secretInArgv && { secretInArgv: true }), inner: inner.findings });
}

const looksUp = (wrappers) =>
  wrappers.some((word, at) => {
    if (basename(word) !== "command" || (wrappers[at - 1] ?? "").startsWith("-")) return false;
    const end = wrappers.findIndex((later, index) => index > at && !later.startsWith("-"));
    return wrappers.slice(at + 1, end < 0 ? wrappers.length : end).some((flag) => LOOKUP_FLAG.test(flag));
  });

function gpgRuns(program, args) {
  if (GPG.has(program)) return [args];
  if (!RUNNERS.has(program)) return [];
  return args.flatMap((word, at) => {
    if (!GPG.has(basename(word)) || (program === "find" && !FIND_RUNS.has(args[at - 1]))) return [];
    const end = args.findIndex((later, index) => index > at && RUN_END.has(later));
    return [args.slice(at + 1, end < 0 ? args.length : end)];
  });
}

function classifyWords(program, args, context, env) {
  const hostTarget = context.host ? { kind: "host", name: context.host } : null;
  for (const classify of packClassifiers()) {
    const found = classify(program, args, { inventory: context.inventory, host: context.host });
    if (found) return found;
  }
  const gpg = context.lookup ? null : gpgRuns(program, args).map(classifyGpg).find(Boolean);
  if (gpg) return hostTarget ? { ...gpg, target: hostTarget } : gpg;
  if (program === "aws") {
    const found = classifyAws(args, packAwsOperations(), context.state);
    if (Object.keys(env).some((name) => /^AWS_(?:ENDPOINT_URL|ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)/.test(name))) return { ...found, cls: "P", why: "aws with an endpoint or credentials set in the command line", refused: true };
    return found.target || !env.AWS_PROFILE ? found : { ...found, target: { kind: "profile", name: env.AWS_PROFILE } };
  }
  if (program === "docker") return classifyDocker(args, { env, defaultTarget: hostTarget });
  if (program === "docker-compose") return classifyCompose(args, { env, defaultTarget: hostTarget });
  if (program === "kubectl") return classifyKubectl(args);
  if (program === "terraform") return classifyTerraform(args);
  if (ANSIBLE.includes(program)) return classifyAnsible(program, args);
  if (program === "pass") return classifyPass(args);
  const sent = program === "curl" || program === "wget" ? classifyHttp(program, args, [CLOUDFLARE_API]) : program === "scp" || program === "rsync" ? classifyCopy(program, args) : null;
  if (sent) return sent;
  if (program === "ssh") return classifySsh(args, context);
  if (context.host) return { ...classifyRemote(program, args, context.word ?? program), target: hostTarget };
  if (RUNNERS.has(program) && args.some((word) => INFRA_PROGRAMS.has(basename(word)))) return { tool: program, target: null, cls: "P", why: `an infra program run through ${program}` };
  return null;
}

const setsCapitalName = (words, command) => (command.length ? /^(?:for (?:[A-Z_][A-Z0-9_]*|path) |printf -v)/.test(command.join(" ")) : words.some((word) => /^(?:[A-Z_][A-Z0-9_]*|path)\+?=/.test(word)));
const runnerAt = (words) => words.findIndex((word, at) => ["env", "strace", "ssh-agent", "parallel"].includes(basename(word)) || (STDIN_WRAPPERS.has(basename(word)) && words.slice(at + 1).some((later) => WRAPPERS.has(basename(later)))));

const harderOnHost = (form, general) => (!form || (form.cls !== "R1" && (rank(general.cls) > rank(form.cls) || (general.cls === form.cls && general.hostEdit))) ? general : form);

export function guardedKind(finding) {
  if (finding.iam) return "an IAM change";
  if (finding.dns) return "a DNS record change";
  if (finding.cls === "D") return "a destroy";
  if (finding.hostEdit) return "a host file edit";
  return null;
}

function settle(finding, inventory, contextTier = null) {
  const deployTier = finding.deployTarget ? tierOf(inventory, { map: finding.deployTarget.map, target: finding.deployTarget.target, env: finding.deployTarget.env }) : null;
  const tier = deployTier ?? tierOfTarget(inventory, finding.target);
  let cls = finding.cls;
  if (cls === "M" && (tier === null || tier === "prod")) cls = "P";
  if (finding.deploy && rank(cls) < rank("P")) cls = "P";
  const settled = { ...finding, cls, tier: tier ?? "implicit" };
  const kind = guardedKind(settled);
  const tiers = [tier, contextTier].filter(Boolean);
  if (finding.refused || !kind || (tiers.length && tiers.every((value) => LOWER_TIERS.has(value)))) return settled;
  return { ...settled, refused: true, prodRefused: kind, prodWhy: finding.why, why: `${kind} on a prod-tier or unknown target (${finding.why}): the gate and the runner both refuse it on a prod-tier or unknown target. Draft the exact command and its preview for the user to run by hand` };
}

export function classifyCommand(command, cwd, inventory, { depth = 0, host = null } = {}) {
  if (tooLongToCheck(command)) {
    const finding = { tool: "shell", cls: "X", why: TOO_LONG, unchecked: true, segment: command.slice(0, 200), tier: "implicit" };
    return { worst: finding, findings: [finding] };
  }
  const { parts, tooDeep, unclosed } = walkCommands(command, cwd);
  const findings = tooDeep || unclosed ? [{ tool: "shell", cls: "X", why: tooDeep ? "command substitutions nested too deeply, or function calls the gate cannot follow" : "a quote, a substitution or an expansion never closes, or the shell's reading is unclear (a # or a << inside parentheses or square brackets, a heredoc tag that is not one plain or quoted word, a backtick inside a backtick pair)", unchecked: true, segment: command.slice(0, 200), tier: "implicit" }] : [];
  const decodedExecWhy = decodedFileExecCause(parts);
  if (decodedExecWhy) {
    findings.push({ tool: "shell", cls: "X", why: decodedExecWhy, unchecked: true, segment: command.slice(0, 200), tier: "implicit" });
  }
  const target = host && { kind: "host", name: host };
  const unclear = Boolean(host) && (unclearLine(command) || parts.some(({ text }) => setsCapitalName(tokenize(text), strippedWords(text).tokens)));
  for (const { text, piped, changesDir, comment } of parts) {
    const quoted = [];
    const all = tokenize(text, quoted);
    const written = host ? writeRedirect(all, quoted) : null;
    if (changesDir && !written) continue;
    if (!comment && unreadable(text, piped)) {
      findings.push({ tool: "shell", cls: "X", why: UNREADABLE_WHY, segment: text, tier: "implicit" });
      continue;
    }
    const words = strippedWords(text);
    const runner = host && !words.tokens.length ? runnerAt(all) : -1;
    const { tokens, quoted: literal } = runner < 0 ? words : { tokens: all.slice(runner), quoted: quoted.slice(runner) };
    const front = all.slice(0, all.length - tokens.length);
    const env = Object.fromEntries(front.flatMap((token) => [token.match(ENV_ASSIGNMENT)].filter(Boolean).map((match) => [match[1], match[2]])));
    const program = basename(tokens[0] ?? "");
    const general = tokens.length ? classifyWords(program, tokens.slice(1), { inventory, host, depth, word: tokens[0], lookup: looksUp(front) }, env) : null;
    const listed = host && general ? classifyHostForm(program, plainArguments({ tokens, quoted: literal }), { text, front, word: tokens[0], unclear }) : null;
    const form = listed && { ...listed, target };
    const [classified, also] = general?.onHost ? [harderOnHost(form, general)] : [general, form];
    const found = written ? { ...(classified ?? { tool: program || "shell" }), target, cls: classified && rank(classified.cls) > rank("M") ? classified.cls : "M", why: classified?.refused ? classified.why : `a redirect on ${host} writes ${written}`, hostEdit: true } : classified;
    for (const verdict of [found, also]) if (verdict) findings.push(settle({ ...verdict, segment: text, argv: [program, ...tokens.slice(1)] }, inventory));
  }
  return { worst: findings.reduce(worse, null), findings };
}

export function classifyArgv(argv, inventory, { host = null, env = {}, contextTier = null, state } = {}) {
  const [program = "", ...args] = argv;
  const found = classifyWords(basename(program), args, { inventory, host, depth: 0, word: program, state }, env);
  return found ? settle({ ...found, segment: argv.join(" "), argv }, inventory, contextTier) : null;
}
