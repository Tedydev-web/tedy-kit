const verbs = (text) => new Set(text.split(" "));

const TERRAFORM = new Map([
  ...[..."fmt validate version providers graph get help".split(" ")].map((verb) => [verb, "R0"]),
  ...[..."output show plan console".split(" ")].map((verb) => [verb, "R1"]),
  ...[..."import refresh taint untaint test".split(" ")].map((verb) => [verb, "M"]),
  ...[..."destroy force-unlock".split(" ")].map((verb) => [verb, "D"]),
]);
const JENKINS_VALUE_FLAGS = new Set(["-s", "-auth", "-i", "-user", "-logger", "-bearer"]);
const JENKINS = new Map([
  ...[..."who-am-i list-jobs get-job version help list-plugins list-views get-view get-node session-id last-build".split(" ")].map((verb) => [verb, "R0"]),
  ...[..."console list-credentials list-credentials-as-xml get-credentials-as-xml list-changes".split(" ")].map((verb) => [verb, "R1"]),
  ...[..."create-job update-job copy-job enable-job disable-job reload-job set-build-description set-build-display-name create-view update-view create-node update-node connect-node disconnect-node offline-node online-node quiet-down cancel-quiet-down clear-queue stop-builds".split(" ")].map((verb) => [verb, "M"]),
  ...[..."reload-configuration restart safe-restart shutdown safe-shutdown install-plugin import-credentials-as-xml create-credentials-by-xml update-credentials-by-xml create-credentials-domain-by-xml update-credentials-domain-by-xml".split(" ")].map((verb) => [verb, "P"]),
  ...[..."delete-job delete-builds delete-node delete-view delete-credentials delete-credentials-domain".split(" ")].map((verb) => [verb, "D"]),
]);
const PASS_READS = verbs("ls list find search version help");
const PASS_WRITES = verbs("insert add edit generate mv rename cp copy init");
const PASS_DELETES = verbs("rm remove delete");
const PASS_GIT_READS = verbs("log status diff show");
const CURL_DATA = /^(?:-d|--data|--data-raw|--data-binary|--data-urlencode|--data-ascii|--json|-F|--form|--form-string|-T|--upload-file)(?:=|$)/;
const CURL_AUTH = /^(?:-u|--user|-b|--cookie|-n|--netrc|--netrc-file|--netrc-optional|-K|--config|-E|--cert|--oauth2-bearer)(?:=|$)/;
const WGET_DATA = /^--(?:post-data|post-file|body-data|body-file)(?:=|$)/;
const WGET_AUTH = /^--(?:user|password|http-user|http-password|load-cookies)(?:=|$)/;
const REMOTE_R0 = verbs("uptime df free uname hostname whoami id date ps w who ls pwd du stat echo true printf nproc lsblk ip ss netstat which type test lsof sha256sum md5sum wc");
const REMOTE_R1 = verbs("cat head tail less more grep rg tac env printenv journalctl strings base64 find");
const REMOTE_D = verbs("rm rmdir shred dropdb dropuser mkfs wipefs truncate");
const SYSTEMCTL_READS = verbs("status is-active is-enabled is-failed list-units list-timers list-unit-files show cat");

const positionals = (args, valueFlags = new Set()) => {
  const found = [];
  for (let index = 0; index < args.length; index += 1) {
    if (!args[index].startsWith("-")) found.push(args[index]);
    else if (valueFlags.has(args[index])) index += 1;
  }
  return found;
};

export function classifyTerraform(args) {
  const words = args.filter((word) => !/^-chdir=/.test(word));
  const [verb, second] = positionals(words);
  const verdict = (cls, why) => ({ tool: "terraform", target: null, cls, why });
  if (verb === undefined) return verdict("R0", "terraform with no subcommand prints help");
  if (verb === "login" || verb === "logout") return { ...verdict("P", `terraform ${verb} writes a credential`), refused: true };
  if (verb === "init") return words.some((word) => /^-(?:migrate-state|force-copy)$/.test(word)) ? verdict("M", "terraform init -migrate-state moves state") : verdict("R0", "terraform init installs providers");
  if (verb === "apply") {
    if (words.some((word) => word === "-destroy")) return verdict("D", "terraform apply -destroy destroys");
    return second === undefined ? verdict("P", "terraform apply without a saved plan applies whatever it plans now") : verdict("M", "terraform apply applies a saved plan");
  }
  if (verb === "state") {
    if (second === "list") return verdict("R0", "terraform state list prints addresses");
    if (second === "pull" || second === "show") return verdict("R1", `terraform state ${second} prints state, which can hold secrets`);
    if (second === "rm") return verdict("D", "terraform state rm forgets resources");
    return verdict("M", `terraform state ${second ?? ""} changes state`.trim());
  }
  if (verb === "workspace") {
    if (second === "list" || second === "show") return verdict("R0", `terraform workspace ${second}`);
    if (second === "delete") return verdict("D", "terraform workspace delete");
    return verdict("M", `terraform workspace ${second ?? ""} changes the ambient workspace`.trim());
  }
  if (verb === "plan" && words.includes("-destroy")) return verdict("R1", "terraform plan -destroy reads state");
  const cls = TERRAFORM.get(verb);
  return cls ? verdict(cls, `terraform ${verb}`) : verdict("P", `terraform ${verb} is a subcommand the gate does not know`);
}

