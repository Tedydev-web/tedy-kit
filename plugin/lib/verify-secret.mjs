import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { exitAfterOutput } from "./cli-exit.mjs";
import { readInfra } from "./deploy-inventory.mjs";
import { RUNNER_SECRET_DIR } from "./infra-classify-aws.mjs";
import { execute } from "./infra-run.mjs";
import { redactor } from "./infra-run-secrets.mjs";
import { profileDir } from "./profile-config.mjs";
import { expandHome } from "./shell-segments.mjs";
import { stateDir } from "./state-dir.mjs";

export const USAGE = "usage: verify-secret.mjs run --file <NAME_FILE>=verify/<entry> [--file …] -- <program> <args…>";
export const PERSONAL_STORE = ".password-store-personal";
export const UNREADABLE = 3;
const REFUSED = 2;
const ENTRY = /^verify(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)+$/;
const NAME = /^[A-Z][A-Z0-9_]*_FILE$/;
const READ_TIMEOUT_MS = 60_000;
const RUN_TIMEOUT_MS = 10 * 60 * 1000;
const STALE_MS = 15 * 60 * 1000;

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};
const within = (dir, path) => path === dir || path.startsWith(dir + sep);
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
    if (!ENTRY.test(entry)) return { error: `${entry} is not an entry this command reads: only entries under verify/, with no segment that starts with a dot or a dash` };
    if (files.some((file) => file.name === name)) return { error: `${name} is named twice` };
    files.push({ name, entry });
  }
  return { files, argv: args.slice(split + 1) };
}

export function personalStore(env) {
  const root = join(homedir(), PERSONAL_STORE);
  if (!existsSync(join(root, ".gpg-id"))) return { code: UNREADABLE, problem: `${root} is not a pass store. The user creates it with \`PASSWORD_STORE_DIR=${root} pass init <their key>\`` };
  const store = real(root);
  const { infra, error } = readInfra(profileDir(env));
  if (error) return { code: REFUSED, problem: `infra.json could not be read, so the shared pass store is unknown (${error})` };
  const shared = [join(homedir(), ".password-store"), ...(typeof infra?.pass?.root === "string" ? [expandHome(infra.pass.root)] : [])].map(real);
  if (shared.some((dir) => within(dir, store) || within(store, dir))) return { code: REFUSED, problem: `${root} is, holds or sits inside the shared pass store` };
  const remotes = spawnSync("git", ["-C", store, "remote"], { encoding: "utf8" });
  if (remotes.status === 0 && remotes.stdout.trim()) return { code: REFUSED, problem: `${root} is in a git repository with a remote, so its entries can be published` };
  return { store };
}

export async function main(args, { env = process.env, write = (text) => process.stdout.write(text), warn = (text) => process.stderr.write(text) } = {}) {
  const stop = (code, problem) => {
    warn(`verify-secret: ${problem}\n`);
    return code;
  };
  const parsed = parseArgs(args);
  if (parsed.error) return stop(REFUSED, parsed.error);
  const found = personalStore(env);
  if (found.problem) return stop(found.code, found.problem);
  const passEnv = { ...withoutStoreVariables(env), PASSWORD_STORE_DIR: found.store };
  const values = [];
  for (const { entry } of parsed.files) {
    const file = join(found.store, `${entry}.gpg`);
    if (!existsSync(file)) return stop(UNREADABLE, `the personal store has no entry ${entry}`);
    if (!within(found.store, real(file))) return stop(REFUSED, `${entry} resolves outside the personal store`);
    const read = await execute("pass", ["show", entry], { env: passEnv, timeoutMs: READ_TIMEOUT_MS });
    if (read.status !== 0) return stop(UNREADABLE, `could not read ${entry} (exit ${read.status}); the store may be locked`);
    const value = read.stdout.replace(/\r?\n$/, "");
    if (!value) return stop(UNREADABLE, `${entry} is empty`);
    values.push(value);
  }
  const base = join(resolve(stateDir(env)), RUNNER_SECRET_DIR);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(base)) if (name.startsWith("verify-") && Date.now() - statSync(join(base, name)).mtimeMs > STALE_MS) rmSync(join(base, name), { recursive: true, force: true });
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
  return result.status;
}

export function run() {
  main(process.argv.slice(2)).then(exitAfterOutput, (error) => {
    process.stderr.write(`verify-secret failed: ${error.message}\n`);
    exitAfterOutput(1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
