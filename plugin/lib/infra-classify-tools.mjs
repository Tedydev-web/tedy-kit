const verbs = (text) => new Set(text.split(" "));

const TERRAFORM = new Map([
  ...[..."fmt validate version providers graph get help".split(" ")].map((verb) => [verb, "R0"]),
  ...[..."output show plan console".split(" ")].map((verb) => [verb, "R1"]),
  ...[..."import refresh taint untaint test".split(" ")].map((verb) => [verb, "M"]),
  ...[..."destroy force-unlock".split(" ")].map((verb) => [verb, "D"]),
]);
const PASS_READS = verbs("find search version --version help --help");
const PASS_SHOWS = verbs("show ls list");
const PASS_WRITES = verbs("insert add edit generate mv rename cp copy init");
const PASS_DELETES = verbs("rm remove delete");
const PASS_GIT_READS = verbs("log status diff show");
const PASS_GIT_NAME_FLAGS = /^(?:--name-only|--name-status|--stat|--oneline|-n|-\d+|--max-count=\d+|--)$/;
const PASS_GIT_LITERAL = /^(?:[\w./@^~:+-]+|\d*>&\d|\d*>>?\/dev\/null)$/;
const PASS_NAMES_HINT = "list entry names, dotfile entries included, with `pass git ls-files <folder>`";
const GPG_SECRET = verbs("--decrypt --decrypt-files --export-secret-keys --export-secret-subkeys --export-secret-ssh-key --show-session-key");
const GPG_KEY_WORK = verbs("--generate-key --gen-key --full-generate-key --full-gen-key --quick-generate-key --quick-gen-key --quick-add-key --quick-addkey --quick-add-uid --quick-adduid --quick-add-adsk --quick-revoke-uid --quick-revuid --quick-revoke-sig --quick-set-expire --quick-set-primary-uid --quick-set-ownertrust --quick-update-pref --quick-sign-key --quick-lsign-key --sign-key --lsign-key --edit-key --delete-keys --delete-secret-keys --delete-secret-and-public-keys --change-passphrase --passwd --generate-revocation --gen-revoke --generate-designated-revocation --desig-revoke --import-ownertrust --tofu-policy --send-keys --edit-card --card-edit --change-pin");
const GPG_PLAIN = verbs("--version --help --warranty --dump-options --dump-option-table --list-keys --list-key --list-public-keys --list-secret-keys --list-signatures --list-sigs --list-sig --check-signatures --check-sigs --check-sig --fingerprint --list-packets --list-trustdb --show-keys --show-key --locate-keys --locate-external-keys --verify --verify-files --dearmor --enarmor --import --fast-import --export --export-ssh-key --export-ownertrust --receive-keys --recv-keys --refresh-keys --search-keys --fetch-keys --encrypt --encrypt-files --symmetric --sign --clear-sign --clearsign --detach-sign --store --print-md --print-mds --print-dane-records --gen-random --gen-prime --card-status --list-config --list-gcrypt-config --gpgconf-list --gpgconf-test --update-trustdb --check-trustdb --rebuild-keydb-caches");
const GPG_PLAIN_LETTERS = new Set([..."escbkKh"]);
const GPG_VALUE_LETTERS = new Set([..."orRuzNfF"]);
const CURL_DATA = /^(?:-d|--data|--data-raw|--data-binary|--data-urlencode|--data-ascii|--json|-F|--form|--form-string|-T|--upload-file)(?:=|$)/;
const CURL_AUTH = /^(?:-u|--user|-b|--cookie|-n|--netrc|--netrc-file|--netrc-optional|-K|--config|-E|--cert|--oauth2-bearer)(?:=|$)/;
const CURL_LETTERS_WITH_VALUE = "AbcCdDeEFhHKmoPQrtTuUwxXyYz";
const WGET_DATA = /^--(?:post-data|post-file|body-data|body-file)(?:=|$)/;
const WGET_AUTH = /^--(?:user|password|http-user|http-password|load-cookies)(?:=|$)/;
const REMOTE_R0 = verbs("uptime df free uname hostname whoami id date ps w who ls pwd du stat echo true printf nproc lsblk ip ss netstat which type test lsof sha256sum md5sum wc");
const REMOTE_R1 = verbs("cat head tail less more grep rg tac env printenv journalctl strings base64 find");
const REMOTE_D = verbs("rm rmdir shred dropdb dropuser mkfs wipefs truncate");
const REMOTE_EDITS = verbs("tee cp mv install ln dd touch mkdir chmod chown chgrp chattr setfacl vi vim nano ed ex patch visudo");
const SYSTEMCTL_READS = verbs("status is-active is-enabled is-failed list-units list-timers list-unit-files show cat");

