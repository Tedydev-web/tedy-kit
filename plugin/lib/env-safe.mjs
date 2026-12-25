import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join, posix, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectInodes, real, realDeep } from "./cli-registry.mjs";
import { atomicWriteSync, openRegularFileReadOnly } from "./hook-io.mjs";
import { RUNNER_SECRET_DIR } from "./infra-classify-aws.mjs";
import { loadInventory, tierOfTarget } from "./infra-classify.mjs";
import { resolveEnvironment } from "./infra-run-env.mjs";
import { redactor } from "./infra-run-secrets.mjs";
import { killProcessGroupSync } from "./process-safety.mjs";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";
import { KILL_FILE, stateDir } from "./state-dir.mjs";

export const USAGE = [
  "usage: tedy env inspect <file> [--keys K1,K2] [--json]",
  "       tedy env inspect --env <map>/<dev|staging> --remote-file </abs/.env> [--host <h>] [--keys K1,K2] [--json]",
  "       tedy env clip <file> (--key <KEY> [--rewrite-host <host[:port]>] | --template <tpl> [--urlencode]) [--ttl 45] [--multi-paste]",
  "       tedy env clip --env <map>/<dev|staging> --remote-file </abs/.env> [--host <h>] (--key <KEY> [--rewrite-host <host[:port]>] | --template <tpl> [--urlencode]) [--ttl 45] [--multi-paste]",
  "       tedy env run <file> (--keys K1,K2 | --all | --file-var NAME_FILE=KEY) [--set KEY=VALUE ...] -- <program> <args...>",
  "       tedy env run --env <map>/<dev|staging> --remote-file </abs/.env> [--host <h>] (--keys K1,K2 | --all | --file-var NAME_FILE=KEY) [--set KEY=VALUE ...] -- <program> <args...>",
  "       tedy env set <file> KEY=VALUE [KEY2=VALUE2 ...] [--unset KEY ...] [--create] [--overwrite]",
].join("\n");

export const MAX_ENV_BYTES = 512 * 1024;
export const OUTPUT_CAP = 20_000;
export const DEFAULT_CLIP_TTL = 45;
const MAX_CAPTURE_BYTES = 16 * 1024 * 1024;
const MIN_CLIP_TTL = 5;
const MAX_CLIP_TTL = 300;
const STALE_SECRET_DIR_MS = 15 * 60 * 1000;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const SSH_TIMEOUT_MS = 20_000;
const CLIP_TIMEOUT_MS = 5_000;
const REFUSED = 2;
const UNREADABLE = 3;
const THIS_MODULE = fileURLToPath(import.meta.url);

