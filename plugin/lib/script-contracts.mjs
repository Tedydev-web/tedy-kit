import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expandHome, tokenize, walkCommands } from "./shell-segments.mjs";

const KIT_SCRIPTS = real(fileURLToPath(new URL("../scripts", import.meta.url)));
const REDIRECT_TOKEN = /^\d*(?:&>>?|[<>])/;
const CONTROL = /[\x00-\x1f\x7f]/;
const ALLOWED_NODE_BINS = new Set([
  "node",
  process.execPath,
  real(process.execPath),
  "/usr/bin/node",
  "/usr/local/bin/node",
  "/opt/homebrew/bin/node",
]);

const SUBCOMMAND_ALLOW = {
  "project-map.mjs": new Set(["get", "resolve", "missing", "doctor", "explain", "schema", "discover"]),
  "pending.mjs": new Set(["list"]),
  "draft-lint.mjs": new Set(["check"]),
  "infra-run.mjs": new Set(["read", "preview"]),
  "outbox.mjs": new Set(["summary", "list", "stage", "clear"]),
  "undo.mjs": new Set(["list"]),
  "dual-host-smoke.mjs": new Set(["check"]),
  "kit-ctl.mjs": new Set(["check", "inspect", "trace-slice", "adr", "impact"]),
  "kb-search.mjs": new Set(["search", "agenda", "stats", "--help", "-h"]),
  "handoff.mjs": new Set(["list", "check", "--help", "-h"]),
  "profile.mjs": new Set(["doctor", "show", "path"]),
  "prior-art-index.mjs": new Set(["check"]),
  "studio.mjs": new Set(["--help", "-h", "help"]),
};

const ALWAYS_ALLOW_SCRIPTS = new Set(["approval-load.mjs", "pr-execution-surface.mjs", "labels.mjs"]);

function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

const inside = (dir, target) => target === dir || target.startsWith(dir + sep);

function addRepoScriptsIfManifest(roots, repoCandidate) {
  if (!repoCandidate) return;
  if (existsSync(join(repoCandidate, "kit.manifest.json"))) {
    roots.push(real(join(repoCandidate, "bin")));
    roots.push(real(join(repoCandidate, "scripts")));
    roots.push(real(join(repoCandidate, "plugin", "scripts")));
  }
}