export function classifyAnsible(program, args) {
  const verdict = (cls, why) => ({ tool: program, target: null, cls, why });
  const has = (...flags) => args.some((word) => flags.includes(word));
  if (program === "ansible-doc" || program === "ansible-config" || program === "ansible-galaxy" || program === "ansible-lint") return verdict("R0", `${program} reads local files`);
  if (program === "ansible-pull") return verdict("M", "ansible-pull applies a playbook");
  if (program === "ansible-inventory") return has("--graph") ? verdict("R0", "ansible-inventory --graph prints host names") : verdict("R1", "ansible-inventory prints host variables");
  if (program === "ansible-vault") {
    const [verb] = positionals(args);
    return verb === "view" || verb === "decrypt" ? verdict("R1", `ansible-vault ${verb} prints secrets`) : verdict("M", `ansible-vault ${verb ?? ""} changes a vault`.trim());
  }
  if (program === "ansible-playbook") {
    if (has("--syntax-check", "--list-hosts", "--list-tasks", "--list-tags")) return verdict("R0", "ansible-playbook lists or checks syntax only");
    return has("--check", "-C") ? verdict("R1", "ansible-playbook --check reads hosts and prints diffs") : verdict("M", "ansible-playbook applies a playbook");
  }
  const module = args[args.findIndex((word) => word === "-m" || word === "--module-name") + 1];
  if (has("--check", "-C")) return verdict("R1", "ansible --check reads hosts");
  if (module === "ping") return verdict("R0", "ansible -m ping");
  if (module === "setup" || module === "gather_facts") return verdict("R1", "ansible facts can hold secrets");
  return verdict("M", `ansible runs ${module ?? "command"} on hosts`);
}

export function classifyPass(args) {
  const verdict = (cls, why, extra = {}) => ({ tool: "pass", target: { kind: "local" }, cls, why, ...extra });
  if (args.some((word) => /^(?:-c\d*|--clip(?:=.*)?|-q\d*|--qrcode(?:=.*)?)$/.test(word))) return verdict("P", "pass to the clipboard or a QR code", { refused: true });
  const [verb, second] = positionals(args);
  if (verb === undefined || PASS_READS.has(verb)) return verdict("R0", "pass lists entry names");
  if (verb === "otp") return verdict("P", "pass otp yields an MFA code, which must stay off this machine's agent", { refused: true });
  if (verb === "git") return PASS_GIT_READS.has(second) ? verdict("R0", `pass git ${second}`) : verdict("P", `pass git ${second ?? ""} changes or publishes the store`.trim());
  if (PASS_DELETES.has(verb)) return verdict("D", `pass ${verb} deletes entries`);
  if (PASS_WRITES.has(verb)) return verdict("P", `pass ${verb} changes the store`);
  return verdict("R1", verb === "grep" ? "pass grep searches decrypted values" : "pass show prints a secret value");
}