const ENV_BASENAME_RE = /^(?:\.env(?:\.[A-Za-z0-9._-]+)?|[A-Za-z0-9._-]+\.env)$/;
const TEMPLATE_BASENAME_RE = /(?:^|\.)(?:example|sample|template|schema|dist)$/i;
const PROD_BASENAME_RE = /(?:^|[._-])(?:prod|production|mainnet)(?:$|[._-])/i;
const REMOTE_ENV_PATH_RE = /^\/[A-Za-z0-9._/@:+-]+$/;
const HOST_PORT_RE = /^(?:\[[0-9a-fA-F:]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?$/;
const FILE_VAR_NAME_RE = /^[A-Z][A-Z0-9_]*_FILE$/;
const KEY_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLACEHOLDER_RE = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
const URI_SCHEME_RE = /^(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|redis|rediss|amqp|amqps|http|https|kafka|nats|clickhouse|mssql|sqlserver):\/\//i;
const MULTI_HOST_URI_RE = /^([a-z][a-z0-9+.-]*:\/\/)(?:([^/?#@]*)@)?([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i;
const SENSITIVE_KEY_RE = /(?:^|_)(?:SECRET|KEY|TOKEN|PASS|PASSWORD|PASSWD|PWD|AUTH|CREDENTIAL|CRED|PRIVATE|PRIV|SIGNING|SALT|PEPPER|JWT|COOKIE|SESSION|SEED|MNEMONIC|APIKEY|WEBHOOK|DSN|CERT|PEM|HASH|HMAC|PIN|OTP|TOTP|ENCRYPTION|MASTER|ACCESS|REFRESH|BEARER|PAT)(?:$|_)/i;
const SAFE_SCALAR_KEY_RE = /(?:^|_)(?:ENV|MODE|PORT|HOST|HOSTNAME|DB|DATABASE|DB_NAME|SCHEMA|REGION|TZ|TIMEZONE|LOG_LEVEL|LEVEL|STAGE|TIER|PREFIX|DRIVER|DIALECT|CLUSTER|NETWORK|CHAIN_ID|ENABLED|DEBUG|TIMEOUT|TTL|LIMIT|MAX|MIN|POOL|WORKERS|CONCURRENCY|VERSION|APP_NAME|SERVICE_NAME|BOT_USERNAME)(?:$|_)/i;
const SAFE_QUERY_NAMES = new Set(["authSource", "authMechanism", "retryWrites", "w", "ssl", "tls", "replicaSet", "directConnection", "readPreference", "connectTimeoutMS", "socketTimeoutMS", "schema", "sslmode", "db", "timeout"]);
const SAFE_QUERY_VALUE_RE = /^[A-Za-z0-9._-]+$/;

const BLOCKED_RUN_PROGRAMS = new Set([
  "sh", "bash", "zsh", "dash", "fish", "ksh", "csh", "tcsh",
  "echo", "printf", "env", "printenv", "set", "export",
  "cat", "head", "tail", "less", "more", "bat", "tee",
  "awk", "gawk", "mawk", "sed", "grep", "egrep", "fgrep", "rg", "cut", "tr", "rev", "tac", "nl", "sort", "uniq", "paste", "fold", "fmt",
  "base64", "base32", "base16", "xxd", "od", "hexdump", "strings",
  "eval", "exec", "xargs", "nice", "timeout", "nohup", "stdbuf", "ionice", "setsid", "taskset", "chrt", "flock",
  "strace", "ltrace", "unshare", "busybox", "watch", "parallel", "script", "expect", "unbuffer", "nsenter",
  "systemd-run", "runuser", "sg", "chroot", "firejail", "bwrap", "fakeroot", "command", "builtin", "time", "at", "batch", "tmux", "screen", "find",
  "wl-copy", "wl-paste", "xclip", "xsel", "pbcopy", "pbpaste",
  "git", "gh", "ssh", "scp", "sftp", "ftp", "rsync", "wget", "nc", "ncat", "socat", "telnet",
  "aws", "terraform", "tofu", "ansible", "ansible-playbook", "kubectl", "helm", "docker", "docker-compose", "podman",
  "pass", "gpg", "gpg2", "sudo", "su", "doas",
  "rm", "mv", "cp", "ln", "install", "truncate", "dd", "patch", "shred", "unlink", "chmod", "chown", "tar", "zip", "unzip",
  "kill", "pkill", "systemctl", "service", "crontab",
]);
const BLOCKED_PROGRAM_PREFIX_RE = /^(?:git-|ansible-|docker-|ssh-|gpg)/;
const INTERPRETER_BIN_RE = /^(?:node(?:js)?[\d.]*|bun|deno|python[\d.]*|ruby[\d.]*|perl[\d.]*|php[\d.]*)$/i;
const INLINE_LONG_FLAGS = new Set(["--eval", "--print", "--require", "--import", "--loader", "--experimental-loader", "--test-preload", "--preload"]);
const SAFE_PYTHON_MODULES = new Set(["pytest", "unittest"]);
const CURL_LEAK_LONG_FLAGS = new Set(["--verbose", "--trace", "--trace-ascii", "--trace-config", "--include", "--dump-header", "--write-out", "--config"]);

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const scrubShape = redactor([]);
const within = (dir, target) => target === dir || target.startsWith(dir.endsWith(sep) ? dir : dir + sep);
const capped = (text) => (text.length > OUTPUT_CAP ? `${text.slice(0, OUTPUT_CAP)}\n… cut at ${OUTPUT_CAP} characters\n` : text);
const hasProdPathSegment = (targetPath) => String(targetPath ?? "").split(/[\\/]/).some((seg) => seg && PROD_BASENAME_RE.test(seg));

export function realOsHome() {
  try {
    return userInfo().homedir || homedir();
  } catch (err) {
    return err ? homedir() : homedir();
  }
}

function looksHighEntropySecret(value) {
  if (/^[0-9a-f]{24,}$/i.test(value)) return true;
  if (value.length >= 24 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) && !/\s/.test(value)) return true;
  if (/[:@]/.test(value) && !HOST_PORT_RE.test(value)) return true;
  return false;
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch (err) {
    if (!(err instanceof URIError)) throw err;
    return text;
  }
}

function sanitizePathname(pathname, redactPath, redactedValues) {
  if (!pathname || pathname === "/") return { safePath: pathname || "", redacted: false };
  const parts = pathname.split("/");
  if (redactPath) {
    if (pathname.length >= 4) redactedValues.push(pathname);
    for (const seg of parts) {
      if (seg.length >= 8 || (seg.length >= 6 && /[0-9_-]/.test(seg)) || looksHighEntropySecret(seg)) {
        redactedValues.push(seg);
      }
    }
    return { safePath: "/***", redacted: true };
  }
  let redacted = false;
  const out = parts.map((seg) => {
    if (!seg) return seg;
    if (scrubShape(seg) !== seg || looksHighEntropySecret(seg)) {
      if (seg.length >= 4) redactedValues.push(seg);
      redacted = true;
      return "***";
    }
    return seg;
  });
  return { safePath: out.join("/"), redacted };
}

function sanitizeQueryPairs(pairs, redactedValues) {
  const safeParams = [];
  let redactedQuery = false;
  for (const [k, rawVal, decodedVal] of pairs) {
    const val = decodedVal ?? rawVal;
    const keepSafe =
      SAFE_QUERY_NAMES.has(k) &&
      val.length <= 48 &&
      SAFE_QUERY_VALUE_RE.test(val) &&
      scrubShape(val) === val &&
      !looksHighEntropySecret(val);
    if (keepSafe) {
      safeParams.push(`${k}=${val}`);
    } else {
      safeParams.push(`${k}=***`);
      redactedQuery = true;
      if (rawVal.length >= 4) redactedValues.push(rawVal);
      if (val.length >= 4 && val !== rawVal) redactedValues.push(val);
    }
  }
  return { search: safeParams.length ? `?${safeParams.join("&")}` : "", redactedQuery };
}

function parseMultiHostUri(raw, { redactPath = false } = {}) {
  const m = MULTI_HOST_URI_RE.exec(raw);
  if (!m) return null;
  const [, proto, userinfo = "", hostPart, pathname = "", queryPart = "", hashPart = ""] = m;
  const redactedValues = [];
  let username = "";
  let password = "";
  let hadCredentials = false;
  let auth = "";
  if (userinfo) {
    const colon = userinfo.indexOf(":");
    username = colon === -1 ? userinfo : userinfo.slice(0, colon);
    password = colon === -1 ? "" : userinfo.slice(colon + 1);
    hadCredentials = Boolean(username || password);
    auth = `${username ? "***" : ""}${password ? ":***" : ""}@`;
    if (password) redactedValues.push(password, safeDecode(password));
    if (username.length >= 4) redactedValues.push(username, safeDecode(username));
  }
  const { safePath, redacted: redactedPath } = sanitizePathname(pathname, redactPath, redactedValues);
  const pairs = [];
  if (queryPart.length > 1) {
    for (const part of queryPart.slice(1).split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const rawK = eq === -1 ? part : part.slice(0, eq);
      const rawV = eq === -1 ? "" : part.slice(eq + 1);
      pairs.push([safeDecode(rawK), rawV, safeDecode(rawV.replace(/\+/g, " "))]);
    }
  }
  const { search, redactedQuery } = sanitizeQueryPairs(pairs, redactedValues);
  const hashVal = hashPart.length > 1 ? hashPart.slice(1) : "";
  if (hashVal.length >= 4) redactedValues.push(hashVal, safeDecode(hashVal));
  const safeUri = `${proto}${auth}${hostPart}${safePath}${search}${hashPart ? "#***" : ""}`;
  return {
    safeUri,
    hadCredentials: hadCredentials || redactedQuery || redactedPath || Boolean(hashPart),
    username,
    password,
    redactedValues: [...new Set(redactedValues.filter((v) => v.length >= 4))],
  };
}

export function sanitizeUri(raw, { redactPath = false } = {}) {
  let url;
  try {
    url = new URL(raw);
  } catch (err) {
    return err ? parseMultiHostUri(raw, { redactPath }) : null;
  }
  const redactedValues = [];
  const hadCredentials = Boolean(url.username || url.password);
  const auth = hadCredentials ? `${url.username ? "***" : ""}${url.password ? ":***" : ""}@` : "";
  if (url.password) redactedValues.push(url.password, safeDecode(url.password));
  if (url.username && url.username.length >= 4) redactedValues.push(url.username, safeDecode(url.username));
  const pairs = [];
  if (url.search.length > 1) {
    for (const part of url.search.slice(1).split("&")) {
      if (!part) continue;
      const eq = part.indexOf("=");
      const rawK = eq === -1 ? part : part.slice(0, eq);
      const rawV = eq === -1 ? "" : part.slice(eq + 1);
      pairs.push([safeDecode(rawK), rawV, safeDecode(rawV.replace(/\+/g, " "))]);
    }
  }
  const { search, redactedQuery } = sanitizeQueryPairs(pairs, redactedValues);
  const { safePath, redacted: redactedPath } = sanitizePathname(url.pathname, redactPath, redactedValues);
  if (url.hash.length > 1) {
    const hashVal = url.hash.slice(1);
    if (hashVal.length >= 4) redactedValues.push(hashVal, safeDecode(hashVal));
  }
  const safeUri = `${url.protocol}//${auth}${url.host}${safePath}${search}${url.hash ? "#***" : ""}`;
  return {
    safeUri,
    hadCredentials: hadCredentials || redactedQuery || redactedPath || Boolean(url.hash),
    username: url.username,
    password: url.password,
    redactedValues: [...new Set(redactedValues.filter((v) => v.length >= 4))],
  };
}

export function parseDotenv(text) {
  const entries = new Map();
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lead = lines[i].trimStart();
    if (!lead || lead.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(lead);
    if (!match) continue;
    const key = match[1];
    let rest = match[2].trimStart();
    let value = "";
    if (rest.startsWith('"')) {
      rest = rest.slice(1);
      let acc = "";
      let closed = false;
      for (;;) {
        for (let j = 0; j < rest.length; j += 1) {
          const ch = rest[j];
          if (ch === "\\" && j + 1 < rest.length) {
            const next = rest[j + 1];
            acc += next === "n" ? "\n" : next === "r" ? "\r" : next === "t" ? "\t" : next;
            j += 1;
            continue;
          }
          if (ch === '"') {
            closed = true;
            break;
          }
          acc += ch;
        }
        if (closed || i + 1 >= lines.length) break;
        acc += "\n";
        i += 1;
        rest = lines[i];
      }
      value = acc;
    } else if (rest.startsWith("'")) {
      rest = rest.slice(1);
      let acc = "";
      for (;;) {
        const end = rest.indexOf("'");
        if (end !== -1) {
          acc += rest.slice(0, end);
          break;
        }
        acc += rest;
        if (i + 1 >= lines.length) break;
        acc += "\n";
        i += 1;
        rest = lines[i];
      }
      value = acc;
    } else {
      const commentAt = rest.search(/\s+#/);
      value = (commentAt !== -1 ? rest.slice(0, commentAt) : rest).trim();
    }
    entries.set(key, value);
  }
  return entries;
}

export function classifyEnvEntry(key, value, { isTemplate = false } = {}) {
  const bytes = Buffer.byteLength(value, "utf8");
  if (isTemplate) {
    if (URI_SCHEME_RE.test(value)) {
      const parsed = sanitizeUri(value, { redactPath: false });
      if (parsed) return { key, classification: "template", safeValue: parsed.safeUri, bytes };
    }
    return { key, classification: "template", safeValue: scrubShape(value), bytes };
  }
  if (URI_SCHEME_RE.test(value)) {
    const parsed = sanitizeUri(value, { redactPath: SENSITIVE_KEY_RE.test(key) });
    if (parsed) {
      return {
        key,
        classification: parsed.hadCredentials || SENSITIVE_KEY_RE.test(key) ? "uri-redacted" : "uri",
        safeValue: parsed.safeUri,
        bytes,
      };
    }
  }
  if (value === "") return { key, classification: "empty", safeValue: "", bytes: 0 };
  if (SENSITIVE_KEY_RE.test(key) || scrubShape(value) !== value) {
    return { key, classification: "redacted", safeValue: `<redacted: ${bytes} bytes>`, bytes };
  }
  if (/^(?:true|false|yes|no|on|off)$/i.test(value)) return { key, classification: "boolean", safeValue: value, bytes };
  if (/^-?\d+(?:\.\d+)?$/.test(value) && value.length <= 12) return { key, classification: "number", safeValue: value, bytes };
  if (SAFE_SCALAR_KEY_RE.test(key) && value.length <= 64 && !/[\r\n\t]/.test(value) && !looksHighEntropySecret(value)) {
    return { key, classification: "scalar", safeValue: value, bytes };
  }
  return { key, classification: "redacted", safeValue: `<redacted: ${bytes} bytes>`, bytes };
}

function expandSecretVariants(value) {
  const raw = String(value ?? "");
  if (raw.length < 4) return [];
  const base64 = Buffer.from(raw, "utf8").toString("base64");
  const jsonEscaped = JSON.stringify(raw).slice(1, -1);
  const forms = [raw, base64, base64.replace(/=+$/, ""), encodeURIComponent(raw), encodeURI(raw), jsonEscaped];
  if (raw.includes("+")) forms.push(raw.replace(/\+/g, " "));
  for (const candidate of [raw, raw.replace(/\+/g, " ")]) {
    const decoded = safeDecode(candidate);
    if (decoded.length >= 4 && decoded !== raw) forms.push(decoded);
  }
  if (raw.includes("\n")) {
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.length >= 12) forms.push(trimmed);
    }
  }
  return forms.filter((part) => part.length >= 4);
}

export function buildEnvScrubber(entries, extraValues = [], { isTemplate = false } = {}) {
  const rawSecrets = [...extraValues];
  for (const [key, value] of entries.entries()) {
    if (isTemplate) {
      if (URI_SCHEME_RE.test(value)) {
        const parsed = sanitizeUri(value, { redactPath: false });
        if (parsed?.redactedValues?.length) rawSecrets.push(...parsed.redactedValues);
      }
      continue;
    }
    const classified = classifyEnvEntry(key, value);
    if (["empty", "boolean", "number", "scalar", "uri"].includes(classified.classification)) continue;
    rawSecrets.push(value);
    if (URI_SCHEME_RE.test(value)) {
      const parsed = sanitizeUri(value, { redactPath: SENSITIVE_KEY_RE.test(key) });
      if (parsed?.redactedValues?.length) rawSecrets.push(...parsed.redactedValues);
    }
  }
  const forms = [...new Set(rawSecrets.flatMap(expandSecretVariants))].sort((a, b) => b.length - a.length);
  return (text) => scrubShape(forms.reduce((out, form) => out.split(form).join("***"), String(text ?? "")));
}

function envHomes(env) {
  const raw = [env?.HOME, homedir(), realOsHome()].filter(Boolean);
  return [...new Set(raw.flatMap((dir) => [resolve(dir), real(dir), realDeep(dir)]))];
}

function isPasswordStorePath(targetPath, homes) {
  for (const home of homes) {
    const prefix = home.endsWith(sep) ? home : home + sep;
    if (!targetPath.startsWith(prefix)) continue;
    const child = targetPath.slice(prefix.length).split(sep)[0];
    if (child.startsWith(".password-store")) return true;
  }
  return false;
}

function protectedCredentialRoots(env, state) {
  const homes = envHomes(env);
  const profiles = [...new Set([profileDir(env), profileDir({})])];
  const states = [...new Set([state, stateDir({})])];
  const passRoots = [];
  for (const prof of profiles) {
    if (!existsSync(join(prof, "infra.json"))) continue;
    const inv = loadInventory(prof);
    if (typeof inv.infra?.pass?.root === "string" && inv.infra.pass.root.trim()) {
      passRoots.push(resolve(expandHome(inv.infra.pass.root.trim())));
    }
  }
  const passwordStoreDirs = [];
  for (const home of homes) {
    if (!existsSync(home)) continue;
    try {
      for (const name of readdirSync(home)) {
        if (name.startsWith(".password-store")) passwordStoreDirs.push(join(home, name));
      }
    } catch (err) {
      if (err?.code !== "EACCES" && err?.code !== "ENOENT") continue;
    }
  }
  const credentialRoots = [
    ...states.flatMap((s) => [join(s, "grants"), join(s, RUNNER_SECRET_DIR), join(s, "locks")]),
    ...profiles,
    ...homes.flatMap((h) => [join(h, ".ssh"), join(h, ".aws"), join(h, ".gnupg"), join(h, ".config", "gh")]),
    ...passwordStoreDirs,
    ...passRoots,
  ];
  const agentConfigRoots = [
    ...homes.flatMap((h) => [join(h, ".claude"), join(h, ".gemini"), join(h, ".t3", "userdata", "providers", "antigravity")]),
    ...(env?.TEDY_GEMINI_DIR ? [resolve(expandHome(env.TEDY_GEMINI_DIR))] : []),
    ...(env?.TEDY_T3_PROVIDERS_DIR ? [resolve(expandHome(env.TEDY_T3_PROVIDERS_DIR))] : []),
    ...(env?.T3CODE_HOME ? [join(resolve(expandHome(env.T3CODE_HOME)), "userdata", "providers", "antigravity")] : []),
  ];
  const expandRoots = (list) => [...new Set(list.flatMap((dir) => [resolve(dir), real(dir), realDeep(dir)]))];
  return {
    homes,
    allRoots: expandRoots([...credentialRoots, ...agentConfigRoots]),
    inodeRoots: [...new Set(credentialRoots.map((dir) => real(dir)))],
  };
}

function resolveLocalEnvSource(fileArg, { cwd, env, state, requireNonProd }) {
  const resolved = resolve(cwd, expandHome(fileArg));
  const rawBase = basename(resolved);
  if (!ENV_BASENAME_RE.test(rawBase)) {
    return { code: REFUSED, error: `env-safe only reads .env files (.env, .env.*, *.env); refused ${rawBase}` };
  }
  const { homes, allRoots, inodeRoots } = protectedCredentialRoots(env, state);
  const resolvedDeep = realDeep(resolved);
  if (
    allRoots.some((root) => within(root, resolved) || within(root, resolvedDeep)) ||
    isPasswordStorePath(resolved, homes) ||
    isPasswordStorePath(resolvedDeep, homes)
  ) {
    return { code: REFUSED, error: "refused: path resolves inside a protected credential, state, or profile directory" };
  }
  let realPath;
  try {
    realPath = realpathSync(resolved);
  } catch (err) {
    return { code: UNREADABLE, error: `could not open ${fileArg} (${err?.code || err?.message || "missing"})` };
  }
  const realBase = basename(realPath);
  if (!ENV_BASENAME_RE.test(realBase)) {
    return { code: REFUSED, error: `refused: symlink target ${realBase} is not a .env file` };
  }
  if (allRoots.some((root) => within(root, realPath)) || isPasswordStorePath(realPath, homes)) {
    return { code: REFUSED, error: "refused: symlink target resolves inside a protected directory" };
  }
  const isProdNamed = hasProdPathSegment(resolved) || hasProdPathSegment(realPath);
  if (requireNonProd && isProdNamed) {
    return { code: REFUSED, error: `refused: prod-named env path (${fileArg}) cannot be clipped or injected into commands` };
  }
  let text;
  try {
    const opened = openRegularFileReadOnly(realPath);
    try {
      if (opened.stat.size > MAX_ENV_BYTES) {
        return { code: REFUSED, error: `refused: ${rawBase} exceeds ${MAX_ENV_BYTES} bytes` };
      }
      if (opened.stat.nlink > 1) {
        const protectedInodes = new Set(inodeRoots.flatMap((dir) => [...collectInodes(dir)]));
        if (protectedInodes.has(`${opened.stat.dev}:${opened.stat.ino}`)) {
          return { code: REFUSED, error: "refused: file shares an inode with a protected credential or state file" };
        }
      }
      text = readFileSync(opened.fd, "utf8");
    } finally {
      closeSync(opened.fd);
    }
  } catch (err) {
    return { code: UNREADABLE, error: `could not read ${fileArg} (${err?.code || err?.message || "unreadable"})` };
  }
  const isTemplate = !isProdNamed && TEMPLATE_BASENAME_RE.test(realBase);
  return {
    text,
    entries: parseDotenv(text),
    source: realPath,
    tier: isProdNamed ? "prod-named" : isTemplate ? "template" : "local",
    isTemplate,
  };
}

function defaultSshRead(host, remoteFile) {
  const remoteCmd = [
    `p='${remoteFile}'`,
    '[ -f "$p" ] || exit 3',
    'rp=$(readlink -f -- "$p" 2>/dev/null) || { [ ! -L "$p" ] && rp="$p"; } || exit 2',
    '[ -f "$rp" ] || exit 3',
    'case "$rp" in */[Pp][Rr][Oo][Dd]/*|*/[Pp][Rr][Oo][Dd][Uu][Cc][Tt][Ii][Oo][Nn]/*|*/[Mm][Aa][Ii][Nn][Nn][Ee][Tt]/*|*[._/-][Pp][Rr][Oo][Dd]|*[._/-][Pp][Rr][Oo][Dd][._-]*|*[._/-][Pp][Rr][Oo][Dd][Uu][Cc][Tt][Ii][Oo][Nn]|*[._/-][Pp][Rr][Oo][Dd][Uu][Cc][Tt][Ii][Oo][Nn][._-]*|*[._/-][Mm][Aa][Ii][Nn][Nn][Ee][Tt]|*[._/-][Mm][Aa][Ii][Nn][Nn][Ee][Tt][._-]*) exit 2;; esac',
    'bn=${rp##*/}',
    'case "$bn" in .env|.env.*|*.env) cat -- "$rp";; *) exit 2;; esac',
  ].join("; ");
  return execFileSync(
    "ssh",
    ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "--", host, remoteCmd],
    { encoding: "utf8", maxBuffer: MAX_ENV_BYTES + 4096, timeout: SSH_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] },
  );
}

function resolveRemoteEnvSource(spec, remoteFile, explicitHost, { env, state, sshReader }) {
  const realDefaultState = stateDir({});
  if (env?.TEDY_INFRA_OFF || existsSync(join(state, KILL_FILE)) || existsSync(join(realDefaultState, KILL_FILE))) {
    return { code: REFUSED, error: "refused: the infra kill switch is active" };
  }
  if (!remoteFile || !REMOTE_ENV_PATH_RE.test(remoteFile) || remoteFile.split("/").includes("..")) {
    return { code: REFUSED, error: "refused: --remote-file must be a clean absolute POSIX path to a .env file with no '..' or shell metacharacters" };
  }
  const remoteBase = posix.basename(remoteFile);
  if (!ENV_BASENAME_RE.test(remoteBase)) {
    return { code: REFUSED, error: `refused: remote file ${remoteBase} is not a .env file` };
  }
  if (hasProdPathSegment(remoteFile)) {
    return { code: REFUSED, error: `refused: prod-named remote env path (${remoteFile}) is blocked` };
  }
  const inventory = loadInventory(profileDir(env));
  const context = resolveEnvironment(inventory, spec);
  if (context.refusal) return { code: REFUSED, error: `refused: ${context.refusal}` };
  if (context.tier !== "dev" && context.tier !== "staging") {
    return { code: REFUSED, error: `refused: ${context.spec} is tier ${context.tier}; env-safe only allows mapped dev or staging environments, never prod or unknown` };
  }
  if (!context.hosts.length) {
    return { code: REFUSED, error: `refused: ${context.spec} maps no SSH host in infra.json` };
  }
  const host = explicitHost || context.hosts[0];
  if (!context.hosts.includes(host) || host.startsWith("-")) {
    return { code: REFUSED, error: `refused: host ${host} is not mapped to ${context.spec}` };
  }
  const hostTier = tierOfTarget(inventory, { kind: "host", name: host });
  if (hostTier !== "dev" && hostTier !== "staging") {
    return { code: REFUSED, error: `refused: host ${host} resolves to tier ${hostTier} across project maps; env-safe refuses prod or unknown hosts` };
  }
  let text;
  try {
    text = (sshReader || defaultSshRead)(host, remoteFile);
  } catch (err) {
    const code = err?.status === REFUSED ? REFUSED : UNREADABLE;
    return { code, error: `could not read ${host}:${remoteFile} via ssh (${err?.code || err?.status || err?.message || "ssh failed"})` };
  }
  if (Buffer.byteLength(text, "utf8") > MAX_ENV_BYTES) {
    return { code: REFUSED, error: `refused: ${host}:${remoteFile} exceeds ${MAX_ENV_BYTES} bytes` };
  }
  const isTemplate = TEMPLATE_BASENAME_RE.test(remoteBase);
  return {
    text,
    entries: parseDotenv(text),
    source: `${context.spec}@${host}:${remoteFile}`,
    tier: context.tier,
    isTemplate,
  };
}

function writeAudit(state, fields, warn) {
  try {
    mkdirSync(state, { recursive: true, mode: 0o700 });
    appendFileSync(join(state, "env-safe-audit.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), ...fields })}\n`, { mode: 0o600 });
  } catch (err) {
    if (warn && err?.code !== "EACCES" && err?.code !== "EROFS") warn(`env-safe: audit write skipped (${err?.code || err?.message})\n`);
  }
}

function parseSharedFlags(args) {
  const flags = { fileVars: [], sets: [], unsets: [] };
  const positional = [];
  const listFlags = new Set(["--file-var", "--set", "--unset"]);
  const valueFlags = new Set(["--file", "--env", "--remote-file", "--host", "--keys", "--key", "--template", "--rewrite-host", "--ttl"]);
  const flagMap = { "file-var": "fileVars", set: "sets", unset: "unsets" };
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--json" || a === "--urlencode" || a === "--multi-paste" || a === "--all" || a === "--create" || a === "--overwrite" || a === "--help" || a === "-h") {
      flags[a.replace(/^-+/, "")] = true;
      continue;
    }
    if (listFlags.has(a) || valueFlags.has(a)) {
      const val = args[i + 1];
      if (val === undefined) return { error: `missing value for ${a}` };
      const key = a.slice(2);
      if (listFlags.has(a)) flags[flagMap[key]].push(val);
      else flags[key] = val;
      i += 1;
      continue;
    }
    if (a.startsWith("--") && a.includes("=")) {
      const eq = a.indexOf("=");
      const k = a.slice(2, eq);
      const v = a.slice(eq + 1);
      if (k in flagMap) {
        flags[flagMap[k]].push(v);
        continue;
      }
      if (!valueFlags.has(`--${k}`)) {
        return { error: `unknown option --${k}` };
      }
      flags[k] = v;
      continue;
    }
    if (a.startsWith("-")) return { error: `unknown option ${a}` };
    positional.push(a);
  }
  return { flags, positional };
}

function loadSource(flags, positional, { cwd, env, state, requireNonProd, sshReader }) {
  const hasRemote = Boolean(flags.env || flags["remote-file"]);
  const fileArg = flags.file || positional[0];
  if (hasRemote && fileArg) return { code: REFUSED, error: "specify either a local file or --env + --remote-file, not both" };
  if (hasRemote) {
    if (!flags.env || !flags["remote-file"]) return { code: REFUSED, error: "remote mode requires both --env <map>/<dev|staging> and --remote-file </abs/.env>" };
    if (positional.length) return { code: REFUSED, error: `unexpected positional argument: ${positional[0]}` };
    return resolveRemoteEnvSource(flags.env, flags["remote-file"], flags.host, { env, state, sshReader });
  }
  if (!fileArg) return { code: REFUSED, error: "missing <file> or --env <map>/<env> --remote-file <path>" };
  if (positional.length > (flags.file ? 0 : 1)) return { code: REFUSED, error: `unexpected positional argument: ${positional[1] ?? positional[0]}` };
  return resolveLocalEnvSource(fileArg, { cwd, env, state, requireNonProd });
}

function executableExists(bin, env) {
  const res = spawnSync("which", [bin], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 2000 });
  return res.status === 0;
}