function isSafeLocalUiCheckArgs(args) {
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

function isReadOnlyTedyArgs(args) {
  if (!args.length) return true;
  if (args.some((arg) => arg === "--repo" || arg.startsWith("--repo="))) return false;
  const sub = args[0];
  if (["--help", "-h", "help", "version", "--version", "-v", "doctor", "status", "check", "inspect", "adr", "impact", "trace-slice", "domain-check"].includes(sub)) {
    return true;
  }
  if (sub === "ui-check") return isSafeLocalUiCheckArgs(args.slice(1));
  if (sub === "kb") return ["search", "agenda", "stats", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "handoff") return ["list", "check", "--help", "-h"].includes(args[1] ?? "--help");
  if (sub === "sync") return args.includes("--check");
  if (sub === "compat") return args.includes("--check") && !args.includes("--handled");
  if (sub === "studio") return ["--help", "-h", "help"].includes(args[1] ?? "--help");
  if (sub === "clean-host") return !args.includes("--apply");
  return false;
}

function worktreeMainRepo(dir) {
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

function trustedRepoSet(env = process.env) {
  const repos = new Set();
  const localRepo = real(join(KIT_SCRIPTS, "../.."));
  if (existsSync(join(localRepo, "kit.manifest.json"))) repos.add(localRepo);
  const releaseBase = real(env.TEDY_RELEASE_DIR || join(homedir(), "Documents", "workspace", "tedy-kit-release"));
  if (existsSync(join(releaseBase, "kit.manifest.json"))) repos.add(releaseBase);
  const wtMain = worktreeMainRepo(releaseBase);
  if (wtMain && existsSync(join(wtMain, "kit.manifest.json"))) repos.add(real(wtMain));
  return { repos, releaseBase };
}

function trustedScriptRoots(env = process.env, candidateDir = "") {
  const { repos, releaseBase } = trustedRepoSet(env);
  const roots = [KIT_SCRIPTS, real(join(releaseBase, "plugin", "scripts"))];
  for (const r of repos) addRepoScriptsIfManifest(roots, r);
  if (candidateDir) {
    const wt = worktreeMainRepo(candidateDir);
    if (wt && repos.has(real(wt))) addRepoScriptsIfManifest(roots, candidateDir);
  }
  if (env.CLAUDE_PLUGIN_ROOT) roots.push(real(join(env.CLAUDE_PLUGIN_ROOT, "scripts")));
  if (env.PLUGIN_ROOT) roots.push(real(join(env.PLUGIN_ROOT, "scripts")));
  return [...new Set(roots)];
}

export function matchesScriptContract(command, cwd = process.cwd(), { env = process.env } = {}) {
  if (typeof command !== "string" || !command.trim() || CONTROL.test(command)) return false;
  const { parts, tooDeep, unclosed } = walkCommands(command, cwd);
  if (tooDeep || unclosed || !parts.length) return false;
  let sawScript = false;
  for (const part of parts) {
    if (part.piped) return false;
    const tokens = tokenize(part.text);
    if (!tokens.length) continue;
    if (tokens.some((token) => REDIRECT_TOKEN.test(token) || token.includes("$(") || token.includes("`"))) return false;
    if (part.changesDir) continue;
    const prog = expandHome(tokens[0]);
    if (!ALLOWED_NODE_BINS.has(prog)) return false;
    const scriptToken = tokens[1];
    if (!scriptToken || scriptToken.startsWith("-")) return false;
    const resolvedScript = real(resolve(part.dir, expandHome(scriptToken)));
    const roots = trustedScriptRoots(env, part.dir);
    if (!roots.some((root) => dirname(resolvedScript) === root || inside(root, resolvedScript))) return false;
    const name = basename(resolvedScript);
    const args = tokens.slice(2);
    if (ALWAYS_ALLOW_SCRIPTS.has(name)) {
      sawScript = true;
      continue;
    }
    if (name === "github-write.mjs") {
      if (!args.includes("--dry-run")) return false;
      sawScript = true;
      continue;
    }
    if (name === "publish-batch.mjs") {
      if (!args.includes("--summary") && !args.some((arg) => arg === "--moves" || arg.startsWith("--moves="))) return false;
      sawScript = true;
      continue;
    }
    if (name === "prior-art-sweep.mjs") {
      if (args.length === 1 && args[0] === "--list-domains") {
        sawScript = true;
        continue;
      }
      return false;
    }
    if (name === "domain-check.mjs") {
      if (args.some((arg) => arg === "--repo" || arg.startsWith("--repo="))) return false;
      sawScript = true;
      continue;
    }
    if (name === "ui-layout-check.mjs") {
      if (!isSafeLocalUiCheckArgs(args)) return false;
      sawScript = true;
      continue;
    }
    if (name === "kit-ctl.mjs" || name === "tedy.mjs" || name === "kb-search.mjs") {
      if (args.some((arg) => arg === "--repo" || arg.startsWith("--repo="))) return false;
      if (existsSync(join(part.dir, "kit.manifest.json"))) {
        const { repos } = trustedRepoSet(env);
        const dirReal = real(part.dir);
        const wt = worktreeMainRepo(part.dir);
        if (!repos.has(dirReal) && !(wt && repos.has(real(wt)))) return false;
      }
      if (name === "tedy.mjs") {
        if (!isReadOnlyTedyArgs(args)) return false;
        sawScript = true;
        continue;
      }
    }
    const allowedVerbs = SUBCOMMAND_ALLOW[name];
    if (!allowedVerbs || !allowedVerbs.has(args[0] ?? "")) return false;
    sawScript = true;
  }
  return sawScript;
}