export function jenkinsWords(args) {
  const flags = new Map();
  let at = 0;
  while (at < args.length && args[at].startsWith("-")) {
    if (JENKINS_VALUE_FLAGS.has(args[at])) {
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

export function classifyJenkinsCli(args, findTarget) {
  const { flags, verb, job, params } = jenkinsWords(args);
  const verdict = (cls, why, extra = {}) => ({ tool: "jenkins", target: null, cls, why, ...extra });
  if (flags.has("-bearer") || (flags.has("-auth") && !flags.get("-auth").startsWith("@"))) return verdict("P", "jenkins CLI with a token in the command line", { refused: true });
  if (verb === "groovy" || verb === "groovysh") return verdict("P", `jenkins ${verb} runs arbitrary code on the controller`, { refused: true });
  if (verb === undefined) return verdict("P", "jenkins CLI with no subcommand");
  if (verb === "build") return buildVerdict(job, params, findTarget, verdict);
  const cls = JENKINS.get(verb);
  return cls ? verdict(cls, `jenkins ${verb}`) : verdict("P", `jenkins ${verb} is a subcommand the gate does not know`);
}

function buildVerdict(job, params, findTarget, verdict) {
  const found = findTarget?.({ job });
  if (!found) return verdict("P", `jenkins build of ${job ?? "a job"} no map lists, so it counts as prod`, { job, params });
  const { map, target } = found;
  return verdict("P", `jenkins build of ${job} deploys ${target.name}`, { deploy: true, job, params, deployTarget: { map: map.name, target: target.name, env: params[target.env_param], sha: params[target.sha_param] } });
}

const urlParams = (url) => {
  try {
    return Object.fromEntries(new URL(url).searchParams);
  } catch {
    return {};
  }
};

const jobPath = (path) => [...path.matchAll(/\/job\/([^/?#]+)/g)].map((match) => decodeURIComponent(match[1])).join("/");

export function classifyHttp(program, args, jenkinsUrls, findTarget) {
  const urls = args.map((word) => word.replace(/^--url=/, "")).filter((word) => /^https?:\/\//.test(word));
  const base = jenkinsUrls.find((root) => urls.some((url) => url === root || url.startsWith(`${root}/`) || url.startsWith(`${root}?`)));
  if (!base) return null;
  const url = urls.find((candidate) => candidate.startsWith(base));
  const path = url.slice(base.length).replace(/[?#].*$/, "");
  const curl = program === "curl";
  let method = null;
  args.forEach((word, index) => {
    if (curl && (word === "-X" || word === "--request")) method = (args[index + 1] ?? "").toUpperCase();
    else if (curl && /^-X./.test(word)) method = word.slice(2).toUpperCase();
    else if (/^--(?:request|method)=/.test(word)) method = word.replace(/^--(?:request|method)=/, "").toUpperCase();
  });
  const sends = args.some((word) => (curl ? CURL_DATA : WGET_DATA).test(word));
  const effective = method ?? (sends ? "POST" : "GET");
  const auth = args.some((word, index) => (curl ? CURL_AUTH : WGET_AUTH).test(word) || (/^(?:-H|--header)$/.test(word) && /^authorization:/i.test(args[index + 1] ?? "")) || /^--header=authorization:/i.test(word));
  const verdict = (cls, why, extra = {}) => ({ tool: `${program} ${base}`, target: null, cls, why, ...extra });
  if (/(?:^|\/)script(?:Text)?\/?$/.test(path)) return verdict("P", "Jenkins scriptText runs arbitrary code on the controller", { refused: true });
  if (effective === "GET" || effective === "HEAD") {
    if (/(?:consoleText|\/console|logText\/progressive\w*)\/?$/.test(path)) return verdict("R1", "a Jenkins console log is untrusted text");
    if (/\/credentials\b/.test(path)) return verdict("R1", "a credentials page");
    return auth ? verdict("R1", `a call to ${base} with credentials in the command line`) : verdict("R0", `a read from ${base} with no credentials`);
  }
  if (/\/doDelete\/?$/.test(path) || effective === "DELETE") return verdict("D", `a delete on ${base}`);
  if (/\/build(?:WithParameters)?\/?$/.test(path)) return buildVerdict(jobPath(path), urlParams(url), findTarget, verdict);
  return verdict("P", `a ${effective} to ${base}${path}`);
}

const REMOTE_SPEC = /^(?:[^@/:]+@)?([A-Za-z0-9][\w.-]*):(?!\/\/)/;
const hostOf = (spec) => spec.match(/^rsync:\/\/(?:[^@/]+@)?([^/:]+)/)?.[1] ?? spec.match(REMOTE_SPEC)?.[1] ?? null;

export function classifyCopy(program, args) {
  const values = program === "scp" ? new Set(["-P", "-i", "-o", "-F", "-c", "-l", "-S", "-J", "-D", "-X"]) : new Set(["-e", "--rsh", "-f", "--filter", "--exclude", "--include", "--exclude-from", "--include-from", "--files-from", "--port", "--password-file", "-T", "--temp-dir"]);
  const paths = positionals(args, values);
  const destination = paths.at(-1) ?? "";
  const sources = paths.slice(0, -1);
  const remoteDestination = hostOf(destination);
  const remoteSource = sources.map(hostOf).find(Boolean);
  const host = remoteDestination ?? remoteSource;
  const verdict = (cls, why) => ({ tool: program, target: host ? { kind: "host", name: host } : null, cls, why });
  if (!host) return null;
  if (program === "rsync" && args.some((word) => /^--(?:delete|remove-source-files)/.test(word))) return verdict("D", "rsync --delete removes files");
  return remoteDestination ? verdict("M", `${program} writes to ${host}`) : verdict("R1", `${program} copies files from ${host}`);
}

export function classifyRemote(program, args) {
  const verdict = (cls, why) => ({ tool: program, target: null, cls, why, onHost: true });
  if (REMOTE_D.has(program)) return verdict("D", `${program} on a host deletes`);
  if (program === "systemctl") {
    const [verb] = positionals(args);
    return SYSTEMCTL_READS.has(verb) ? verdict("R0", `systemctl ${verb}`) : verdict("M", `systemctl ${verb ?? ""} changes a service`.trim());
  }
  if (program === "sed" && !args.some((word) => /^-[a-zA-Z]*i|^--in-place/.test(word))) return verdict("R1", "sed prints file content");
  if (program === "find" && args.some((word) => /^-(?:exec|execdir|ok|okdir|delete)$/.test(word))) return verdict("M", "find runs a command or deletes on a host");
  if (REMOTE_R0.has(program)) return verdict("R0", `${program} reads host metadata`);
  if (REMOTE_R1.has(program)) return verdict("R1", `${program} prints host files or logs`);
  return verdict("M", `${program} on a host is a command the gate does not know`);
}