export function resolveClipboardTarget(env = process.env, platform = process.platform, probe = {}) {
  const hasBin = probe.hasBin || ((bin) => executableExists(bin, env));
  const hasFile = probe.hasFile || ((p) => existsSync(p));
  const uid = probe.uid ?? (typeof process.getuid === "function" ? process.getuid() : null);
  if (platform === "darwin" && hasBin("pbcopy")) {
    return { backend: "pbcopy", env: { ...env }, supportsPasteOnce: false };
  }
  if (platform === "linux") {
    const runtimeDir = env.XDG_RUNTIME_DIR || (uid !== null ? `/run/user/${uid}` : "");
    const waylandDisplay = env.WAYLAND_DISPLAY || (runtimeDir && hasFile(join(runtimeDir, "wayland-0")) ? "wayland-0" : "");
    if (waylandDisplay && runtimeDir && hasFile(join(runtimeDir, waylandDisplay)) && hasBin("wl-copy")) {
      return {
        backend: "wl-copy",
        env: { ...env, XDG_RUNTIME_DIR: runtimeDir, WAYLAND_DISPLAY: waylandDisplay },
        supportsPasteOnce: true,
      };
    }
    const xDisplay = env.DISPLAY || (hasFile("/tmp/.X11-unix/X0") ? ":0" : "");
    if (xDisplay && hasBin("xclip")) {
      return { backend: "xclip", env: { ...env, DISPLAY: xDisplay }, supportsPasteOnce: false };
    }
    if (xDisplay && hasBin("xsel")) {
      return { backend: "xsel", env: { ...env, DISPLAY: xDisplay }, supportsPasteOnce: false };
    }
  }
  return null;
}

