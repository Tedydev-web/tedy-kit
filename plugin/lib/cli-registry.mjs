import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { INTERPRETER, scriptOperand } from "./shell-program-arguments.mjs";
import { parseFlags } from "./cli-flags.mjs";
import { expandHome } from "./shell-segments.mjs";
import { trackerWriters } from "./tracker.mjs";

const KIT_ROOT = real(fileURLToPath(new URL("..", import.meta.url)));

export function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export function realDeep(path) {
  const full = resolve(String(path ?? ""));
  const tail = [];
  let cur = full;
  let linkHops = 0;
  for (;;) {
    if (existsSync(cur)) return tail.length ? join(real(cur), ...tail.reverse()) : real(cur);
    try {
      if (lstatSync(cur).isSymbolicLink()) {
        linkHops += 1;
        if (linkHops > 40) return full;
        const parentReal = real(dirname(cur));
        const linkTarget = resolve(parentReal, readlinkSync(cur));
        cur = tail.length ? join(linkTarget, ...tail.reverse()) : linkTarget;
        tail.length = 0;
        continue;
      }
    } catch (error) {
      if (error?.code !== "ENOENT" && error?.code !== "ENOTDIR") break;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    tail.push(basename(cur));
    cur = parent;
  }
  return full;
}

export function collectInodes(dir, maxDepth = 2) {
  const out = new Set();
  const walk = (cur, depth) => {
    if (depth > maxDepth || !existsSync(cur)) return;
    let entries = [];
    try {
      const rootSt = statSync(cur, { bigint: true });
      if (rootSt.isFile() && rootSt.dev !== 0n && rootSt.ino !== 0n) {
        out.add(`${rootSt.dev}:${rootSt.ino}`);
        return;
      }
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = join(cur, entry.name);
      try {
        const st = statSync(child, { bigint: true });
        if (st.isFile() && st.dev !== 0n && st.ino !== 0n) out.add(`${st.dev}:${st.ino}`);
        else if (st.isDirectory()) walk(child, depth + 1);
      } catch {}
    }
  };
  walk(dir, 0);
  return out;
}

export function sharesInode(targetPath, inodeSet) {
  if (!inodeSet || inodeSet.size === 0 || !targetPath) return false;
  try {
    const st = statSync(targetPath, { bigint: true });
    return st.isFile() && st.dev !== 0n && st.ino !== 0n && inodeSet.has(`${st.dev}:${st.ino}`);
  } catch {
    return false;
  }
}

export const inside = (dir, target) => target === dir || target.startsWith(dir + sep);

export function isSafeDualHostSmokeReadArgs(args) {
  if (!args.length) return false;
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return true;
  const cmd = args[0];
  const rest = args.slice(1);
  if (cmd === "check") {
    const { positional, unknownFlags } = parseFlags(rest, { boolean: ["no-bins"], value: [] });
    return unknownFlags.length === 0 && positional.length === 0;
  }
  if (cmd === "dist-check") return rest.length === 0;
  if (cmd === "fixture-smoke") {
    const { positional, flags, unknownFlags } = parseFlags(rest, { boolean: [], value: ["claude-model"] });
    const model = flags["claude-model"];
    return (
      unknownFlags.length === 0 &&
      positional.length === 0 &&
      (model === undefined || (typeof model === "string" && model.trim().length > 0 && !model.startsWith("-")))
    );
  }
  return false;
}

export function isSafeLocalUiCheckArgs(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return true;
  if (args.some((arg) => arg === "--chrome" || arg.startsWith("--chrome="))) return false;
  let target = "";
  let session = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--session" || a.startsWith("--session=")) session = true;
    if (["--width", "--height", "--within", "--session"].includes(a) && args[i + 1]) {
      i += 1;
      continue;
    }
    if (/^--(?:width|height|within|session)=/.test(a) || a === "--json" || a === "--tma") continue;
    if (!a.startsWith("-") && !target) {
      target = a;
      continue;
    }
    return false;
  }
  if (session) return !target;
  return Boolean(target) && !/^[a-z][a-z0-9+.-]*:/i.test(target) && /\.(?:html?|xhtml)$/i.test(target);
}

const REVIEW_WORKTREE_RE = /[\\/](?:\.claude[\\/])?\.?worktrees[\\/]pr-\d+(?:[\\/]|$)/;