export const positionals = (args, valueFlags = new Set()) => {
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
  if (program === "ansible-inventory") return has("--graph") && !has("--vars") ? verdict("R0", "ansible-inventory --graph prints host names") : verdict("R1", "ansible-inventory prints host variables");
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
  const [command, ...rest] = args;
  if (command === undefined || PASS_READS.has(command) || (PASS_SHOWS.has(command) && rest.length === 0)) return verdict("R0", "pass lists entry names");
  if (command === "otp") return verdict("P", "pass otp yields an MFA code, which must stay off this machine's agent", { refused: true });
  if (command === "git") return classifyPassGit(rest, verdict);
  if (PASS_DELETES.has(command)) return verdict("D", `pass ${command} deletes entries`);
  if (PASS_WRITES.has(command)) return verdict("P", `pass ${command} changes the store`);
  if (command === "grep") return verdict("R1", "pass grep searches decrypted values");
  const shown = PASS_SHOWS.has(command) ? `pass ${command} <name>` : "pass <name>";
  return verdict("R1", `${shown} runs pass show, which prints a secret value whenever the name is an entry and not a folder; ${PASS_NAMES_HINT}`);
}

function classifyPassGit([sub, ...rest], verdict) {
  if (sub === "ls-files") return verdict("R0", "pass git ls-files lists entry names, dotfile entries included");
  const namesOnly = rest.every((word) => (word.startsWith("-") ? PASS_GIT_NAME_FLAGS : PASS_GIT_LITERAL).test(word));
  if ((sub === "log" && namesOnly) || (sub === "status" && rest.length === 0)) return verdict("R0", `pass git ${sub} prints names and commit metadata`);
  if (PASS_GIT_READS.has(sub)) return verdict("R1", `pass git ${sub} can print decrypted entries through the gpg textconv that pass git init sets for diffs; ${PASS_NAMES_HINT}, and the history of those names with \`pass git log --name-only -- <folder>\``);
  return verdict("P", `pass git ${sub ?? ""} changes or publishes the store`.trim());
}

const abbreviates = (word, names) => [...names].some((name) => name.startsWith(word));

function gpgLetters(word) {
  const letters = [];
  for (const letter of word.slice(1)) {
    if (GPG_VALUE_LETTERS.has(letter)) break;
    letters.push(letter);
  }
  return letters;
}

export function classifyGpg(args) {
  const verdict = (cls, why) => ({ tool: "gpg", target: { kind: "local" }, cls, why, refused: true });
  const end = args.indexOf("--");
  const options = (end < 0 ? args : args.slice(0, end)).filter((word) => /^-./.test(word));
  const long = options.filter((word) => word.startsWith("--")).map((word) => word.split("=")[0]);
  const letters = options.filter((word) => !word.startsWith("--")).flatMap(gpgLetters);
  const risky = long.filter((word) => !GPG_PLAIN.has(word));
  if (letters.includes("d") || risky.some((word) => abbreviates(word, GPG_SECRET))) return verdict("R1", "gpg decrypts a file or exports a secret key, which prints a secret; a verify recipe reads its value through `verify-secret.mjs run`");
  if (risky.some((word) => abbreviates(word, GPG_KEY_WORK))) return verdict("P", "gpg makes, changes, deletes or publishes a key; key work happens in the user's own terminal");
  if (long.some((word) => abbreviates(word, GPG_PLAIN)) || letters.some((letter) => GPG_PLAIN_LETTERS.has(letter))) return null;
  return verdict("R1", "gpg names no command, so it decrypts when the data is encrypted; name the command, and a verify recipe reads its value through `verify-secret.mjs run`");
}

function curlLetters(args) {
  const words = [];
  for (let at = 0; at < args.length; at += 1) {
    if (!/^-[^-]/.test(args[at])) {
      words.push(args[at]);
      continue;
    }
    const end = [...args[at]].findIndex((letter) => CURL_LETTERS_WITH_VALUE.includes(letter));
    words.push(...[...args[at].slice(1, end < 0 ? undefined : end + 1)].map((letter) => `-${letter}`));
    if (end < 0) continue;
    words.push((args[at].slice(end + 1) || (args[(at += 1)] ?? "")).replace(/^-/, " -"));
  }
  return words.includes("-G") || words.includes("--get") ? words.filter((word) => word !== "-d") : words;
}

const hardness = (method) => (method === "DELETE" ? 2 : method === "GET" || method === "HEAD" ? 0 : 1);
const hardest = (methods) => methods.reduce((a, b) => (hardness(b) > hardness(a) ? b : a));