function writeClipboardNative(target, payload, { pasteOnce, ttl }) {
  const args =
    target.backend === "wl-copy"
      ? ["--trim-newline", ...(pasteOnce ? ["--paste-once"] : [])]
      : target.backend === "xclip"
        ? ["-selection", "clipboard", "-i"]
        : target.backend === "xsel"
          ? ["--clipboard", "--input"]
          : [];
  const res = spawnSync(target.backend, args, {
    input: payload,
    env: target.env,
    stdio: ["pipe", "ignore", "ignore"],
    timeout: CLIP_TIMEOUT_MS,
  });
  if (res.error || res.status !== 0) {
    throw new Error(`${target.backend} failed (${res.error?.message || `exit ${res.status}`})`);
  }
  const digest = sha256(payload.replace(/\r?\n$/, ""));
  const cleaner = spawn(process.execPath, [THIS_MODULE, "__clear-clip", target.backend, digest, String(ttl)], {
    detached: true,
    stdio: "ignore",
    env: target.env,
  });
  cleaner.unref();
}

export function clearClipboardIfDigestMatches(backend, expectedDigest, { env = process.env, runner = spawnSync } = {}) {
  const readSpec =
    backend === "wl-copy"
      ? ["wl-paste", ["--no-newline"]]
      : backend === "xclip"
        ? ["xclip", ["-selection", "clipboard", "-o"]]
        : backend === "xsel"
          ? ["xsel", ["--clipboard", "--output"]]
          : backend === "pbcopy"
            ? ["pbpaste", []]
            : null;
  if (!readSpec) return false;
  const current = runner(readSpec[0], readSpec[1], { env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: CLIP_TIMEOUT_MS });
  if (current.error || current.status !== 0 || typeof current.stdout !== "string") return false;
  if (sha256(current.stdout.replace(/\r?\n$/, "")) !== expectedDigest) return false;
  let clearRes;
  if (backend === "wl-copy") {
    clearRes = runner("wl-copy", ["--clear"], { env, stdio: "ignore", timeout: CLIP_TIMEOUT_MS });
  } else if (backend === "xclip") {
    clearRes = runner("xclip", ["-selection", "clipboard", "-i"], { input: "", env, stdio: ["pipe", "ignore", "ignore"], timeout: CLIP_TIMEOUT_MS });
  } else if (backend === "xsel") {
    clearRes = runner("xsel", ["--clipboard", "--clear"], { env, stdio: "ignore", timeout: CLIP_TIMEOUT_MS });
  } else if (backend === "pbcopy") {
    clearRes = runner("pbcopy", [], { input: "", env, stdio: ["pipe", "ignore", "ignore"], timeout: CLIP_TIMEOUT_MS });
  }
  return Boolean(clearRes && !clearRes.error && clearRes.status === 0);
}