const TEDY_PURE_READ_TOP = new Set([
  "--help",
  "-h",
  "help",
  "version",
  "--version",
  "-v",
  "doctor",
  "status",
  "check",
  "inspect",
  "adr",
  "impact",
  "trace-slice",
  "audit",
  "aa-noise",
  "domain-check",
]);

export function isReadOnlyTedyArgs(args) {
  if (!args.length) return true;
  if (args.some((arg) => arg === "--repo" || arg.startsWith("--repo="))) return false;
  const sub = args[0];
  if (TEDY_PURE_READ_TOP.has(sub)) return true;
  if (args.length === 2 && (args[1] === "--help" || args[1] === "-h")) return true;
  if (sub === "ui-check") return isSafeLocalUiCheckArgs(args.slice(1));
  if (sub === "kb") return ["search", "agenda", "get", "stats", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "session") return ["search", "around", "recap", "recent", "stats", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "handoff") return ["list", "check", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "env") {
    return (
      ["inspect", "--help", "-h"].includes(args[1] ?? "--help") &&
      !args.some((arg) => arg === "--env" || arg.startsWith("--env=") || arg === "--remote-file" || arg.startsWith("--remote-file="))
    );
  }
  if (sub === "runtime") return ["ps", "pools", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "config") return ["explain", "--help", "-h"].includes(args[1] ?? "explain");
  if (sub === "outbox") return ["summary", "list", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "undo") return ["list", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "sync") return args.includes("--check");
  if (sub === "compat") return args.includes("--check") && !args.includes("--handled") && !args.includes("--wire-probe");
  if (sub === "studio") return ["--help", "-h", "help"].includes(args[1] ?? "--help");
  if (sub === "clean-host") return !args.includes("--apply");
  return false;
}

function stripRepoFlagArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--repo") {
      i += 1;
      continue;
    }
    if (args[i].startsWith("--repo=")) continue;
    out.push(args[i]);
  }
  return out;
}

export function isProfileGuardReadTedyArgs(args) {
  const cleaned = stripRepoFlagArgs(args);
  if (isReadOnlyTedyArgs(cleaned)) return true;
  const sub = cleaned[0] ?? "--help";
  const onlyHelp = cleaned.length === 2 && (cleaned[1] === "--help" || cleaned[1] === "-h");
  if (sub === "ui-check") return !cleaned.some((a) => a === "--chrome" || a.startsWith("--chrome="));
  if (sub === "env" && ["inspect", "clip", "--help", "-h"].includes(cleaned[1] ?? "--help")) return true;
  if (sub === "runtime" && ["ps", "pools", "device", "claim", "heartbeat", "release", "stop", "reap", "--help", "-h"].includes(cleaned[1] ?? "--help")) return true;
  if (sub === "map" && ["get", "resolve", "missing", "doctor", "explain", "schema", "discover", "set", "--help", "-h"].includes(cleaned[1] ?? "--help")) return true;
  if ((sub === "init" || sub === "uninstall") && (cleaned.includes("--dry-run") || onlyHelp)) return true;
  if (sub === "release" && (cleaned.includes("--check") || onlyHelp)) return true;
  return false;
}

const HELP_ONLY = ["--help", "-h"];
const TRACKER_CAPABILITIES = Object.fromEntries(
  trackerWriters().map((adapter) => [
    adapter.cli,
    {
      id: adapter.cli.slice(0, -4),
      readVerbs: [...(adapter.readVerbs ?? []), ...HELP_ONLY],
      effects: { writesState: true, networkWrite: true, mutatesHost: false },
    },
  ]),
);

