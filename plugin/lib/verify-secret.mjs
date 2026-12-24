import { safeSpawnSync } from "./process-safety.mjs";
import { closeSync, constants, fstatSync, openSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { readInfra } from "./deploy-inventory.mjs";
import { RUNNER_SECRET_DIR } from "./infra-classify-aws.mjs";
import { execute } from "./infra-run.mjs";
import { redactor } from "./infra-run-secrets.mjs";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";

export const USAGE = "usage: verify-secret.mjs run --file <NAME_FILE>=verify/<entry> [--file …] -- <program> <args…>\n       verify-secret.mjs init\n       verify-secret.mjs set verify/<entry> --from <file> [--update]\n       verify-secret.mjs list [--prefix <verify/...>] [--json]\n       verify-secret.mjs has <verify/entry> [verify/entry ...] [--json]\n       verify-secret.mjs probe <verify/entry> [verify/entry ...] --json\n       verify-secret.mjs unlock <verify/entry> [--from <private-file>] --json";
export const PERSONAL_STORE = ".password-store-personal";
export const KEY_NAME = "personal-verify";
export const UNREADABLE = 3;
const REFUSED = 2;
const FAILED = 1;
const ENTRY = /^verify(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/;
const NAME = /^[A-Z][A-Z0-9_]*_FILE$/;
const FINGERPRINT = /^[0-9A-F]{40,64}$/;
const IS = ["is, holds or sits", "is"];
const WOULD = ["would be, hold or sit", "would be"];
const READ_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const STALE_MS = 15 * 60 * 1000;
const LOCK_STATE_TIMEOUT_MS = 5_000;

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const within = (dir, path) => path === dir || path.startsWith(dir + sep);
const present = (path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const notAnEntry = (entry, verb) => `${entry} is not an entry this command ${verb}: only entries under verify/, with no segment that starts with a dot or a dash`;
const withoutStoreVariables = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith("PASSWORD_STORE_")));

export function parseArgs(args) {
  const split = args.indexOf("--");
  if (args[0] !== "run" || split < 0 || split === args.length - 1) return { error: USAGE };
  const flags = args.slice(1, split);
  if (!flags.length || flags.length % 2) return { error: USAGE };
  const files = [];
  for (let index = 0; index < flags.length; index += 2) {
    const [name, entry, extra] = flags[index + 1].split("=");
    if (flags[index] !== "--file" || !entry || extra !== undefined) return { error: USAGE };
    if (!NAME.test(name)) return { error: `${name} is not a variable name this command sets: use capitals, digits and underscores, ending in _FILE` };
    if (!ENTRY.test(entry)) return { error: notAnEntry(entry, "reads") };
    if (files.some((file) => file.name === name)) return { error: `${name} is named twice` };
    files.push({ name, entry });
  }
  return { files, argv: args.slice(split + 1) };
}

function sharedOrPublished(root, store, repository, env, [shares, sits], timeoutMs) {
  const { infra, error } = readInfra(profileDir(env));
  if (error) return `infra.json could not be read, so the shared pass store is unknown (${error})`;
  const shared = [join(homedir(), ".password-store"), ...(typeof infra?.pass?.root === "string" ? [expandHome(infra.pass.root)] : [])].map(real);
  if (shared.some((dir) => within(dir, store) || within(store, dir))) return `${root} ${shares} inside the shared pass store`;
  const remotes = safeSpawnSync("git", ["-C", repository, "remote"], { encoding: "utf8", timeout: timeoutMs });
  if (remotes.status === 0 && remotes.stdout.trim()) return `${root} ${sits} in a git repository with a remote, so its entries can be published`;
  return null;
}

function gpgKeys(kind, ids, env, timeoutMs = READ_TIMEOUT_MS) {
  const listed = safeSpawnSync("gpg", ["--batch", "--with-colons", kind === "sec" ? "--list-secret-keys" : "--list-keys", ...(ids ? ["--", ...ids] : [])], { encoding: "utf8", env: withoutStoreVariables(env), timeout: timeoutMs });
  if (listed.error || listed.status === null) return { status: 127, keys: [] };
  const keys = [];
  for (const record of listed.stdout.split("\n").map((line) => line.split(":"))) {
    const key = keys.at(-1);
    if (record[0] === kind) keys.push({ fingerprint: "", named: false, usable: !/[eridn]/.test(record[1] ?? "") && (record[11] ?? "").includes("E") && !(record[11] ?? "").includes("D") });
    else if (key && record[0] === "fpr" && !key.fingerprint) key.fingerprint = record[9] ?? "";
    else if (key && record[0] === "uid" && record[1] !== "r" && record[9] === KEY_NAME) key.named = true;
  }
  return { status: listed.status, keys: keys.filter((key) => FINGERPRINT.test(key.fingerprint)) };
}

function keyIds(store) {
  const files = readdirSync(store, { recursive: true }).filter((name) => basename(name) === ".gpg-id");
  return [...new Set(files.flatMap((file) => readFileSync(join(store, file), "utf8").split(/\r?\n/).map((id) => id.trim()).filter(Boolean)))];
}

export function personalStore(env, timeoutMs) {
  const root = join(homedir(), PERSONAL_STORE);
  if (!existsSync(join(root, ".gpg-id"))) return { code: UNREADABLE, problem: `${root} is not a pass store. Create it with \`node <plugin>/scripts/verify-secret.mjs init\`` };
  const store = real(root);
  const problem = sharedOrPublished(root, store, store, env, IS, timeoutMs);
  if (problem) return { code: REFUSED, problem };
  const own = gpgKeys("pub", keyIds(store), env, timeoutMs);
  if (own.status !== 0 || !own.keys.length) return { code: REFUSED, problem: `${root} names a key gpg does not know` };
  if (!own.keys.every((key) => key.named)) return { code: REFUSED, problem: `${root} is encrypted to a key that is not named ${KEY_NAME}, so it may be a key other people hold. Remove that folder, then run init` };
  return { store };
}

async function init(args, env, write, stop) {
  if (args.length) return stop(REFUSED, USAGE);
  const root = join(real(homedir()), PERSONAL_STORE);
  if (present(root)) return stop(REFUSED, `${root} already exists; init never touches an existing path`);
  const problem = sharedOrPublished(root, root, dirname(root), env, WOULD);
  if (problem) return stop(REFUSED, problem);
  const secret = gpgKeys("sec", null, env);
  if (secret.status !== 0) return stop(FAILED, `gpg could not list the secret keys (exit ${secret.status})`);
  const keys = secret.keys.filter((key) => key.named);
  if (keys.length !== 1) return stop(REFUSED, `gpg lists ${keys.length} secret keys named ${KEY_NAME}, and init needs exactly one${keys.length ? "" : `. Make one in your own terminal with \`gpg --quick-generate-key ${KEY_NAME} default default never\`, under a passphrase nobody else has`}`);
  if (!keys[0].usable) return stop(REFUSED, `the key named ${KEY_NAME} is expired, revoked, disabled or cannot encrypt`);
  const made = await execute("pass", ["init", keys[0].fingerprint], { env: { ...withoutStoreVariables(env), PASSWORD_STORE_DIR: root }, timeoutMs: READ_TIMEOUT_MS });
  if (made.status !== 0 || !existsSync(join(root, ".gpg-id"))) return stop(FAILED, `pass could not create the store (exit ${made.status})`);
  write(`created ${root}\n`);
  return 0;
}

function listEntriesInStore(store, prefix = "verify") {
  const base = join(store, ...prefix.split("/"));
  if (!existsSync(base)) return [];
  const entries = [];
  for (const rel of readdirSync(base, { recursive: true })) {
    const norm = String(rel).replace(/\\/g, "/");
    if (!norm.endsWith(".gpg")) continue;
    const entry = `${prefix}/${norm.slice(0, -4)}`;
    if (ENTRY.test(entry)) entries.push(entry);
  }
  return entries.sort();
}

function listCmd(args, env, write, stop) {
  let prefix = "verify";
  let json = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--json") {
      json = true;
    } else if (a === "--prefix" && args[i + 1]) {
      prefix = args[i + 1].replace(/\/+$/, "");
      i += 1;
    } else if (a.startsWith("--prefix=")) {
      prefix = a.slice("--prefix=".length).replace(/\/+$/, "");
    } else {
      return stop(REFUSED, USAGE);
    }
  }
  if (prefix !== "verify" && !ENTRY.test(prefix)) return stop(REFUSED, notAnEntry(prefix, "lists"));
  const found = personalStore(env);
  if (found.problem) return stop(found.code, found.problem);
  const entries = listEntriesInStore(found.store, prefix);
  if (json) {
    write(`${JSON.stringify({ store: found.store, count: entries.length, entries }, null, 2)}\n`);
    return 0;
  }
  write(entries.length ? `${entries.join("\n")}\n` : "verify-secret: no entries under verify/\n");
  return 0;
}

async function readEntry(store, entry, env, mode = "error", input, timeoutMs = READ_TIMEOUT_MS) {
  const flags = "--batch --status-fd=2 --pinentry-mode " + mode + (mode === "loopback" ? " --passphrase-fd 0" : "");
  const passEnv = { ...withoutStoreVariables(env), PASSWORD_STORE_DIR: store, PASSWORD_STORE_GPG_OPTS: flags };
  const read = await execute("pass", ["show", entry], { env: passEnv, input, timeoutMs });
  if (read.status === 0) {
    const value = read.stdout.replace(/\r?\n$/, "");
    return value ? { value } : { problem: "empty", code: 0 };
  }
  const error = /^\[GNUPG:\] ERROR pkdecrypt_failed (\d+)\s*$/m.exec(read.stderr);
  const code = error ? Number(error[1]) & 0xffff : null;
  let problem = "read-failed";
  if (read.status === 124) problem = "timeout";
  else if (read.status === 127) problem = "tool-unavailable";
  else if (mode === "error" && code === 85) problem = "locked";
  else if (code === 85) problem = "pinentry-unavailable";
  else if (code === 99) problem = "cancelled";
  else if (code === 11) problem = "unlock-failed";
  return { problem, code: read.status };
}

function privateInput(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.nlink !== 1 || stat.size > 4096) return null;
    const bytes = readFileSync(fd);
    if (bytes.toString("utf8").match(/^[^\r\n\0]+\r?\n?$/)) return bytes;
    bytes.fill(0);
    return null;
  } finally {
    closeSync(fd);
  }
}

export async function storeLockState(pick = () => undefined, env = process.env, timeoutMs = LOCK_STATE_TIMEOUT_MS) {
  const found = personalStore(env, timeoutMs);
  if (!found.store) return { status: "no-store" };
  const entries = listEntriesInStore(found.store);
  const entry = pick(entries) ?? entries[0];
  if (!entry) return { status: "empty" };
  const read = await readEntry(found.store, entry, env, "error", undefined, timeoutMs);
  return { status: read.problem === "locked" ? "locked" : read.problem && read.problem !== "empty" ? read.problem : "readable", entry };
}

async function unlockEntry(store, entry, env, from) {
  let input;
  if (from) {
    try { input = privateInput(from); } catch {}
    if (!input) return { problem: "invalid-input" };
  }
  try {
    const result = await readEntry(store, entry, env, from ? "loopback" : "ask", input);
    if (result.problem) return result;
    return await readEntry(store, entry, env);
  } finally {
    input?.fill(0);
  }
}

async function checkEntries(verb, args, env, write, stop) {
  const json = args.includes("--json");
  const names = args.filter((a) => a !== "--json");
  const unlock = verb === "unlock";
  const from = unlock && names.length === 3 && names[1] === "--from" ? names[2] : null;
  if (from && !from.startsWith("-")) names.splice(1);
  if ((verb !== "has" && !json) || (unlock && names.length !== 1)) return stop(REFUSED, USAGE);
  const targets = [...new Set(names)];
  if (!targets.length || targets.some((a) => a.startsWith("-"))) return stop(REFUSED, USAGE);
  for (const entry of targets) {
    if (!ENTRY.test(entry)) return stop(REFUSED, notAnEntry(entry, "checks"));
  }
  const found = personalStore(env);
  if (found.problem) {
    if (json && found.code === UNREADABLE) {
      write(`${JSON.stringify({ status: "store-unavailable", ok: false, present: [], missing: [] })}\n`);
    }
    return stop(found.code, found.problem);
  }
  const presentList = [];
  const missingList = [];
  for (const entry of targets) {
    const file = join(found.store, `${entry}.gpg`);
    if (!within(found.store, real(dirname(file)))) return stop(REFUSED, "invalid entry directory");
    if (!present(file)) missingList.push(entry);
    else if (within(found.store, real(file)) && lstatSync(file).isFile()) presentList.push(entry);
    else return stop(REFUSED, `cannot check ${entry} as a personal store entry`);
  }
  if (verb !== "has") {
    for (const entry of presentList) {
      let result = await readEntry(found.store, entry, env);
      if (unlock && result.problem === "locked") result = await unlockEntry(found.store, entry, env, from);
      if (result.problem === "invalid-input") return stop(REFUSED, "unlock requires a private, single-line delivery file");
      if (result.problem) {
        write(JSON.stringify({ status: result.problem, ok: false, present: presentList, missing: [], entry }) + "\n");
        return UNREADABLE;
      }
    }
    if (unlock && missingList.length) return stop(UNREADABLE, "unlock requires an existing entry");
  }
  if (json) {
    const ok = missingList.length === 0;
    write(`${JSON.stringify({ status: ok ? (verb === "has" ? "ready" : "readable") : "missing", ok, present: presentList, missing: missingList }, null, 2)}\n`);
  } else {
    write(`present: ${presentList.join(", ") || "none"}\nmissing: ${missingList.join(", ") || "none"}\n`);
  }
  return missingList.length === 0 ? 0 : UNREADABLE;
}

async function set(args, env, write, stop) {
  let update = false;
  const clean = [];
  for (const a of args) {
    if (a === "--update") update = true;
    else clean.push(a);
  }
  const [entry, flag, from, extra] = clean;
  if (!entry || flag !== "--from" || !from || extra !== undefined) return stop(REFUSED, USAGE);
  if (!ENTRY.test(entry)) return stop(REFUSED, notAnEntry(entry, "writes"));
  if (/(?:^|[./_-])(?:otp|totp|one[-_]?time[-_]?(?:code|password))(?:$|[./_-])/i.test(entry)) {
    return stop(REFUSED, "one-time codes cannot be saved");
  }
  const found = personalStore(env);
  if (found.problem) return stop(found.code, found.problem);
  const file = join(found.store, `${entry}.gpg`);
  const existed = present(file);
  if (existed && !update) return stop(REFUSED, `the personal store already has an entry ${entry}; set never overwrites without --update`);
  let parent = dirname(file);
  while (!present(parent)) parent = dirname(parent);
  if (!within(found.store, real(parent))) return stop(REFUSED, `${entry} resolves outside the personal store`);
  let text;
  try {
    text = readFileSync(from, "utf8");
  } catch (error) {
    return stop(REFUSED, `the value file could not be read (${error.code})`);
  }
  const value = text.replace(/\r?\n$/, "");
  if (!value) return stop(REFUSED, "the value file is empty");
  if (/[\r\n]/.test(value)) return stop(REFUSED, "the value file holds more than one line");
  const passArgs = existed ? ["insert", "-m", "-f", entry] : ["insert", "-m", entry];
  const wrote = await execute("pass", passArgs, { env: { ...withoutStoreVariables(env), PASSWORD_STORE_DIR: found.store }, input: `${value}\n`, timeoutMs: READ_TIMEOUT_MS });
  if (wrote.status !== 0) return stop(FAILED, `could not write ${entry} (exit ${wrote.status})`);
  const saved = lstatSync(file, { throwIfNoEntry: false });
  if (!saved?.isFile() || !saved.size || !within(found.store, real(file))) {
    return stop(FAILED, `could not confirm the encrypted file for ${entry}`);
  }
  write(`${existed ? "updated" : "wrote"} ${entry}\n`);
  return 0;
}

export async function main(args, { env = process.env, write = (text) => process.stdout.write(text), warn = (text) => process.stderr.write(text) } = {}) {
  const stop = (code, problem) => {
    warn(`verify-secret: ${problem}\n`);
    return code;
  };
  if (args[0] === "--help" || args[0] === "-h" || args[0] === "help") {
    write(`${USAGE}\n`);
    return 0;
  }
  if (args[0] === "init") return init(args.slice(1), env, write, stop);
  if (args[0] === "set") return set(args.slice(1), env, write, stop);
  if (args[0] === "list") return listCmd(args.slice(1), env, write, stop);
  if (["has", "probe", "unlock"].includes(args[0])) return checkEntries(args[0], args.slice(1), env, write, stop);
  const parsed = parseArgs(args);
  if (parsed.error) return stop(REFUSED, parsed.error);
  const found = personalStore(env);
  if (found.problem) return stop(found.code, found.problem);
  const values = [];
  for (const { entry } of parsed.files) {
    const file = join(found.store, `${entry}.gpg`);
    if (!existsSync(file)) return stop(UNREADABLE, `the personal store has no entry ${entry}`);
    if (!within(found.store, real(file))) return stop(REFUSED, `${entry} resolves outside the personal store`);
    if (!lstatSync(file).isFile()) return stop(REFUSED, "expected a regular personal entry");
    const read = await readEntry(found.store, entry, env);
    if (read.problem === "empty") return stop(UNREADABLE, `${entry} is empty`);
    if (read.problem) return stop(UNREADABLE, `could not read ${entry} (pass exit ${read.code}): ${read.problem}`);
    values.push(read.value);
  }
  const base = join(resolve(stateDir(env)), RUNNER_SECRET_DIR);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(base)) {
    const stat = name.startsWith("verify-") ? statSync(join(base, name), { throwIfNoEntry: false }) : null;
    if (stat && Date.now() - stat.mtimeMs > STALE_MS) rmSync(join(base, name), { recursive: true, force: true });
  }
  const dir = mkdtempSync(join(base, "verify-"));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  const interrupted = () => {
    cleanup();
    process.exit(143);
  };
  process.once("SIGTERM", interrupted);
  process.once("SIGINT", interrupted);
  let result;
  try {
    const paths = parsed.files.map(({ name }, index) => {
      writeFileSync(join(dir, name), values[index], { mode: 0o600 });
      return [name, join(dir, name)];
    });
    const [program, ...rest] = parsed.argv;
    result = await execute(program, rest, { env: { ...withoutStoreVariables(env), ...Object.fromEntries(paths) }, timeoutMs: RUN_TIMEOUT_MS });
  } finally {
    cleanup();
    process.off("SIGTERM", interrupted);
    process.off("SIGINT", interrupted);
  }
  const scrub = redactor(values);
  write(scrub(result.stdout));
  if (result.stderr) warn(scrub(result.stderr));
  return result.status === 0 ? 0 : stop(FAILED, `the helper exited ${result.status}`);
}

export function run() {
  main(process.argv.slice(2)).then(exitAfterOutput, (error) => {
    process.stderr.write(`verify-secret failed: ${error.message}\n`);
    exitAfterOutput(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