function handleInspect(args, { cwd, env, state, write, warn, sshReader }) {
  const parsed = parseSharedFlags(args);
  if (parsed.error) {
    warn(`env-safe: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const src = loadSource(parsed.flags, parsed.positional, { cwd, env, state, requireNonProd: false, sshReader });
  if (src.error) {
    warn(`env-safe: ${src.error}\n`);
    return src.code;
  }
  const filterKeys = parsed.flags.keys
    ? parsed.flags.keys.split(",").map((k) => k.trim()).filter(Boolean)
    : null;
  if (filterKeys && filterKeys.some((k) => !KEY_NAME_RE.test(k))) {
    warn("env-safe: invalid key name in --keys\n");
    return REFUSED;
  }
  const scrubber = buildEnvScrubber(src.entries, [], { isTemplate: src.isTemplate });
  const items = [];
  for (const [key, value] of src.entries.entries()) {
    if (filterKeys && !filterKeys.includes(key)) continue;
    const classified = classifyEnvEntry(key, value, { isTemplate: src.isTemplate });
    items.push({ ...classified, safeValue: scrubber(classified.safeValue) });
  }
  const missing = filterKeys ? filterKeys.filter((k) => !src.entries.has(k)) : [];
  writeAudit(state, { action: "inspect", source: src.source, tier: src.tier, keysCount: items.length }, warn);
  if (parsed.flags.json) {
    write(`${JSON.stringify({ source: src.source, tier: src.tier, kind: src.isTemplate ? "template" : "env", count: items.length, missing, entries: items }, null, 2)}\n`);
    return 0;
  }
  const header = `env-safe inspect (${src.tier}): ${src.source} — ${items.length} key(s)`;
  const rows = items.map((e) => `  ${e.key} = ${e.safeValue} [${e.classification}]`);
  const missLine = missing.length ? [`  missing: ${missing.join(", ")}`] : [];
  write(`${[header, ...rows, ...missLine].join("\n")}\n`);
  return 0;
}

function handleClip(args, { cwd, env, state, write, warn, sshReader, clipboardWriter, clipboardProbe }) {
  const parsed = parseSharedFlags(args);
  if (parsed.error) {
    warn(`env-safe: ${parsed.error}\n`);
    return REFUSED;
  }
  if (parsed.flags.help || parsed.flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  const { flags, positional } = parsed;
  if (Boolean(flags.key) === Boolean(flags.template)) {
    warn("env-safe clip: pass exactly one of --key <KEY> or --template <tpl>\n");
    return REFUSED;
  }
  const ttl = flags.ttl !== undefined ? Number(flags.ttl) : DEFAULT_CLIP_TTL;
  if (!Number.isInteger(ttl) || ttl < MIN_CLIP_TTL || ttl > MAX_CLIP_TTL) {
    warn(`env-safe clip: --ttl must be an integer between ${MIN_CLIP_TTL} and ${MAX_CLIP_TTL} seconds\n`);
    return REFUSED;
  }
  const src = loadSource(flags, positional, { cwd, env, state, requireNonProd: true, sshReader });
  if (src.error) {
    warn(`env-safe: ${src.error}\n`);
    return src.code;
  }
  let payload = "";
  const usedKeys = [];
  if (flags.key) {
    if (!KEY_NAME_RE.test(flags.key)) {
      warn(`env-safe clip: invalid key name ${flags.key}\n`);
      return REFUSED;
    }
    const val = src.entries.get(flags.key);
    if (val === undefined || val === "") {
      warn(`env-safe clip: key ${flags.key} is missing or empty\n`);
      return UNREADABLE;
    }
    usedKeys.push(flags.key);
    payload = val;
    if (flags["rewrite-host"]) {
      const targetHost = flags["rewrite-host"];
      if (!HOST_PORT_RE.test(targetHost)) {
        warn("env-safe clip: --rewrite-host must be a valid host or host:port (port 1-65535)\n");
        return REFUSED;
      }
      const explicitPort = targetHost.startsWith("[")
        ? targetHost.includes("]:") ? targetHost.slice(targetHost.lastIndexOf(":") + 1) : ""
        : targetHost.includes(":") ? targetHost.slice(targetHost.lastIndexOf(":") + 1) : "";
      if (explicitPort) {
        const portNum = Number(explicitPort);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          warn("env-safe clip: --rewrite-host port must be between 1 and 65535\n");
          return REFUSED;
        }
      }
      let url;
      try {
        url = new URL(val);
      } catch (err) {
        warn(`env-safe clip: --rewrite-host requires ${flags.key} to be a valid URI (${err?.code || "invalid"})\n`);
        return REFUSED;
      }
      if (url.protocol === "mongodb+srv:" && explicitPort) {
        warn("env-safe clip: mongodb+srv:// URIs do not accept an explicit port; use --template with mongodb:// instead\n");
        return REFUSED;
      }
      let probe;
      try {
        probe = new URL(`${url.protocol}//${targetHost}/`);
      } catch (err) {
        warn(`env-safe clip: invalid --rewrite-host target (${err?.code || "invalid host"})\n`);
        return REFUSED;
      }
      if (!probe.hostname) {
        warn("env-safe clip: invalid --rewrite-host target\n");
        return REFUSED;
      }
      url.host = targetHost;
      if (url.host !== probe.host) {
        warn("env-safe clip: --rewrite-host did not apply cleanly to target URI\n");
        return REFUSED;
      }
      payload = url.toString();
    }
  } else {
    const placeholders = [...flags.template.matchAll(PLACEHOLDER_RE)].map((m) => m[1]);
    if (!placeholders.length) {
      warn("env-safe clip: --template must contain at least one {{KEY}} placeholder\n");
      return REFUSED;
    }
    const missing = [...new Set(placeholders)].filter((k) => {
      const v = src.entries.get(k);
      return v === undefined || v === "";
    });
    if (missing.length) {
      warn(`env-safe clip: missing or empty template key(s): ${missing.join(", ")}\n`);
      return UNREADABLE;
    }
    usedKeys.push(...new Set(placeholders));
    payload = flags.template.replace(PLACEHOLDER_RE, (_, key) => {
      const val = src.entries.get(key);
      return flags.urlencode ? encodeURIComponent(val) : val;
    });
  }
  const scrubber = buildEnvScrubber(src.entries, [payload]);
  const preview = flags.template
    ? scrubber(flags.template.replace(PLACEHOLDER_RE, "***"))
    : URI_SCHEME_RE.test(payload)
      ? scrubber(sanitizeUri(payload, { redactPath: SENSITIVE_KEY_RE.test(flags.key) })?.safeUri ?? `<redacted: ${Buffer.byteLength(payload, "utf8")} bytes>`)
      : `<redacted: ${Buffer.byteLength(payload, "utf8")} bytes>`;
  let backendName = "custom";
  let pasteOnceUsed = false;
  if (clipboardWriter) {
    try {
      const info = clipboardWriter({ payload, ttl, pasteOnce: !flags["multi-paste"], keys: usedKeys, source: src.source });
      backendName = info?.backend || "custom";
      pasteOnceUsed = Boolean(info?.pasteOnce);
    } catch (err) {
      warn(`env-safe clip: clipboard write failed (${scrubber(err?.message || "error")}); secret was NOT printed\n`);
      return UNREADABLE;
    }
  } else {
    const target = resolveClipboardTarget(env, process.platform, clipboardProbe);
    if (!target) {
      warn("env-safe clip: no clipboard utility or Wayland/X11 display available (need wl-copy, xclip, xsel, or pbcopy); secret was NOT printed\n");
      return UNREADABLE;
    }
    backendName = target.backend;
    pasteOnceUsed = target.supportsPasteOnce && !flags["multi-paste"];
    try {
      writeClipboardNative(target, payload, { pasteOnce: pasteOnceUsed, ttl });
    } catch (err) {
      warn(`env-safe clip: ${scrubber(err?.message || "clipboard write failed")}; secret was NOT printed\n`);
      return UNREADABLE;
    }
  }
  writeAudit(state, { action: "clip", source: src.source, tier: src.tier, keys: usedKeys, backend: backendName, pasteOnce: pasteOnceUsed, ttl, bytes: Buffer.byteLength(payload, "utf8") }, warn);
  const modeNote = pasteOnceUsed ? `paste-once, auto-clear ${ttl}s` : `auto-clear ${ttl}s`;
  write(`copied to clipboard via ${backendName} (${modeNote}): ${preview} · 0 secret bytes printed\n`);
  return 0;
}

