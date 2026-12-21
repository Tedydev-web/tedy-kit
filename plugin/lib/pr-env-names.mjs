import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { pathToFileURL } from "node:url";
import { stripCommentsKeepStrings } from "./comment-scan.mjs";
import { SAFE_GIT_FLAGS, scrubGitEnv } from "./safe-git-env.mjs";

const EXAMPLE_FILE = /(^|\/)\.env(?:\.[\w-]+)*\.(?:example|sample|template|schema|dist)$/;
const CODE_GLOBS = ["*.js", "*.jsx", "*.ts", "*.tsx", "*.mjs", "*.cjs", "*.mts", "*.cts", "*.vue", "*.svelte", "*.astro"];
const EXCLUDED_PATHS = [":(exclude)**/node_modules/**", ":(exclude)**/dist/**", ":(exclude)**/build/**", ":(exclude)**/*.test.*", ":(exclude)**/*.spec.*", ":(exclude)**/__tests__/**"];
const CANDIDATE_PATTERN = String.raw`(process\.env|import\.meta\.env)`;
const MEMBER_READ = /\b(?:process\.env|import\.meta\.env)(?:\.([A-Z_][A-Z0-9_]*)|\[["']([A-Z_][A-Z0-9_]*)["']\])(?!\s*=(?!=))/g;
const DESTRUCTURE_READ = /\{([^{}]+)\}\s*=\s*(?:process\.env|import\.meta\.env)\b/g;
const PUBLIC_CLIENT_PREFIX = /^(?:NEXT_PUBLIC_|VITE_|REACT_APP_|NUXT_PUBLIC_|PUBLIC_|EXPO_PUBLIC_|GATSBY_|SVELTE_PUBLIC_)/;
const CLIENT_SECRET_PART = /(?:^|_)(?:SECRET|PRIVATE_KEY|PRIV_KEY|API_KEY|ACCESS_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|PASSWORD|PASSWD|CREDENTIALS?|SIGNING_KEY|WEBHOOK_SECRET|SERVICE_ROLE|MASTER_KEY|DATABASE_URL|DB_PASSWORD|JWT_SECRET|ENCRYPTION_KEY|STRIPE_SECRET|CLIENT_SECRET)(?:$|_)/;
const EXAMPLE_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;
const PLATFORM_NAMES = new Set(["NODE_ENV", "MODE", "DEV", "PROD", "SSR", "BASE_URL", "CI", "BUILD_NUMBER", "BUILD_ID", "BUILD_URL", "BUILD_TAG", "JOB_NAME", "JOB_URL", "WORKSPACE", "BRANCH_NAME", "CHANGE_ID", "CHANGE_TARGET", "CHANGE_BRANCH", "GIT_COMMIT", "GIT_BRANCH", "NODE_NAME", "EXECUTOR_NUMBER", "GITHUB_ACTIONS", "GITHUB_SHA", "GITHUB_REF", "GITHUB_REF_NAME", "GITHUB_RUN_ID", "GITHUB_RUN_NUMBER", "GITHUB_REPOSITORY", "GITHUB_WORKSPACE", "GITHUB_EVENT_NAME", "RUNNER_OS", "RUNNER_TEMP", "AWS_APP_ID", "AWS_BRANCH", "AWS_BRANCH_ARN", "AWS_CLONE_URL", "AWS_COMMIT_ID", "AWS_JOB_ID", "AWS_PULL_REQUEST_ID"]);
const SHARED = "(no example)";
const NOT_CHECKED = "not checked: names read through a config loader or schema (env.X, t3-env, zod), dynamic keys, and non-JS code";

const gitIn = (dir) => (...args) =>
  execFileSync("git", [...SAFE_GIT_FLAGS, "-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: scrubGitEnv(process.env),
  });

export function isPublicClientSecret(name) {
  return PUBLIC_CLIENT_PREFIX.test(name) && CLIENT_SECRET_PART.test(name);
}

function commitOf(git, ref) {
  try {
    return git("rev-parse", "--verify", "-q", `${ref}^{commit}`).trim();
  } catch {
    throw new Error(`${ref} is not a commit in this repository`);
  }
}

function extractEnvReadsFromSource(source, file) {
  const dot = file.lastIndexOf(".");
  const ext = dot === -1 ? "" : file.slice(dot + 1).toLowerCase();
  const code = stripCommentsKeepStrings(source, ext);
  const found = [];
  for (const match of code.matchAll(MEMBER_READ)) {
    const name = match[1] || match[2];
    if (name && !PLATFORM_NAMES.has(name)) found.push(name);
  }
  for (const match of code.matchAll(DESTRUCTURE_READ)) {
    for (const part of match[1].split(",")) {
      const key = part.trim().match(/^([A-Z_][A-Z0-9_]*)(?:\s*[:=]|$)/)?.[1];
      if (key && !PLATFORM_NAMES.has(key)) found.push(key);
    }
  }
  return found;
}

function readsAt(git, rev) {
  let out = "";
  try {
    out = git("grep", "-I", "-l", "-z", "-E", CANDIDATE_PATTERN, rev, "--", ...CODE_GLOBS, ...EXCLUDED_PATHS);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  const reads = [];
  for (const entry of out.split("\0")) {
    if (!entry) continue;
    const file = entry.startsWith(`${rev}:`) ? entry.slice(rev.length + 1) : entry;
    const content = git("show", `${rev}:${file}`);
    for (const name of extractEnvReadsFromSource(content, file)) {
      reads.push({ file, name });
    }
  }
  return reads;
}

function examplesAt(git, rev) {
  const files = git("ls-tree", "-r", "-z", "--name-only", rev).split("\0").filter((file) => EXAMPLE_FILE.test(file) && !file.includes("node_modules/"));
  return new Map(files.map((file) => [file, new Set(git("show", `${rev}:${file}`).split(/\r?\n/).flatMap((line) => [line.match(EXAMPLE_LINE)?.[1]].filter(Boolean)))]));
}

function scopeOf(file, folders) {
  let folder = posix.dirname(file);
  for (;;) {
    if (folders.has(folder)) return folder;
    if (folder === ".") return null;
    folder = posix.dirname(folder);
  }
}

function namesByScope(reads, folders) {
  const scopes = new Map();
  for (const { file, name } of reads) {
    const scope = scopeOf(file, folders) ?? SHARED;
    if (!scopes.has(scope)) scopes.set(scope, new Map());
    const names = scopes.get(scope);
    if (!names.has(name)) names.set(name, file);
  }
  return scopes;
}

const sorted = (values) => [...values].sort();

export function envNames(dir, base, head) {
  const git = gitIn(dir);
  const headSha = commitOf(git, head);
  commitOf(git, base);
  const mergeBase = git("merge-base", base, headSha).trim();
  const examplesBefore = examplesAt(git, mergeBase);
  const examplesAfter = examplesAt(git, headSha);
  const folderOf = (file) => posix.dirname(file);
  const folders = new Set([...examplesAfter.keys()].map(folderOf));
  const before = namesByScope(readsAt(git, mergeBase), folders);
  const after = namesByScope(readsAt(git, headSha), folders);
  const exampleNames = (examples, folder) => new Set([...examples].filter(([file]) => folder === SHARED || folderOf(file) === folder).flatMap(([, names]) => [...names]));
  const sharedNow = after.get(SHARED) ?? new Map();
  const sharedThen = before.get(SHARED) ?? new Map();
  const sharedNew = [...sharedNow.keys()].filter((name) => !sharedThen.has(name));
  const scopes = [];
  const publicSecrets = [];
  for (const folder of sorted(new Set([...folders, ...after.keys()]))) {
    const ownNow = after.get(folder) ?? new Map();
    const ownThen = before.get(folder) ?? new Map();
    const readNow = new Map([...sharedNow, ...ownNow]);
    const readThen = new Map([...sharedThen, ...ownThen]);
    const listedNow = exampleNames(examplesAfter, folder);
    const listedThen = exampleNames(examplesBefore, folder);
    const newReads = sorted([...ownNow.keys()].filter((name) => !ownThen.has(name)));
    const missing = sorted([...ownNow.keys()].filter((name) => !listedNow.has(name) && (!ownThen.has(name) || listedThen.has(name))));
    const addedUnused = sorted([...listedNow].filter((name) => !listedThen.has(name) && !readNow.has(name)));
    const stale = sorted([...listedNow].filter((name) => readThen.has(name) && !readNow.has(name)));
    const removedFromExample = folder === SHARED ? [] : sorted([...listedThen].filter((name) => !listedNow.has(name)));
    const storeCheck = folder === SHARED && folders.size ? [] : sorted(new Set([...newReads, ...(folder === SHARED ? [] : sharedNew), ...[...listedNow].filter((name) => !listedThen.has(name))]));
    const scopePublicSecrets = sorted(
      new Set([
        ...newReads.filter(isPublicClientSecret),
        ...(folder === SHARED ? [] : [...listedNow].filter((name) => !listedThen.has(name) && isPublicClientSecret(name))),
      ]),
    ).map((name) => ({ name, file: ownNow.get(name) ?? `${folder === "." ? "" : `${folder}/`}.env.example` }));
    publicSecrets.push(...scopePublicSecrets);
    if (newReads.length || missing.length || addedUnused.length || stale.length || removedFromExample.length || scopePublicSecrets.length) {
      scopes.push({
        folder,
        newReads,
        missing: missing.map((name) => ({ name, file: ownNow.get(name) })),
        addedUnused: folder === SHARED ? [] : addedUnused,
        stale: folder === SHARED ? [] : stale,
        removedFromExample,
        storeCheck,
        publicSecrets: scopePublicSecrets,
      });
    }
  }
  return { base, head, headSha, mergeBase, scopes, publicSecrets };
}

const listed = (label, items) => `  ${label}: ${items.length ? items.join(", ") : "none"}`;

export function formatEnvNames(result) {
  const lines = [`env names of ${result.head} (${result.headSha.slice(0, 7)}) against ${result.base} (merge base ${result.mergeBase.slice(0, 7)})`];
  if (!result.scopes.length) lines.push("no env name change seen");
  for (const scope of result.scopes) {
    lines.push(`${scope.folder === SHARED ? "read with no .env example in its folder or above, checked against every example" : `${scope.folder === "." ? "" : `${scope.folder}/`}.env example`}:`);
    lines.push(listed("read but missing from the example (author)", scope.missing.map((entry) => `${entry.name} (${entry.file})`)));
    lines.push(listed("added to the example but read nowhere (author)", scope.addedUnused));
    lines.push(listed("no longer read but still in the example (author)", scope.stale));
    lines.push(listed("removed from the example", scope.removedFromExample));
    lines.push(listed("new names to check in each environment's store (user)", scope.storeCheck));
    if (scope.publicSecrets?.length) {
      lines.push(listed("client-public prefix on secret-like name (security)", scope.publicSecrets.map((entry) => `${entry.name} (${entry.file})`)));
    }
  }
  lines.push(NOT_CHECKED);
  return lines.join("\n");
}

export function run() {
  const [base, head, ...rest] = process.argv.slice(2);
  if (!base || !head || rest.length) {
    console.error("usage: pr-env-names.mjs <base ref> <head ref>   (run in the reviewed repository, e.g. origin/<base> refs/pr/<n>)");
    process.exit(2);
  }
  try {
    console.log(formatEnvNames(envNames(process.cwd(), base, head)));
  } catch (error) {
    console.error(`pr-env-names: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
