import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { INTERPRETER, scriptOperand } from "./shell-program-arguments.mjs";
import { expandHome } from "./shell-segments.mjs";

const KIT_ROOT = real(fileURLToPath(new URL("..", import.meta.url)));

export function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export const inside = (dir, target) => target === dir || target.startsWith(dir + sep);

export function isSafeLocalUiCheckArgs(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return true;
  if (args.some((arg) => arg === "--chrome" || arg.startsWith("--chrome="))) return false;
  let target = "";
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if ((a === "--width" || a === "--height") && args[i + 1]) {
      i += 1;
      continue;
    }
    if (a.startsWith("--width=") || a.startsWith("--height=") || a === "--json") continue;
    if (!a.startsWith("-") && !target) {
      target = a;
      continue;
    }
    return false;
  }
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
  if (sub === "session") return ["search", "stats", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "handoff") return ["list", "check", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "sync") return args.includes("--check");
  if (sub === "compat") return args.includes("--check") && !args.includes("--handled") && !args.includes("--wire-probe");
  if (sub === "studio") return ["--help", "-h", "help"].includes(args[1] ?? "--help");
  if (sub === "clean-host") return !args.includes("--apply");
  return false;
}

export function isProfileGuardReadTedyArgs(args) {
  if (isReadOnlyTedyArgs(args)) return true;
  if (args.some((arg) => arg === "--repo" || arg.startsWith("--repo="))) return false;
  const sub = args[0] ?? "--help";
  const onlyHelp = args.length === 2 && (args[1] === "--help" || args[1] === "-h");
  if (sub === "ui-check") return !args.some((a) => a === "--chrome" || a.startsWith("--chrome="));
  if (sub === "map" && ["get", "resolve", "missing", "doctor", "explain", "schema", "discover", "set", "--help", "-h"].includes(args[1] ?? "--help")) return true;
  if ((sub === "init" || sub === "uninstall") && (args.includes("--dry-run") || onlyHelp)) return true;
  if (sub === "release" && (args.includes("--check") || onlyHelp)) return true;
  return false;
}

export const CLI_CAPABILITIES = {
  "project-map.mjs": { id: "project-map", readVerbs: ["get", "resolve", "missing", "doctor", "explain", "schema", "discover"], reviewerVerbs: ["resolve", "missing", "get"] },
  "pending.mjs": { id: "pending", readVerbs: ["list"] },
  "draft-lint.mjs": { id: "draft-lint", readVerbs: ["check"] },
  "infra-run.mjs": { id: "infra-run", readVerbs: ["read", "preview"] },
  "outbox.mjs": { id: "outbox", readVerbs: ["summary", "list", "stage", "clear"] },
  "undo.mjs": { id: "undo", readVerbs: ["list"] },
  "dual-host-smoke.mjs": { id: "dual-host-smoke", readVerbs: ["check"] },
  "kit-ctl.mjs": { id: "kit-ctl", readVerbs: ["check", "inspect", "trace-slice", "adr", "impact", "audit"], forbidReadFlags: ["--repo"], trustedFastPath: true },
  "kb-search.mjs": { id: "kb-search", readVerbs: ["search", "agenda", "get", "stats", "--help", "-h"], reviewerVerbs: ["search", "agenda", "get", "stats"], forbidReadFlags: ["--repo"], trustedFastPath: true },
  "handoff.mjs": { id: "handoff", readVerbs: ["list", "check", "--help", "-h"], trustedFastPath: true },
  "profile.mjs": { id: "profile", readVerbs: ["doctor", "show", "path"] },
  "prior-art-index.mjs": { id: "prior-art-index", readVerbs: ["check"] },
  "studio.mjs": { id: "studio", readVerbs: ["--help", "-h", "help"], trustedFastPath: true },
  "approval-load.mjs": { id: "approval-load", readVerbs: "*" },
  "pr-execution-surface.mjs": { id: "pr-execution-surface", readVerbs: "*" },
  "labels.mjs": { id: "labels", readVerbs: "*" },
  "github-write.mjs": { id: "github-write", readPredicate: (args) => args.includes("--dry-run") },
  "publish-batch.mjs": {
    id: "publish-batch",
    readPredicate: (args) =>
      (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) ||
      ((args.includes("--summary") || args.some((a) => a === "--moves" || a.startsWith("--moves="))) &&
        !args.some((a) => a === "--shows" || a.startsWith("--shows="))),
  },
  "prior-art-sweep.mjs": { id: "prior-art-sweep", readPredicate: (args) => args.length === 1 && ["--list-domains", "--help", "-h"].includes(args[0]), trustedFastPath: true },
  "compat-check.mjs": { id: "compat-check", readPredicate: (args) => args.length === 1 && ["--help", "-h"].includes(args[0]), trustedFastPath: true },
  "kit-digest.mjs": { id: "kit-digest", readPredicate: (args) => args.length === 1 && ["--help", "-h"].includes(args[0]), trustedFastPath: true },
  "domain-check.mjs": {
    id: "domain-check",
    readPredicate: (args) => !args.some((a) => a === "--repo" || a.startsWith("--repo=")),
    reviewerVerbs: ["scan", "verify-findings"],
    reviewerPredicate: (args) => !args.some((a) => a === "--repo" || a.startsWith("--repo=")),
    trustedFastPath: true,
  },
  "ui-layout-check.mjs": {
    id: "ui-layout-check",
    readPredicate: isSafeLocalUiCheckArgs,
    profileGuardReadPredicate: (args) => !args.some((a) => a === "--chrome" || a.startsWith("--chrome=")),
    trustedFastPath: true,
  },
  "prd-section.mjs": { id: "prd-section", reviewerVerbs: ["find", "index"] },
  "figma-read.mjs": { id: "figma-read", reviewerVerbs: ["text", "style", "props", "diff", "versions"] },
  "review-calibration.mjs": { id: "review-calibration", reviewerVerbs: ["match", "stale"] },
  "tedy.mjs": { id: "tedy", readPredicate: isReadOnlyTedyArgs, profileGuardReadPredicate: isProfileGuardReadTedyArgs, forbidReadFlags: ["--repo"], trustedFastPath: true },
  "tedy-cli.mjs": { id: "tedy-cli", readPredicate: isReadOnlyTedyArgs, profileGuardReadPredicate: isProfileGuardReadTedyArgs, forbidReadFlags: ["--repo"], trustedFastPath: true },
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
    if (worktreesIdx !== -1) return gitDir.slice(0, worktreesIdx);
    return null;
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
    return cliPaths.has(resolved);
  }
  const roots = trustedScriptRoots(effectiveEnv, cwd, { allowWorktreeCandidates });
  return roots.some((root) => dirname(resolved) === root);
}

export function evaluateCliReadCapability(scriptBase, args, { mode = "contract" } = {}) {
  const cap = CLI_CAPABILITIES[scriptBase];
  if (!cap) return false;
  if (cap.forbidReadFlags?.some((flag) => args.some((a) => a === flag || a.startsWith(`${flag}=`)))) return false;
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
