import { COPY_DELETES, copyDestination, httpRequest, positionals } from "./infra-classify-tools.mjs";

const FORMS = {
  read: { cls: "R1", what: "only reads" },
  unlisted: { cls: "M", what: "is not one of the reads the gate knows; an option it does not list, a variable or a word in front, such as LC_ALL=C, is enough for that" },
  change: { cls: "M", what: "may change the host" },
  file: { cls: "M", what: "writes a file on the host", hostEdit: true },
  delete: { cls: "D", what: "deletes" },
};
const letters = (text) => [...text].map((letter) => `-${letter}`);
const names = (text) => text.split(" ").map((name) => `--${name}`);
const options = (flags, values) => ({ flags: new Set(flags), values: new Set(values) });

const READERS = "command cut tr zgrep last pgrep shasum cksum diff od jq sw_vers done fi exit".split(" ");
const EXACT_READS = {
  crontab: /^(?:-u \S+ )?-l(?: -u \S+)?$/,
  dpkg: /^-l(?: [^-]\S*)*$/,
  "fail2ban-client": /^status(?: [^-]\S*)?$/,
  getent: /^\w+(?: [^-]\S*)*$/,
  iptables: /^(?:-t \S+ |-[nvx]+ |--line-numbers )*-[nvx]*[LS][nvx]*(?: [A-Za-z]\S*(?: \d+)?)?(?: -t \S+| -[nvx]+| --line-numbers)*$/,
  "ssh-keygen": /^-lv?f \S+$/,
  sshd: /^-[tT](?: -C \S+)?$/,
  tailscale: /^status(?: --json)?$/,
  ufw: /^status(?: (?:verbose|numbered))?$/,
};
const SORT = options(letters("bdfghiMnRrVcCmsuz"), letters("kt"));
const UNIQ = options(letters("cdDiuz"), letters("fsw"));
const CURL = options(
  [...letters("sSfkvLiIgN046"), ...names("silent show-error fail fail-with-body insecure verbose location include head compressed globoff no-buffer no-progress-meter http1.1 http2 ipv4 ipv6")],
  [...letters("mwHAexrubXoD"), ...names("max-time connect-timeout write-out header user-agent referer proxy socks5 socks5-hostname range user cookie request retry retry-delay retry-max-time resolve connect-to noproxy interface cacert output dump-header")],
);
const NO_FILE = /^(?:-|\/dev\/null)$/;
const HTTP_ADDRESS = /^(?:https?:\/\/(?:[^\s/@]*@)?)?(?!(?:dict|ftps?|gopher|imap|ldap|pop3|smtp)\.)(?:[\w-]+(?:\.[\w-]+)*\.?|\[[\da-f:.]+\])(?::\d+)?(?:[/?#][^\s\\]*)?$/i;
const DATE_VALUE = /^-[uRnj]*[drfv]$|^--(?:da[te]*|re\w*|rfc-3339|f\w*)$/;
const IP_VALUES = ["netns", "family", "loops", "rcvbuf"];
const IP_READ = /^(?:s|sho?w?|li?s?t?|g(?:et?)?|help)$/;
const IP_OTHER = /^(?:[lx]\w* s|mp\w* l)$/;

const FRONT = /^(?:(?:[(!]+|if|then|else|elif|do|while|until|command|sudo(?: -n| -u [\w.-]+)*|timeout(?: -[sk] [\w.]+)* [\d.]+[smhd]?|nice(?: -n ?-?\d+| -\d+)?|ionice(?: -[cn] ?\d)*) )*$/;
const FRONT_CHANGES = /(?:^|[ /])(?:env (?:\S+ )*-(?:[0iv]*[aS]|-[as])|time (?:\S+ )*-(?:[a-zA-Z]*o|-o)|(?:strace|watch) )/;
const PIPED_WORDS = /(?:^|[ /])(?:xargs|parallel) (?!(?:\S+ )*(?:-I ?\{\}|-i|--replace) )/;
const SYSTEM_PLACE = /^(?:\/(?:usr\/(?:local\/)?)?s?bin\/)?[^/]+$/;
const UNCLEAR_LINE = /[^\S \t\n]|\$\(\(|\$\[|\$\{(?![A-Za-z_]\w*\})|\/dev\/(?:tc|ud)p\/|>\s*["'\\]+&/;
const SPREADS = /(?<!")\$|`|(?<!\$)\{/;
const HIDDEN = /[$`]|\{[^{}]*(?:,|\.\.)[^{}]*\}|\{(?:.*,)?-/s;
const HIDDEN_WORD = /^[$`{]/;
const HIDDEN_LETTERS = /^--?(?:[$`]|\w*\{)/;
const LISTED_OPTION = /\{(?:.*,)?-|^-.*\{.*,/s;

const has = (words, pattern) => words.some((word) => pattern.test(word));
const joined = (words) => words.map((word) => word.replace(/\s/g, "_")).join(" ");
const hidesOption = (words, from = Infinity) => words.some((word, at) => LISTED_OPTION.test(word) || (!(words[at - 1] ?? "").startsWith("-") && (HIDDEN_LETTERS.test(word) || (at >= from && HIDDEN_WORD.test(word)))));

function readWords(words, { flags, values }) {
  const found = { options: [], operands: [], unlisted: [] };
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at];
    if (word === "--") {
      found.operands.push(...words.slice(at + 1));
      break;
    }
    if (!/^-./.test(word)) found.operands.push(word);
    else if (word.startsWith("--")) {
      const [name, value] = word.split(/=([\s\S]*)/);
      if (values.has(name)) found.options.push([name, value ?? words[(at += 1)] ?? ""]);
      else (flags.has(word) ? found.options : found.unlisted).push([name, ""]);
    } else {
      for (let index = 1; index < word.length; index += 1) {
        const name = `-${word[index]}`;
        if (values.has(name)) {
          found.options.push([name, word.slice(index + 1) || (words[(at += 1)] ?? "")]);
          break;
        }
        (flags.has(name) ? found.options : found.unlisted).push([name, ""]);
      }
    }
  }
  return found;
}

const named = (list, pattern) => list.some(([name]) => pattern.test(name));

function readsOnly([name, value]) {
  if (/^(?:-X|--request)$/.test(name)) return /^(?:GET|HEAD)$/.test(value);
  if (/^(?:-w|--write-out)$/.test(name)) return !value.startsWith("@");
  if (/^(?:-b|--cookie)$/.test(name) && !value.includes("=")) return false;
  return !/^@|[\\\r\n]/.test(value);
}

function curlForm(words) {
  const { options: given, operands, unlisted } = readWords(words, CURL);
  if (httpRequest("curl", words).method === "DELETE") return "delete";
  if (given.some(([name, value]) => value.includes("%output{") || (/^(?:-o|-D|--output|--dump-header)$/.test(name) && !NO_FILE.test(value))) || named(unlisted, /^(?:-O|--remote-name)/)) return "file";
  return !unlisted.length && !has(words, HIDDEN) && given.every(readsOnly) && operands.every((word) => HTTP_ADDRESS.test(word)) ? "read" : "unlisted";
}

function sortForm(words) {
  const { operands, unlisted } = readWords(words, SORT);
  if (named(unlisted, /^(?:-o|--o)/)) return "file";
  return unlisted.length || has(words, HIDDEN) || has(operands, /^[*?[]/) ? "unlisted" : "read";
}

function uniqForm(words) {
  const { operands, unlisted } = readWords(words, UNIQ);
  if (unlisted.length || has(words, HIDDEN) || has(operands, /[*?[{]/)) return "unlisted";
  return operands.length > 1 ? "file" : "read";
}

function dateForm(words) {
  if (has(words, /^-[uRn]*s|^--s/)) return "change";
  const operand = words.some((word, at) => !/^[-+]/.test(word) && !DATE_VALUE.test(words[at - 1] ?? ""));
  return operand && !has(words, /^-[uRn]*j/) ? "change" : null;
}

function ipForm(words) {
  const plain = [];
  for (let at = 0; at < words.length; at += 1) {
    const name = words[at].match(/^--?(\w+)$/)?.[1];
    if (!words[at].startsWith("-")) plain.push(words[at]);
    else if (/^ba?t?c?h?$/.test(name)) return "change";
    else if (name && name !== "r" && !plain.length && IP_VALUES.some((option) => option.startsWith(name))) at += 1;
  }
  const [object = "", verb = "show"] = plain;
  return IP_READ.test(verb) && !IP_OTHER.test(`${object} ${verb}`) && !HIDDEN_WORD.test(object) ? null : "change";
}

const copyForm = (program) => (words) => {
  if (copyDestination(program, words)) return null;
  return has(words, COPY_DELETES) ? "delete" : "file";
};

const HELD_BEFORE = new Map([
  ...READERS.map((program) => [program, () => "read"]),
  ...Object.entries(EXACT_READS).map(([program, pattern]) => [program, (words, text) => (pattern.test(joined(words)) && !SPREADS.test(text) ? "read" : null)]),
  ["curl", curlForm],
  ["env", (words) => (has(words, /[$`{]|^-[0iv]*S|^--s/) ? "change" : "read")],
  ["for", (words) => (words[1] === "in" ? "read" : null)],
  ["sort", sortForm],
  ["uniq", uniqForm],
  ["wget", () => "unlisted"],
]);
const READ_BEFORE = new Map([
  ["base64", (words) => (has(words, /^-[a-zA-Z]*o|^--o/) ? "file" : null)],
  ["date", dateForm],
  ["find", (words) => (has(words, /^-f(?:print|ls)/) ? "file" : hidesOption(words, 1) ? "change" : null)],
  ["hostname", (words) => (has(words, /^-[a-zA-Z]*[Fb]|^--(?:fi|b)/) || positionals(words).length ? "change" : null)],
  ["ip", ipForm],
  ["journalctl", (words) => (has(words, /^--vac/) ? "delete" : has(words, /^--cursor-/) ? "file" : has(words, /^--(?:fl|rel|rot|se|sm|syn|up)/) || hidesOption(words, 0) ? "change" : null)],
  ["rsync", copyForm("rsync")],
  ["scp", copyForm("scp")],
  ["ss", (words) => (has(words, /^-[a-zA-Z0-9]*[DK]|^--(?:di|k)/) || has(words, HIDDEN_WORD) ? "change" : null)],
]);

export const unclearLine = (command) => UNCLEAR_LINE.test(command);

export function classifyHostForm(program, words, { text = "", front = [], word = program, unclear = false } = {}) {
  const before = `${joined(front)} `.trimStart();
  const verdict = (form) => ({ tool: program, target: null, cls: FORMS[form].cls, why: `${program} as written here ${FORMS[form].what}`, ...(FORMS[form].hostEdit && { hostEdit: true }) });
  if (FRONT_CHANGES.test(before)) return verdict("change");
  const plain = FRONT.test(before) && SYSTEM_PLACE.test(word) && !unclear;
  if (plain && words.length === 1 && ["--version", "-V"].includes(words[0])) return null;
  const form = HELD_BEFORE.get(program)?.(words, text) ?? READ_BEFORE.get(program)?.(words) ?? (READ_BEFORE.has(program) && (hidesOption(words) || PIPED_WORDS.test(before)) ? "change" : null);
  return form && verdict(form === "read" && !plain ? "unlisted" : form);
}