export const CLI_CAPABILITIES = {
  ...TRACKER_CAPABILITIES,
  "antigravity-build.mjs": { id: "antigravity-build", readPredicate: (args) => args.includes("--check") || (args.length === 1 && HELP_ONLY.includes(args[0])), effects: { writesState: false, networkWrite: false, mutatesHost: true } },
  "approval-load.mjs": { id: "approval-load", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "compat-check.mjs": { id: "compat-check", readPredicate: (args) => args.length === 1 && HELP_ONLY.includes(args[0]), trustedFastPath: true, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "doc-comment-file.mjs": { id: "doc-comment-file", readVerbs: HELP_ONLY, effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "domain-check.mjs": {
    id: "domain-check",
    readPredicate: (args) => !args.some((a) => a === "--repo" || a.startsWith("--repo=")),
    profileGuardReadPredicate: () => true,
    reviewerVerbs: ["scan", "verify-findings"],
    reviewerPredicate: (args) => !args.some((a) => a === "--repo" || a.startsWith("--repo=")),
    trustedFastPath: true,
    effects: { writesState: false, networkWrite: false, mutatesHost: false },
  },
  "draft-lint.mjs": { id: "draft-lint", readVerbs: HELP_ONLY, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "dual-host-smoke.mjs": { id: "dual-host-smoke", readPredicate: isSafeDualHostSmokeReadArgs, trustedFastPath: true, effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "evidence.mjs": { id: "evidence", readVerbs: ["check", "status", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "figma-comments.mjs": { id: "figma-comments", readVerbs: ["list", ...HELP_ONLY], effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "figma-read.mjs": { id: "figma-read", readVerbs: ["text", "style", "props", "diff", "versions", ...HELP_ONLY], reviewerVerbs: ["text", "style", "props", "diff", "versions"], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "gdoc-comments.mjs": { id: "gdoc-comments", readVerbs: ["list", "changed", "export", ...HELP_ONLY], effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "github-write.mjs": { id: "github-write", readPredicate: (args) => args.includes("--dry-run") || (args.length === 1 && HELP_ONLY.includes(args[0])), effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "handoff.mjs": { id: "handoff", readVerbs: ["list", "check", ...HELP_ONLY], trustedFastPath: true, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "infra-run.mjs": { id: "infra-run", readVerbs: ["read", "preview", ...HELP_ONLY], effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "kb-search.mjs": { id: "kb-search", readVerbs: ["search", "agenda", "get", "stats", ...HELP_ONLY], reviewerVerbs: ["search", "agenda", "get", "stats"], forbidReadFlags: ["--repo"], trustedFastPath: true, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "kit-ctl.mjs": { id: "kit-ctl", readVerbs: ["check", "inspect", "trace-slice", "adr", "impact", "audit", "aa-noise", ...HELP_ONLY], forbidReadFlags: ["--repo"], trustedFastPath: true, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "kit-digest.mjs": { id: "kit-digest", readPredicate: (args) => args.length === 1 && HELP_ONLY.includes(args[0]), trustedFastPath: true, effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "labels.mjs": { id: "labels", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "lens-yield.mjs": { id: "lens-yield", readVerbs: ["report", ...HELP_ONLY], effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "merged-sweep.mjs": { id: "merged-sweep", readPredicate: (args) => args.length === 1 && HELP_ONLY.includes(args[0]), effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "op-status.mjs": { id: "op-status", readVerbs: "*", effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "outbox.mjs": { id: "outbox", readVerbs: ["summary", "list", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "pending.mjs": { id: "pending", readVerbs: ["list", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "pr-env-names.mjs": { id: "pr-env-names", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "pr-execution-surface.mjs": { id: "pr-execution-surface", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "prd-section.mjs": { id: "prd-section", readVerbs: ["find", "index", "shard", ...HELP_ONLY], reviewerVerbs: ["find", "index", "shard"], effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "prior-art-index.mjs": { id: "prior-art-index", readVerbs: ["check", ...HELP_ONLY], effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "prior-art-sweep.mjs": { id: "prior-art-sweep", readPredicate: (args) => args.length === 1 && ["--list-domains", ...HELP_ONLY].includes(args[0]), trustedFastPath: true, effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "prior-art-verify.mjs": { id: "prior-art-verify", readPredicate: (args) => args.length === 1 && HELP_ONLY.includes(args[0]), effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "profile.mjs": { id: "profile", readVerbs: ["doctor", "show", "path", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: true } },
  "project-map.mjs": { id: "project-map", readVerbs: ["get", "resolve", "missing", "doctor", "explain", "schema", "discover", ...HELP_ONLY], reviewerVerbs: ["resolve", "missing", "get"], effects: { writesState: false, networkWrite: false, mutatesHost: true } },
  "project-state.mjs": { id: "project-state", readVerbs: ["get", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "public-scan.mjs": { id: "public-scan", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "publish-batch.mjs": {
    id: "publish-batch",
    readPredicate: (args) =>
      (args.length === 1 && HELP_ONLY.includes(args[0])) ||
      ((args.includes("--summary") || args.some((a) => a === "--moves" || a.startsWith("--moves="))) &&
        !args.some((a) => a === "--shows" || a.startsWith("--shows="))),
    effects: { writesState: true, networkWrite: true, mutatesHost: false },
  },
  "release.mjs": { id: "release", readPredicate: (args) => args.includes("--check") || (args.length === 1 && HELP_ONLY.includes(args[0])), effects: { writesState: true, networkWrite: true, mutatesHost: true } },
  "research-repeat-count.mjs": { id: "research-repeat-count", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "review-calibration.mjs": { id: "review-calibration", readVerbs: ["match", "stale", "trust", ...HELP_ONLY], reviewerVerbs: ["match", "stale", "trust"], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "review-worktree.mjs": { id: "review-worktree", readVerbs: ["path", ...HELP_ONLY], effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "studio.mjs": { id: "studio", readVerbs: [...HELP_ONLY, "help"], trustedFastPath: true, effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "task-lint.mjs": { id: "task-lint", readVerbs: "*", effects: { writesState: false, networkWrite: false, mutatesHost: false } },
  "tedy.mjs": { id: "tedy", readPredicate: isReadOnlyTedyArgs, profileGuardReadPredicate: isProfileGuardReadTedyArgs, forbidReadFlags: ["--repo"], trustedFastPath: true, effects: { writesState: true, networkWrite: true, mutatesHost: true } },
  "tedy-cli.mjs": { id: "tedy-cli", readPredicate: isReadOnlyTedyArgs, profileGuardReadPredicate: isProfileGuardReadTedyArgs, forbidReadFlags: ["--repo"], trustedFastPath: true, effects: { writesState: true, networkWrite: true, mutatesHost: true } },
  "ui-layout-check.mjs": {
    id: "ui-layout-check",
    readPredicate: isSafeLocalUiCheckArgs,
    profileGuardReadPredicate: (args) => !args.some((a) => a === "--chrome" || a.startsWith("--chrome=")),
    trustedFastPath: true,
    effects: { writesState: false, networkWrite: false, mutatesHost: false },
  },
  "undo.mjs": { id: "undo", readVerbs: ["list", ...HELP_ONLY], effects: { writesState: true, networkWrite: true, mutatesHost: false } },
  "verify-secret.mjs": { id: "verify-secret", readVerbs: [...HELP_ONLY, "list", "has", "probe"], trustedFastPath: true, effects: { writesState: true, networkWrite: false, mutatesHost: false } },
  "weakened-tests.mjs": { id: "weakened-tests", readPredicate: (args) => !args.some((a) => a === "--freeze" || a.startsWith("--freeze=") || a === "--clear-freeze" || a.startsWith("--clear-freeze=")), effects: { writesState: true, networkWrite: false, mutatesHost: false } },
};

export const TRUSTED_FAST_PATH_BASES = new Set(
  Object.entries(CLI_CAPABILITIES)
    .filter(([, cap]) => cap.trustedFastPath)
    .map(([name]) => name),
);

export const REVIEWER_READ_SCRIPTS = Object.fromEntries(
  Object.entries(CLI_CAPABILITIES)
    .filter(([, cap]) => Array.isArray(cap.reviewerVerbs) && cap.reviewerVerbs.length > 0)
    .map(([name, cap]) => [name, cap.reviewerVerbs]),
);

export function worktreeMainRepo(dir) {
  const dotGit = join(dir, ".git");
  try {
    if (!existsSync(dotGit) || !statSync(dotGit).isFile()) return null;
    const text = readFileSync(dotGit, "utf8").trim();
    const m = /^gitdir:\s*(.+)$/.exec(text);
    if (!m) return null;
    const gitDir = resolve(dir, m[1].trim());
    const worktreesIdx = gitDir.lastIndexOf(`${sep}.git${sep}worktrees${sep}`);
    if (worktreesIdx === -1) return null;
    const realGitDir = real(gitDir);
    const backPointerFile = join(realGitDir, "gitdir");
    if (!existsSync(backPointerFile) || !statSync(backPointerFile).isFile()) return null;
    const backTarget = resolve(realGitDir, readFileSync(backPointerFile, "utf8").trim());
    if (real(backTarget) !== real(dotGit)) return null;
    return real(gitDir.slice(0, worktreesIdx));
  } catch {
    return null;
  }
}

function addRepoScriptsIfManifest(roots, repoCandidate) {
  if (!repoCandidate) return;
  if (existsSync(join(repoCandidate, "kit.manifest.json"))) {
    roots.push(real(join(repoCandidate, "bin")));
    roots.push(real(join(repoCandidate, "scripts")));
    roots.push(real(join(repoCandidate, "plugin", "scripts")));
  }
}

export function trustedRepoSet(env = process.env) {
  const repos = new Set();
  const localRepo = real(join(KIT_ROOT, ".."));
  if (existsSync(join(localRepo, "kit.manifest.json"))) repos.add(localRepo);
  const releaseBase = real(env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release"));
  if (existsSync(join(releaseBase, "kit.manifest.json"))) repos.add(releaseBase);
  const wtMain = worktreeMainRepo(releaseBase);
  if (wtMain && existsSync(join(wtMain, "kit.manifest.json"))) repos.add(real(wtMain));
  return { repos, releaseBase };
}

export function trustedScriptRoots(env = process.env, candidateDir = "", { allowWorktreeCandidates = true } = {}) {
  const { repos, releaseBase } = trustedRepoSet(env);
  const roots = [real(join(KIT_ROOT, "scripts")), real(join(releaseBase, "plugin", "scripts"))];
  for (const r of repos) addRepoScriptsIfManifest(roots, r);
  if (allowWorktreeCandidates && candidateDir && !REVIEW_WORKTREE_RE.test(candidateDir) && !REVIEW_WORKTREE_RE.test(real(candidateDir))) {
    const wt = worktreeMainRepo(candidateDir);
    if (wt && repos.has(real(wt))) addRepoScriptsIfManifest(roots, candidateDir);
  }
  if (env.CLAUDE_PLUGIN_ROOT) roots.push(real(join(env.CLAUDE_PLUGIN_ROOT, "scripts")));
  if (env.PLUGIN_ROOT) roots.push(real(join(env.PLUGIN_ROOT, "scripts")));
  return [...new Set(roots)].filter((r) => !REVIEW_WORKTREE_RE.test(r));
}

export function isTrustedKitCwd(dir, env = process.env) {
  if (REVIEW_WORKTREE_RE.test(dir) || REVIEW_WORKTREE_RE.test(real(dir))) return false;
  if (!existsSync(join(dir, "kit.manifest.json"))) return true;
  const { repos } = trustedRepoSet(env);
  const dirReal = real(dir);
  const wt = worktreeMainRepo(dir);
  return repos.has(dirReal) || Boolean(wt && repos.has(real(wt)));
}

const SEMVER_DIR_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function isClaudePluginCachePath(resolved, env = process.env, allowedSubdirs = ["scripts"]) {
  if (!resolved || REVIEW_WORKTREE_RE.test(resolved)) return false;
  const home = env.HOME || homedir();
  const configRoot = env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home, ".claude");
  const cacheRoot = real(join(configRoot, "plugins", "cache", "tedy-kit", "tedy"));
  if (!inside(cacheRoot, resolved)) return false;
  const rel = resolved.slice(cacheRoot.length + 1);
  const parts = rel.split(sep);
  if (parts.length !== 3 || !SEMVER_DIR_RE.test(parts[0])) return false;
  if (!allowedSubdirs.includes(parts[1])) return false;
  const verDir = join(cacheRoot, parts[0]);
  const manifestPath = join(verDir, ".claude-plugin", "plugin.json");
  if (!existsSync(manifestPath)) return false;
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    return parsed?.name === "tedy";
  } catch {
    return false;
  }
}

export function isTrustedScriptPath(scriptPath, { env = process.env, cwd = "", releaseOverride = "", allowWorktreeCandidates = true } = {}) {
  if (!scriptPath) return false;
  const resolved = real(scriptPath);
  if (REVIEW_WORKTREE_RE.test(scriptPath) || REVIEW_WORKTREE_RE.test(resolved)) return false;
  const effectiveEnv = releaseOverride ? { ...env, TEDY_RELEASE_DIR: releaseOverride } : env;
  const name = basename(resolved);
  if (name === "tedy-cli.mjs") {
    const { repos, releaseBase } = trustedRepoSet(effectiveEnv);
    const cliPaths = new Set([real(join(KIT_ROOT, "lib/tedy-cli.mjs")), real(join(releaseBase, "plugin/lib/tedy-cli.mjs"))]);
    for (const r of repos) cliPaths.add(real(join(r, "plugin/lib/tedy-cli.mjs")));
    return cliPaths.has(resolved) || isClaudePluginCachePath(resolved, effectiveEnv, ["lib"]);
  }
  if (isClaudePluginCachePath(resolved, effectiveEnv, ["scripts"])) return true;
  const roots = trustedScriptRoots(effectiveEnv, cwd, { allowWorktreeCandidates });
  if (roots.some((root) => dirname(resolved) === root)) return true;
  if (allowWorktreeCandidates) {
    const { repos } = trustedRepoSet(effectiveEnv);
    const parent = dirname(resolved);
    const parentName = basename(parent);
    const repoCandidate = parentName === "bin" ? dirname(parent) : parentName === "scripts" ? (basename(dirname(parent)) === "plugin" ? dirname(dirname(parent)) : dirname(parent)) : "";
    if (repoCandidate && !REVIEW_WORKTREE_RE.test(repoCandidate) && existsSync(join(repoCandidate, "kit.manifest.json"))) {
      const wt = worktreeMainRepo(repoCandidate);
      if (repos.has(real(repoCandidate)) || (wt && repos.has(real(wt)))) return true;
    }
  }
  return false;
}

export function evaluateCliReadCapability(scriptBase, args, { mode = "contract" } = {}) {
  const cap = CLI_CAPABILITIES[scriptBase];
  if (!cap) return false;
  if (mode === "contract" && cap.forbidReadFlags?.some((flag) => args.some((a) => a === flag || a.startsWith(`${flag}=`)))) return false;
  if (mode === "profile-guard" && typeof cap.profileGuardReadPredicate === "function") {
    return cap.profileGuardReadPredicate(args);
  }
  if (typeof cap.readPredicate === "function") return cap.readPredicate(args);
  if (cap.readVerbs === "*") return true;
  if (Array.isArray(cap.readVerbs)) return cap.readVerbs.includes(args[0] ?? "--help");
  return false;
}

export function resolveTrustedCli(command, cwd = process.cwd(), { env = process.env, releaseOverride = "" } = {}) {
  if (!Array.isArray(command) || !command.length) return null;
  const rawProg = command[0] ?? "";
  const prog = basename(rawProg);
  let scriptBase = "";
  let subArgs = [];
  let scriptPath = null;

  if (INTERPRETER.test(prog)) {
    const { script, index, inline } = scriptOperand(prog, command.slice(1));
    if (inline || !script) return null;
    scriptBase = basename(script);
    if (!(scriptBase in CLI_CAPABILITIES)) return null;
    subArgs = command.slice(index + 2);
    scriptPath = real(resolve(cwd, expandHome(script)));
  } else if (prog === "tedy" || prog in CLI_CAPABILITIES) {
    scriptBase = prog === "tedy" ? "tedy.mjs" : prog;
    subArgs = command.slice(1);
    scriptPath = rawProg.includes("/") ? real(resolve(cwd, expandHome(rawProg))) : null;
  } else if (prog === "npx") {
    const npxIdx = command.slice(1).findIndex((a) => !a.startsWith("-"));
    const target = npxIdx !== -1 ? command[npxIdx + 1] : "";
    if (target === "tedy" || basename(target) === "tedy.mjs") {
      scriptBase = "tedy.mjs";
      subArgs = command.slice(npxIdx + 2);
    } else {
      return null;
    }
  } else {
    return null;
  }

  const cap = CLI_CAPABILITIES[scriptBase];
  const effectiveEnv = releaseOverride ? { ...env, TEDY_RELEASE_DIR: releaseOverride } : env;
  const trustedPath = scriptPath ? isTrustedScriptPath(scriptPath, { env: effectiveEnv, cwd }) : false;
  const trustedCwd = isTrustedKitCwd(cwd, effectiveEnv);
  const isPureRead =
    trustedPath &&
    (!cap.forbidReadFlags || trustedCwd) &&
    evaluateCliReadCapability(scriptBase, subArgs, { mode: "contract" });
  const isProfileGuardRead = trustedPath && evaluateCliReadCapability(scriptBase, subArgs, { mode: "profile-guard" });
  return {
    id: cap.id,
    scriptBase,
    subArgs,
    scriptPath,
    trustedPath,
    trustedCwd,
    isPureRead,
    isProfileGuardRead,
  };
}