function readRequest(curl, words) {
  const urls = words.map((word) => word.replace(/^--url=/, "")).filter((word) => /^https?:\/\//.test(word));
  const methods = words.flatMap((word, index) => {
    if (curl && (word === "-X" || word === "--request")) return [words[index + 1] ?? ""];
    if (curl && /^-X./.test(word)) return [word.slice(2)];
    return /^--(?:request|method)=/.test(word) ? [word.replace(/^--(?:request|method)=/, "")] : [];
  });
  const sends = words.some((word) => (curl ? CURL_DATA : WGET_DATA).test(word));
  const auth = words.some((word, index) => (curl ? CURL_AUTH : WGET_AUTH).test(word) || (/^(?:-H|--header)$/.test(word) && /^authorization:/i.test(words[index + 1] ?? "")) || /^--header=authorization:/i.test(word));
  return { urls, method: methods.length ? hardest(methods.map((method) => method.toUpperCase())) : sends ? "POST" : "GET", auth };
}

export function httpRequest(program, args) {
  if (program !== "curl") return readRequest(false, args);
  const readings = [args, curlLetters(args)].map((words) => readRequest(true, words));
  return { urls: [...new Set(readings.flatMap(({ urls }) => urls))], method: hardest(readings.map(({ method }) => method)), auth: readings.some(({ auth }) => auth) };
}

export function classifyHttp(program, args, bases) {
  const { urls, method, auth } = httpRequest(program, args);
  const base = bases.find((root) => urls.some((url) => url === root || url.startsWith(`${root}/`)));
  if (!base) return null;
  const path = urls.find((url) => url.startsWith(base)).slice(base.length).replace(/[?#].*$/, "");
  const verdict = (cls, why) => ({ tool: `${program} ${base}`, target: null, cls, why });
  if (method === "GET" || method === "HEAD") return auth ? verdict("R1", `a call to ${base} with credentials in the command line`) : verdict("R0", `a read from ${base} with no credentials`);
  if (/\/dns_records(?:\/|$)/.test(path)) return { ...verdict(method === "DELETE" ? "D" : "P", `a ${method} to ${base}${path}`), dns: true };
  if (method === "DELETE") return verdict("D", `a delete on ${base}`);
  return verdict("P", `a ${method} to ${base}${path}`);
}

const COPY_VALUES = {
  scp: new Set(["-P", "-i", "-o", "-F", "-c", "-l", "-S", "-J", "-D", "-X"]),
  rsync: new Set(["-e", "--rsh", "-f", "--filter", "--exclude", "--include", "--exclude-from", "--include-from", "--files-from", "--port", "--password-file", "-T", "--temp-dir"]),
};
export const COPY_DELETES = /^--(?:del$|delete|remove-s)/;
const REMOTE_SPEC = /^(?:[^@/:]+@)?([A-Za-z0-9][\w.-]*):(?!\/\/)/;
const hostOf = (spec) => spec.match(/^rsync:\/\/(?:[^@/]+@)?([^/:]+)/)?.[1] ?? spec.match(REMOTE_SPEC)?.[1] ?? null;

export const copyDestination = (program, args) => hostOf(positionals(args, COPY_VALUES[program]).at(-1) ?? "");

export function classifyCopy(program, args) {
  const paths = positionals(args, COPY_VALUES[program]);
  const remoteDestination = copyDestination(program, args);
  const remoteSource = paths.slice(0, -1).map(hostOf).find(Boolean);
  const host = remoteDestination ?? remoteSource;
  const verdict = (cls, why) => ({ tool: program, target: host ? { kind: "host", name: host } : null, cls, why });
  if (!host) return null;
  if (program === "rsync" && args.some((word) => COPY_DELETES.test(word))) return verdict("D", "rsync --delete removes files");
  return remoteDestination ? { ...verdict("M", `${program} writes to ${host}`), hostEdit: true } : verdict("R1", `${program} copies files from ${host}`);
}

export function writeRedirect(tokens, quoted = []) {
  for (let index = 0; index < tokens.length; index += 1) {
    const next = tokens[index + 1] ?? "";
    const both = quoted[index] ? null : tokens[index].match(/^\d*<>(.*)$/);
    if (both && !/^\/dev\/(?:null$|tcp\/|udp\/)/.test(both[1] || next)) return both[1] || next || "a file";
    const match = tokens[index].match(/^\d*(?:>>?|>\||&>>?)(.*)$/);
    if (!match) continue;
    const target = match[1] === "&" ? `&${next}` : match[1] || next;
    if (!/^(?:&?\/dev\/null|&\d*-?)$/.test(target)) return target || "a file";
  }
  return null;
}

export function classifyRemote(program, args, word = program) {
  const verdict = (cls, why) => ({ tool: program, target: null, cls, why, onHost: true });
  if (REMOTE_D.has(program)) return verdict("D", `${program} on a host deletes`);
  if (REMOTE_EDITS.has(program) || (program === "sed" && args.some((word) => /^-[a-zA-Z]*i|^--in-place/.test(word))) || (program === "crontab" && !args.includes("-l"))) return { ...verdict("M", `${program} on a host edits files`), hostEdit: true };
  if (program === "systemctl") {
    const [verb] = positionals(args);
    return SYSTEMCTL_READS.has(verb) ? verdict("R0", `systemctl ${verb}`) : verdict("M", `systemctl ${verb ?? ""} changes a service`.trim());
  }
  if (program === "sed" && !args.some((word) => /^-[a-zA-Z]*i|^--in-place/.test(word))) return verdict("R1", "sed prints file content");
  if (program === "find" && args.some((word) => /^-(?:exec|execdir|ok|okdir|delete)$/.test(word))) return verdict("M", "find runs a command or deletes on a host");
  if (REMOTE_R0.has(program)) return verdict("R0", `${program} reads host metadata`);
  if (REMOTE_R1.has(program)) return verdict("R1", `${program} prints host files or logs`);
  if (!word.includes("/") && args.length === 1 && ["--version", "-V"].includes(args[0])) return verdict("R0", `${program} ${args[0]} prints its version`);
  return verdict("M", `${program} on a host is a command the gate does not know`);
}