export function checkRunProgram(argv) {
  if (!Array.isArray(argv) || !argv.length || !argv[0]) return "missing command after --";
  const prog = basename(argv[0]);
  if (BLOCKED_RUN_PROGRAMS.has(prog) || BLOCKED_PROGRAM_PREFIX_RE.test(prog)) {
    return `refused: \`${prog}\` is blocked under env-safe run to prevent accidental secret dumps or gate bypasses; run the target test/client directly`;
  }
  if (INTERPRETER_BIN_RE.test(prog)) {
    const isPython = /^python/i.test(prog);
    const isDenoOrBun = /^(?:deno|bun)$/i.test(prog);
    let sawScript = false;
    for (let i = 1; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === "--") break;
      if (arg === "-") return `refused: reading code from stdin (\`-\`) on \`${prog}\` is blocked under env-safe run; pass a script file instead`;
      const longBase = arg.startsWith("--") && arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      if (INLINE_LONG_FLAGS.has(longBase) || (/^-[A-Za-z]*[eEcprR]/.test(arg) && !arg.startsWith("--"))) {
        return `refused: inline code or preload flag \`${arg}\` on \`${prog}\` is blocked under env-safe run; pass a script file instead`;
      }
      if (isPython && (arg === "-m" || /^-m.+/.test(arg))) {
        const mod = arg === "-m" ? argv[i + 1] : arg.slice(2);
        if (!SAFE_PYTHON_MODULES.has(mod)) {
          return `refused: \`${prog} -m ${mod || ""}\` is blocked under env-safe run; only pytest/unittest modules or script files are allowed`;
        }
        sawScript = true;
        if (arg === "-m") i += 1;
        continue;
      }
      if (!arg.startsWith("-")) {
        if (!sawScript && isDenoOrBun && (arg === "eval" || arg === "repl")) {
          return `refused: \`${prog} ${arg}\` is blocked under env-safe run; pass a script file or test subcommand instead`;
        }
        sawScript = true;
      }
    }
    if (!sawScript) return `refused: \`${prog}\` requires a script file path under env-safe run`;
  }
  if (prog === "curl") {
    for (const arg of argv.slice(1)) {
      const longBase = arg.startsWith("--") && arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      if (CURL_LEAK_LONG_FLAGS.has(longBase) || (arg.startsWith("-") && !arg.startsWith("--") && /[viDwK]/.test(arg.slice(1)))) {
        return `refused: curl flag \`${arg}\` prints headers/traces or loads external config that can leak injected secrets`;
      }
    }
  }
  return null;
}

function spawnRunChild(cmd, args, { cwd, env, timeoutMs, onAbort }) {
  return new Promise((resolvePromise) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let overflowed = false;
    let timedOut = false;
    let spawnError = null;
    let settled = false;
    let child;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ stdout, stderr, code, error: spawnError, timedOut, overflowed });
    };
    try {
      child = spawn(cmd, args, {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: process.platform !== "win32",
        shell: false,
      });
    } catch (err) {
      spawnError = err;
      finish(1);
      return;
    }
    const killChild = (signal = "SIGTERM") => {
      if (child?.pid) killProcessGroupSync(child.pid, { signal });
    };
    if (onAbort) onAbort(killChild);
    const timer = setTimeout(() => {
      timedOut = true;
      killChild("SIGTERM");
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stdoutBytes < MAX_CAPTURE_BYTES) {
        const remaining = MAX_CAPTURE_BYTES - stdoutBytes;
        stdout += buf.subarray(0, remaining).toString("utf8");
        stdoutBytes += Math.min(buf.length, remaining);
        if (buf.length > remaining) overflowed = true;
      } else {
        overflowed = true;
      }
    });
    child.stderr?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stderrBytes < MAX_CAPTURE_BYTES) {
        const remaining = MAX_CAPTURE_BYTES - stderrBytes;
        stderr += buf.subarray(0, remaining).toString("utf8");
        stderrBytes += Math.min(buf.length, remaining);
        if (buf.length > remaining) overflowed = true;
      } else {
        overflowed = true;
      }
    });
    child.on("error", (err) => {
      spawnError = err;
      finish(1);
    });
    child.on("close", (code, signal) => {
      if (spawnError) return finish(1);
      if (timedOut) return finish(124);
      if (signal) return finish(signal === "SIGINT" ? 130 : 143);
      finish(typeof code === "number" ? code : 1);
    });
  });
}

async function handleRun(args, { cwd, env, state, write, warn, sshReader, timeoutMs = RUN_TIMEOUT_MS }) {
  const split = args.indexOf("--");
  if (split === -1 || split === args.length - 1) {
    if (args.includes("--help") || args.includes("-h")) {
      write(`${USAGE}\n`);
      return 0;
    }
    warn(`env-safe run: missing -- <program> <args...>\n${USAGE}\n`);
    return REFUSED;
  }
  const head = args.slice(0, split);
  const childArgv = args.slice(split + 1);
  const parsed = parseSharedFlags(head);
  if (parsed.error) {
    warn(`env-safe run: ${parsed.error}\n`);
    return REFUSED;
  }
  const progErr = checkRunProgram(childArgv);
  if (progErr) {
    warn(`env-safe run: ${progErr}\n`);
    return REFUSED;
  }
  const { flags, positional } = parsed;
  const wantKeys = flags.keys ? flags.keys.split(",").map((k) => k.trim()).filter(Boolean) : [];
  if (wantKeys.some((k) => !KEY_NAME_RE.test(k))) {
    warn("env-safe run: invalid key name in --keys\n");
    return REFUSED;
  }
  const fileVars = [];
  for (const spec of flags.fileVars) {
    const eq = spec.indexOf("=");
    if (eq === -1) {
      warn(`env-safe run: --file-var must be NAME_FILE=KEY (got ${spec})\n`);
      return REFUSED;
    }
    const varName = spec.slice(0, eq);
    const keyName = spec.slice(eq + 1);
    if (!FILE_VAR_NAME_RE.test(varName) || !KEY_NAME_RE.test(keyName)) {
      warn(`env-safe run: invalid --file-var ${spec}; variable name must end in _FILE\n`);
      return REFUSED;
    }
    fileVars.push({ varName, keyName });
  }
  const overrideEnv = {};
  const overrideKeys = [];
  for (const spec of flags.sets) {
    const eq = spec.indexOf("=");
    if (eq <= 0) {
      warn(`env-safe run: --set must be KEY=VALUE (got ${spec})\n`);
      return REFUSED;
    }
    const keyName = spec.slice(0, eq);
    const val = spec.slice(eq + 1);
    if (!KEY_NAME_RE.test(keyName) || val.includes("\0")) {
      warn(`env-safe run: invalid --set ${keyName}\n`);
      return REFUSED;
    }
    overrideEnv[keyName] = val;
    overrideKeys.push(keyName);
  }
  if (!flags.all && !wantKeys.length && !fileVars.length) {
    warn("env-safe run: specify --keys K1,K2, --all, or --file-var NAME_FILE=KEY\n");
    return REFUSED;
  }
  const src = loadSource(flags, positional, { cwd, env, state, requireNonProd: true, sshReader });
  if (src.error) {
    warn(`env-safe: ${src.error}\n`);
    return src.code;
  }
  const injectedEnv = {};
  const injectedNames = [];
  const keysToInject = flags.all ? [...src.entries.keys()] : wantKeys;
  const missing = keysToInject.filter((k) => !src.entries.has(k));
  const missingFileKeys = fileVars.filter((fv) => !src.entries.has(fv.keyName)).map((fv) => fv.keyName);
  if (missing.length || missingFileKeys.length) {
    warn(`env-safe run: missing key(s): ${[...new Set([...missing, ...missingFileKeys])].join(", ")}\n`);
    return UNREADABLE;
  }
  for (const k of keysToInject) {
    injectedEnv[k] = src.entries.get(k);
    injectedNames.push(k);
  }
  let secretDir = null;
  let killChild = null;
  const cleanupSecretDir = () => {
    if (secretDir) {
      rmSync(secretDir, { recursive: true, force: true });
      secretDir = null;
    }
  };
  const onSignal = (sig) => {
    if (killChild) killChild("SIGTERM");
    cleanupSecretDir();
    process.exit(sig === "SIGINT" ? 130 : 143);
  };
  process.once("SIGTERM", onSignal);
  process.once("SIGINT", onSignal);
  let scrubber;
  let res;
  try {
    if (fileVars.length) {
      const base = join(resolve(state), RUNNER_SECRET_DIR);
      mkdirSync(base, { recursive: true, mode: 0o700 });
      for (const name of readdirSync(base)) {
        const st = name.startsWith("env-safe-") ? statSync(join(base, name), { throwIfNoEntry: false }) : null;
        if (st && Date.now() - st.mtimeMs > STALE_SECRET_DIR_MS) rmSync(join(base, name), { recursive: true, force: true });
      }
      secretDir = mkdtempSync(join(base, "env-safe-"));
      for (const { varName, keyName } of fileVars) {
        const target = join(secretDir, varName);
        writeFileSync(target, src.entries.get(keyName), { mode: 0o600 });
        injectedEnv[varName] = target;
        injectedNames.push(keyName);
      }
    }
    scrubber = buildEnvScrubber(src.entries);
    res = await spawnRunChild(childArgv[0], childArgv.slice(1), {
      cwd,
      env: { ...env, ...injectedEnv, ...overrideEnv },
      timeoutMs,
      onAbort: (fn) => { killChild = fn; },
    });
  } finally {
    cleanupSecretDir();
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  }
  const out = capped(scrubber(res.stdout));
  const err = capped(scrubber(res.stderr));
  if (out) write(out);
  if (err) warn(err);
  if (res.error) warn(`env-safe run: ${scrubber(res.error.message)}\n`);
  if (res.timedOut) warn(`env-safe run: timed out after ${timeoutMs}ms\n`);
  const exitCode = res.error ? 1 : res.code;
  writeAudit(state, { action: "run", source: src.source, tier: src.tier, keys: [...new Set(injectedNames)], ...(overrideKeys.length ? { overrideKeys: [...new Set(overrideKeys)] } : {}), program: basename(childArgv[0]), exit: exitCode }, warn);
  return exitCode;
}

function formatDotenvValue(value) {
  if (value === "") return "";
  if (/^[A-Za-z0-9._:@/+,-]+$/.test(value)) return value;
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${escaped}"`;
}

function scanDotenvSpans(text) {
  const raw = String(text ?? "");
  const hasBom = raw.startsWith("\uFEFF");
  const body = hasBom ? raw.slice(1) : raw;
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const lines = body === "" ? [] : body.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const spans = [];
  for (let i = 0; i < lines.length; i += 1) {
    const startLine = i;
    const lead = lines[i].trimStart();
    if (!lead || lead.startsWith("#")) continue;
    const match = /^(export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(lead);
    if (!match) continue;
    const exportPrefix = match[1] ? "export " : "";
    const key = match[2];
    let rest = match[3].trimStart();
    if (rest.startsWith('"')) {
      rest = rest.slice(1);
      let closed = false;
      for (;;) {
        for (let j = 0; j < rest.length; j += 1) {
          if (rest[j] === "\\" && j + 1 < rest.length) {
            j += 1;
            continue;
          }
          if (rest[j] === '"') {
            closed = true;
            break;
          }
        }
        if (closed || i + 1 >= lines.length) break;
        i += 1;
        rest = lines[i];
      }
    } else if (rest.startsWith("'")) {
      rest = rest.slice(1);
      for (;;) {
        if (rest.includes("'") || i + 1 >= lines.length) break;
        i += 1;
        rest = lines[i];
      }
    }
    spans.push({ key, exportPrefix, startLine, endLine: i });
  }
  return { hasBom, eol, lines, spans };
}

function applyDotenvMutations(text, updates, unsets) {
  const { hasBom, eol, lines, spans } = scanDotenvSpans(text);
  const lastSpanByKey = new Map();
  for (const span of spans) lastSpanByKey.set(span.key, span);
  const dropLines = new Set();
  const replaceAt = new Map();
  for (const span of spans) {
    if (unsets.has(span.key)) {
      for (let i = span.startLine; i <= span.endLine; i += 1) dropLines.add(i);
      continue;
    }
    if (!updates.has(span.key)) continue;
    if (lastSpanByKey.get(span.key) === span) {
      replaceAt.set(span.startLine, `${span.exportPrefix}${span.key}=${formatDotenvValue(updates.get(span.key))}`);
      for (let i = span.startLine + 1; i <= span.endLine; i += 1) dropLines.add(i);
    } else {
      for (let i = span.startLine; i <= span.endLine; i += 1) dropLines.add(i);
    }
  }
  const outLines = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (dropLines.has(i)) continue;
    if (replaceAt.has(i)) outLines.push(replaceAt.get(i));
    else outLines.push(lines[i]);
  }
  for (const [key, value] of updates.entries()) {
    if (!lastSpanByKey.has(key)) outLines.push(`${key}=${formatDotenvValue(value)}`);
  }
  const joined = outLines.length ? `${outLines.join(eol)}${eol}` : "";
  return hasBom ? `\uFEFF${joined}` : joined;
}

function resolveLocalEnvWriteTarget(fileArg, { cwd, env, state, create }) {
  const resolved = resolve(cwd, expandHome(fileArg));
  const rawBase = basename(resolved);
  if (!ENV_BASENAME_RE.test(rawBase)) {
    return { code: REFUSED, error: `env-safe set only writes .env files (.env, .env.*, *.env); refused ${rawBase}` };
  }
  if (hasProdPathSegment(resolved)) {
    return { code: REFUSED, error: `refused: prod/mainnet-named env path (${fileArg}) cannot be modified by env-safe set` };
  }
  const { homes, allRoots } = protectedCredentialRoots(env, state);
  const resolvedDeep = realDeep(resolved);
  if (
    allRoots.some((root) => within(root, resolved) || within(root, resolvedDeep)) ||
    isPasswordStorePath(resolved, homes) ||
    isPasswordStorePath(resolvedDeep, homes)
  ) {
    return { code: REFUSED, error: "refused: path resolves inside a protected credential, state, or profile directory" };
  }
  let lst;
  try {
    lst = lstatSync(resolved, { throwIfNoEntry: false });
  } catch (err) {
    return { code: UNREADABLE, error: `could not inspect ${fileArg} (${err?.code || err?.message || "unreadable"})` };
  }
  if (!lst) {
    if (!create) {
      return { code: UNREADABLE, error: `could not open ${fileArg} (missing); pass --create to create a new local .env file` };
    }
    let realParent;
    try {
      realParent = realpathSync(dirname(resolved));
    } catch (err) {
      return { code: UNREADABLE, error: `parent directory for ${fileArg} does not exist (${err?.code || "ENOENT"})` };
    }
    if (
      hasProdPathSegment(realParent) ||
      allRoots.some((root) => within(root, realParent)) ||
      isPasswordStorePath(realParent, homes)
    ) {
      return { code: REFUSED, error: "refused: target parent directory is protected or prod/mainnet-named" };
    }
    const targetPath = join(realParent, rawBase);
    const isTemplate = TEMPLATE_BASENAME_RE.test(rawBase);
    return {
      targetPath,
      text: "",
      entries: new Map(),
      mode: 0o600,
      created: true,
      tier: isTemplate ? "template" : "local",
      isTemplate,
    };
  }
  if (lst.isSymbolicLink()) {
    return { code: REFUSED, error: `refused: env-safe set does not follow symlinks (${fileArg})` };
  }
  if (!lst.isFile()) {
    return { code: REFUSED, error: `refused: ${rawBase} is not a regular file` };
  }
  let realPath;
  try {
    realPath = realpathSync(resolved);
  } catch (err) {
    return { code: UNREADABLE, error: `could not resolve ${fileArg} (${err?.code || err?.message || "unreadable"})` };
  }
  const realBase = basename(realPath);
  if (!ENV_BASENAME_RE.test(realBase) || hasProdPathSegment(realPath)) {
    return { code: REFUSED, error: `refused: resolved target ${realPath} is not an allowed non-prod .env file` };
  }
  if (allRoots.some((root) => within(root, realPath)) || isPasswordStorePath(realPath, homes)) {
    return { code: REFUSED, error: "refused: target resolves inside a protected directory" };
  }
  let text;
  let mode;
  try {
    const opened = openRegularFileReadOnly(realPath);
    try {
      if (opened.stat.size > MAX_ENV_BYTES) {
        return { code: REFUSED, error: `refused: ${rawBase} exceeds ${MAX_ENV_BYTES} bytes` };
      }
      if (opened.stat.nlink > 1) {
        return { code: REFUSED, error: `refused: env-safe set does not modify hardlinked files (${fileArg})` };
      }
      text = readFileSync(opened.fd, "utf8");
      mode = opened.stat.mode & 0o777;
    } finally {
      closeSync(opened.fd);
    }
  } catch (err) {
    return { code: UNREADABLE, error: `could not read ${fileArg} (${err?.code || err?.message || "unreadable"})` };
  }
  const isTemplate = TEMPLATE_BASENAME_RE.test(realBase);
  return {
    targetPath: realPath,
    text,
    entries: parseDotenv(text),
    mode: mode || 0o600,
    created: false,
    tier: isTemplate ? "template" : "local",
    isTemplate,
  };
}

function handleSet(args, { cwd, env, state, write, warn }) {
  const parsed = parseSharedFlags(args);
  if (parsed.error) {
    warn(`env-safe set: ${parsed.error}\n`);
    return REFUSED;
  }
  const { flags, positional } = parsed;
  if (flags.help || flags.h) {
    write(`${USAGE}\n`);
    return 0;
  }
  if (flags.env || flags["remote-file"] || flags.host) {
    warn("env-safe set: only local non-prod .env files are allowed; remote env updates must go through pass and secret sync\n");
    return REFUSED;
  }
  const fileArg = flags.file || positional[0];
  const assignments = flags.file ? positional : positional.slice(1);
  if (!fileArg) {
    warn(`env-safe set: missing <file>\n${USAGE}\n`);
    return REFUSED;
  }
  const updates = new Map();
  for (const spec of [...assignments, ...flags.sets]) {
    const eq = spec.indexOf("=");
    if (eq <= 0) {
      warn(`env-safe set: expected KEY=VALUE (got ${spec})\n`);
      return REFUSED;
    }
    const key = spec.slice(0, eq);
    const val = spec.slice(eq + 1);
    if (!KEY_NAME_RE.test(key) || val.includes("\0")) {
      warn(`env-safe set: invalid key or value for ${key}\n`);
      return REFUSED;
    }
    updates.set(key, val);
  }
  const unsets = new Set();
  for (const rawKey of flags.unsets) {
    for (const key of rawKey.split(",").map((k) => k.trim()).filter(Boolean)) {
      if (!KEY_NAME_RE.test(key)) {
        warn(`env-safe set: invalid key name in --unset (${key})\n`);
        return REFUSED;
      }
      if (updates.has(key)) {
        warn(`env-safe set: key ${key} cannot be both set and unset in the same command\n`);
        return REFUSED;
      }
      unsets.add(key);
    }
  }
  if (!updates.size && !unsets.size) {
    warn(`env-safe set: specify at least one KEY=VALUE or --unset KEY\n${USAGE}\n`);
    return REFUSED;
  }
  const target = resolveLocalEnvWriteTarget(fileArg, { cwd, env, state, create: Boolean(flags.create) });
  if (target.error) {
    warn(`env-safe set: ${target.error}\n`);
    return target.code;
  }
  const protectedKeys = [];
  for (const key of [...updates.keys(), ...unsets]) {
    if (!target.entries.has(key)) continue;
    const existingVal = target.entries.get(key);
    if (existingVal === "") continue;
    const cls = classifyEnvEntry(key, existingVal, { isTemplate: target.isTemplate }).classification;
    if ((cls === "redacted" || cls === "uri-redacted") && !flags.overwrite) {
      protectedKeys.push(key);
    }
  }
  if (protectedKeys.length) {
    warn(`env-safe set: key(s) ${protectedKeys.join(", ")} hold existing sensitive values; pass --overwrite to replace or unset them\n`);
    return REFUSED;
  }
  const added = [];
  const updated = [];
  const removed = [];
  for (const key of updates.keys()) {
    if (target.entries.has(key)) updated.push(key);
    else added.push(key);
  }
  for (const key of unsets) {
    if (target.entries.has(key)) removed.push(key);
  }
  const nextText = applyDotenvMutations(target.text, updates, unsets);
  if (Buffer.byteLength(nextText, "utf8") > MAX_ENV_BYTES) {
    warn(`env-safe set: resulting file exceeds ${MAX_ENV_BYTES} bytes\n`);
    return REFUSED;
  }
  const scrubber = buildEnvScrubber(target.entries);
  try {
    atomicWriteSync(target.targetPath, nextText, { mode: target.mode });
  } catch (err) {
    warn(`env-safe set: could not write ${fileArg} (${scrubber(err?.code || err?.message || "write failed")})\n`);
    return UNREADABLE;
  }
  writeAudit(
    state,
    { action: "set", source: target.targetPath, tier: target.tier, created: target.created, added, updated, unset: removed },
    warn,
  );
  const parts = [];
  if (target.created) parts.push("created");
  if (added.length) parts.push(`added: ${added.join(", ")}`);
  if (updated.length) parts.push(`updated: ${updated.join(", ")}`);
  if (removed.length) parts.push(`unset: ${removed.join(", ")}`);
  if (!parts.length) parts.push("no keys changed");
  write(scrubber(`env-safe set (${target.tier}): ${target.targetPath} — ${parts.join("; ")} · 0 existing values printed\n`));
  return 0;
}

export async function runEnvSafeCli(argv = process.argv.slice(2), { cwd = process.cwd(), env = process.env, write = (t) => process.stdout.write(t), warn = (t) => process.stderr.write(t), sshReader, clipboardWriter, clipboardProbe, timeoutMs } = {}) {
  if (!argv.length || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
    write(`${USAGE}\n`);
    return 0;
  }
  const state = stateDir(env);
  const [sub, ...rest] = argv;
  if (sub === "inspect") return handleInspect(rest, { cwd, env, state, write, warn, sshReader });
  if (sub === "clip") return handleClip(rest, { cwd, env, state, write, warn, sshReader, clipboardWriter, clipboardProbe });
  if (sub === "run") return handleRun(rest, { cwd, env, state, write, warn, sshReader, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });
  if (sub === "set") return handleSet(rest, { cwd, env, state, write, warn });
  warn(`env-safe: unknown subcommand "${sub}"\n${USAGE}\n`);
  return REFUSED;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === "__clear-clip") {
  const [, , , backend, digest, ttlRaw] = process.argv;
  const ttl = Number(ttlRaw);
  if (backend && /^[0-9a-f]{64}$/.test(digest ?? "") && Number.isFinite(ttl) && ttl >= MIN_CLIP_TTL && ttl <= MAX_CLIP_TTL) {
    setTimeout(() => {
      try {
        clearClipboardIfDigestMatches(backend, digest);
      } finally {
        process.exit(0);
      }
    }, ttl * 1000);
  }
}
